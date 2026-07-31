import path from "node:path";
import mammoth from "mammoth";

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_CHARACTERS = 500_000;
const MAX_SUMMARY_CHARACTERS = 2_000;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 500;
const MAX_DOCX_ENTRIES = 2_048;
const MAX_DOCX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_DOCX_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_DOCX_COMPRESSION_RATIO = 250;

const SUPPORTED_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".docx",
  ".pdf",
]);

export type ExtractionFormat =
  | "txt"
  | "md"
  | "csv"
  | "json"
  | "docx"
  | "pdf";

export type DocumentExtractionResult = {
  format: ExtractionFormat;
  text: string;
  summary: string;
  truncated: boolean;
  metadata: Record<string, unknown>;
};

export class DocumentExtractionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "DocumentExtractionError";
  }
}

function extensionOf(fileName: string): string {
  return path.extname(fileName).toLowerCase();
}

export function supportsDocumentExtraction(fileName: string): boolean {
  return SUPPORTED_EXTENSIONS.has(extensionOf(fileName));
}

function normalizeText(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+$/g, ""))
    .join("\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function boundedText(value: string): {
  text: string;
  truncated: boolean;
  sourceCharacters: number;
} {
  const normalized = normalizeText(value);
  const sourceCharacters = normalized.length;
  if (sourceCharacters <= MAX_EXTRACTED_CHARACTERS) {
    return { text: normalized, truncated: false, sourceCharacters };
  }
  return {
    text: `${normalized.slice(0, MAX_EXTRACTED_CHARACTERS - 1).trimEnd()}…`,
    truncated: true,
    sourceCharacters,
  };
}

function previewSummary(text: string, truncated: boolean): string {
  if (!text) return "";
  if (text.length <= MAX_SUMMARY_CHARACTERS) return text;
  const candidate = text.slice(0, MAX_SUMMARY_CHARACTERS - 1);
  const paragraphEnd = candidate.lastIndexOf("\n");
  const safeEnd =
    paragraphEnd >= Math.floor(MAX_SUMMARY_CHARACTERS * 0.6)
      ? paragraphEnd
      : candidate.length;
  return `${candidate.slice(0, safeEnd).trimEnd()}${truncated || safeEnd < text.length ? "…" : ""}`;
}

function decodePlainText(bytes: Uint8Array): string {
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new DocumentExtractionError(
      "TEXT_ENCODING_UNSUPPORTED",
      "文本文件必须使用UTF-8、UTF-16LE或UTF-16BE编码",
    );
  }
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  const minimumOffset = Math.max(0, bytes.length - 65_557);
  for (let offset = bytes.length - 22; offset >= minimumOffset; offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new DocumentExtractionError("DOCX_INVALID_ZIP", "DOCX压缩包结构无效");
}

function inspectDocxArchive(bytes: Buffer): {
  entryCount: number;
  uncompressedBytes: number;
} {
  const endOffset = findEndOfCentralDirectory(bytes);
  const diskNumber = bytes.readUInt16LE(endOffset + 4);
  const centralDirectoryDisk = bytes.readUInt16LE(endOffset + 6);
  const entryCount = bytes.readUInt16LE(endOffset + 10);
  const centralDirectorySize = bytes.readUInt32LE(endOffset + 12);
  const centralDirectoryOffset = bytes.readUInt32LE(endOffset + 16);
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entryCount === 0xffff ||
    centralDirectoryOffset === 0xffffffff
  ) {
    throw new DocumentExtractionError(
      "DOCX_ZIP64_UNSUPPORTED",
      "不支持分卷或ZIP64格式的DOCX文件",
    );
  }
  if (entryCount < 1 || entryCount > MAX_DOCX_ENTRIES) {
    throw new DocumentExtractionError(
      "DOCX_TOO_MANY_ENTRIES",
      `DOCX内部文件数量超过${MAX_DOCX_ENTRIES}项限制`,
    );
  }
  if (centralDirectoryOffset + centralDirectorySize > endOffset) {
    throw new DocumentExtractionError("DOCX_INVALID_ZIP", "DOCX目录结构无效");
  }

  let offset = centralDirectoryOffset;
  let uncompressedBytes = 0;
  let compressedBytes = 0;
  let hasDocumentXml = false;
  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > bytes.length ||
      bytes.readUInt32LE(offset) !== 0x02014b50
    ) {
      throw new DocumentExtractionError(
        "DOCX_INVALID_ZIP",
        "DOCX目录条目无效",
      );
    }
    const flags = bytes.readUInt16LE(offset + 8);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const fileNameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const nextOffset =
      offset + 46 + fileNameLength + extraLength + commentLength;
    if (nextOffset > bytes.length) {
      throw new DocumentExtractionError(
        "DOCX_INVALID_ZIP",
        "DOCX目录条目越界",
      );
    }
    if ((flags & 0x0001) !== 0) {
      throw new DocumentExtractionError(
        "DOCX_ENCRYPTED",
        "不支持加密的DOCX文件",
      );
    }
    if (uncompressedSize > MAX_DOCX_ENTRY_BYTES) {
      throw new DocumentExtractionError(
        "DOCX_ENTRY_TOO_LARGE",
        "DOCX内部单个文件解压后过大",
      );
    }
    const fileName = bytes
      .subarray(offset + 46, offset + 46 + fileNameLength)
      .toString("utf8")
      .replaceAll("\\", "/");
    if (fileName === "word/document.xml") hasDocumentXml = true;
    uncompressedBytes += uncompressedSize;
    compressedBytes += compressedSize;
    if (uncompressedBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new DocumentExtractionError(
        "DOCX_UNCOMPRESSED_TOO_LARGE",
        "DOCX解压后总大小超过64MB限制",
      );
    }
    offset = nextOffset;
  }
  if (!hasDocumentXml) {
    throw new DocumentExtractionError(
      "DOCX_DOCUMENT_XML_MISSING",
      "文件不是有效的DOCX文档",
    );
  }
  if (
    compressedBytes > 0 &&
    uncompressedBytes / compressedBytes > MAX_DOCX_COMPRESSION_RATIO
  ) {
    throw new DocumentExtractionError(
      "DOCX_COMPRESSION_RATIO_TOO_HIGH",
      "DOCX压缩比异常，已停止解析",
    );
  }
  return { entryCount, uncompressedBytes };
}

async function extractDocx(bytes: Buffer): Promise<{
  rawText: string;
  metadata: Record<string, unknown>;
}> {
  const archive = inspectDocxArchive(bytes);
  const result = await mammoth.extractRawText({ buffer: bytes });
  return {
    rawText: result.value,
    metadata: {
      ...archive,
      warnings: result.messages.slice(0, 20).map((message) => message.message),
    },
  };
}

async function extractPdf(bytes: Buffer): Promise<{
  rawText: string;
  truncatedDuringRead: boolean;
  metadata: Record<string, unknown>;
}> {
  if (bytes.length > MAX_PDF_BYTES) {
    throw new DocumentExtractionError(
      "PDF_TOO_LARGE_TO_EXTRACT",
      "PDF超过20MB解析限制，原文件仍会保留",
    );
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    stopAtErrors: true,
    useWasm: false,
    useWorkerFetch: false,
  });
  const document = await loadingTask.promise;
  try {
    if (document.numPages > MAX_PDF_PAGES) {
      throw new DocumentExtractionError(
        "PDF_TOO_MANY_PAGES",
        `PDF页数超过${MAX_PDF_PAGES}页限制`,
      );
    }

    const parts: string[] = [];
    let characters = 0;
    let processedPages = 0;
    let truncatedDuringRead = false;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const textContent = await page.getTextContent({
        disableNormalization: false,
        includeMarkedContent: false,
      });
      const pageParts: string[] = [];
      for (const item of textContent.items) {
        if (!("str" in item)) continue;
        pageParts.push(item.str);
        pageParts.push(item.hasEOL ? "\n" : " ");
        characters += item.str.length + 1;
        if (characters >= MAX_EXTRACTED_CHARACTERS) {
          truncatedDuringRead = true;
          break;
        }
      }
      parts.push(pageParts.join("").trim());
      processedPages = pageNumber;
      page.cleanup();
      if (truncatedDuringRead) break;
    }
    return {
      rawText: parts.filter(Boolean).join("\n\n"),
      truncatedDuringRead,
      metadata: {
        pageCount: document.numPages,
        processedPages,
      },
    };
  } finally {
    await document.cleanup();
    await loadingTask.destroy();
  }
}

export async function extractDocument(input: {
  bytes: Uint8Array;
  fileName: string;
  mimeType?: string;
}): Promise<DocumentExtractionResult> {
  const bytes = Buffer.from(input.bytes);
  if (bytes.length < 1) {
    throw new DocumentExtractionError("EMPTY_FILE", "文件为空");
  }
  if (bytes.length > MAX_INPUT_BYTES) {
    throw new DocumentExtractionError(
      "FILE_TOO_LARGE",
      "文件超过25MB解析限制",
    );
  }

  const extension = extensionOf(input.fileName);
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new DocumentExtractionError(
      "FILE_TYPE_UNSUPPORTED",
      "该文件类型暂不支持文本解析",
    );
  }

  let rawText = "";
  const format = extension.slice(1) as ExtractionFormat;
  let metadata: Record<string, unknown> = {};
  let truncatedDuringRead = false;

  if (extension === ".docx") {
    const extracted = await extractDocx(bytes);
    rawText = extracted.rawText;
    metadata = extracted.metadata;
  } else if (extension === ".pdf") {
    const extracted = await extractPdf(bytes);
    rawText = extracted.rawText;
    metadata = extracted.metadata;
    truncatedDuringRead = extracted.truncatedDuringRead;
  } else {
    rawText = decodePlainText(bytes);
    if (extension === ".json" && rawText.length <= 5 * 1024 * 1024) {
      try {
        rawText = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        throw new DocumentExtractionError(
          "JSON_INVALID",
          "JSON文件内容格式无效",
        );
      }
    }
  }

  const bounded = boundedText(rawText);
  const truncated = truncatedDuringRead || bounded.truncated;
  const text = bounded.text;
  if (!text) {
    throw new DocumentExtractionError(
      "NO_TEXT_EXTRACTED",
      "文档中没有可提取的文字，原文件仍会保留",
    );
  }
  return {
    format,
    text,
    summary: previewSummary(text, truncated),
    truncated,
    metadata: {
      ...metadata,
      mimeType: input.mimeType || "application/octet-stream",
      sourceBytes: bytes.length,
      sourceCharacters: bounded.sourceCharacters,
      extractedCharacters: text.length,
      truncated,
    },
  };
}
