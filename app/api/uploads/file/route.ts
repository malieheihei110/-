import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError, apiSuccess, assertSameOrigin, requestId } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { badRequest } from "@/lib/server/errors";
import {
  DocumentExtractionError,
  extractDocument,
  supportsDocumentExtraction,
} from "@/lib/server/document-extraction";
import { resolveStoredObject } from "@/lib/server/storage";
import { assertUploadLimits } from "@/lib/server/upload-limits";

export const runtime = "nodejs";

const ALLOWED_EXTENSIONS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".png",
  ".jpg",
  ".jpeg",
  ".txt",
  ".md",
  ".csv",
  ".json",
]);

function maxUploadBytes(): number {
  const configured = Number(process.env.MAX_UPLOAD_BYTES ?? "");
  return Number.isSafeInteger(configured) && configured > 0
    ? Math.min(configured, 50 * 1024 * 1024)
    : 25 * 1024 * 1024;
}

function safeName(originalName: string): string {
  return originalName
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_")
    .replace(/\s+/g, "_")
    .slice(-120) || "file";
}

function extractionError(error: unknown): { code: string; message: string } {
  if (error instanceof DocumentExtractionError) {
    return { code: error.code, message: error.message.slice(0, 2_000) };
  }
  console.error("[upload] document extraction failed", error);
  return { code: "EXTRACTION_FAILED", message: "文件解析失败，原文件已保留" };
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const limit = maxUploadBytes();
    const declaredSize = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredSize) && declaredSize > limit + 128_000) {
      badRequest("文件超过上传大小限制", "FILE_TOO_LARGE");
    }

    const formData = await request.formData();
    const candidate = formData.get("file");
    if (!(candidate instanceof File)) {
      badRequest("请选择需要上传的文件", "FILE_REQUIRED");
    }
    if (candidate.size < 1 || candidate.size > limit) {
      badRequest("文件为空或超过上传大小限制", "FILE_TOO_LARGE");
    }
    const extension = path.extname(candidate.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      badRequest("暂不支持该文件类型", "FILE_TYPE_NOT_ALLOWED");
    }

    const bytes = Buffer.from(await candidate.arrayBuffer());
    if (bytes.byteLength !== candidate.size) {
      badRequest("文件读取不完整，请重新上传", "FILE_SIZE_MISMATCH");
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    const datePath = new Date(now).toISOString().slice(0, 7).replace("-", "/");
    const relativePath = path.join(datePath, `${id}-${safeName(candidate.name)}`);
    const objectKey = `uploads/${relativePath.replaceAll("\\", "/")}`;
    const target = resolveStoredObject(objectKey, "uploads");
    if (!target) {
      badRequest("文件路径无效", "INVALID_FILE_PATH");
    }
    const mimeType = candidate.type.slice(0, 120) || "application/octet-stream";
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const operationRequestId = requestId(request);
    const database = getSqlite();

    database.transaction(() => {
      assertUploadLimits(database, actor.id, candidate.size, now);
      database.prepare(
        `INSERT INTO uploads (
          id, original_name, object_key, storage_provider, mime_type,
          size_bytes, sha256, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, 'local', ?, ?, ?, 'pending', ?, ?, ?)`,
      ).run(
        id,
        candidate.name.slice(0, 255),
        objectKey,
        mimeType,
        candidate.size,
        sha256,
        actor.id,
        now,
        now,
      );
      writeAudit({
        actorUserId: actor.id,
        action: "upload.create",
        entityType: "upload",
        entityId: id,
        after: { objectKey, mimeType, sizeBytes: candidate.size, status: "pending" },
        requestId: operationRequestId,
      }, database);
    })();

    try {
      await mkdir(/* turbopackIgnore: true */ path.dirname(target), {
        recursive: true,
      });
      await writeFile(/* turbopackIgnore: true */ target, bytes, { flag: "wx" });
      database.prepare(
        `UPDATE uploads
         SET status = 'ready', extraction_status = ?, updated_at = ?
         WHERE id = ?`,
      ).run(supportsDocumentExtraction(candidate.name) ? "processing" : "unsupported", Date.now(), id);
    } catch (error) {
      database.prepare(
        `UPDATE uploads
         SET status = 'failed', extraction_status = 'failed',
             extraction_error = ?, updated_at = ?
         WHERE id = ?`,
      ).run("文件保存失败，无法解析", Date.now(), id);
      throw error;
    }

    writeAudit({
      actorUserId: actor.id,
      action: "upload.ready",
      entityType: "upload",
      entityId: id,
      after: { status: "ready", sha256 },
      requestId: operationRequestId,
    });

    let extractionStatus: "succeeded" | "failed" | "unsupported";
    let extractedSummary: string | null = null;
    let extractionFailure: string | null = null;
    if (!supportsDocumentExtraction(candidate.name)) {
      extractionStatus = "unsupported";
      extractionFailure = "该文件类型暂不支持文本解析";
      database.prepare(
        `UPDATE uploads
         SET extraction_error = ?, extracted_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(extractionFailure, Date.now(), Date.now(), id);
    } else {
      try {
        const extracted = await extractDocument({
          bytes,
          fileName: candidate.name,
          mimeType,
        });
        const extractedAt = Date.now();
        database.prepare(
          `UPDATE uploads
           SET extraction_status = 'succeeded', extracted_text = ?,
               extracted_summary = ?, extraction_error = NULL,
               extraction_metadata_json = ?, extracted_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          extracted.text,
          extracted.summary,
          JSON.stringify(extracted.metadata),
          extractedAt,
          extractedAt,
          id,
        );
        extractionStatus = "succeeded";
        extractedSummary = extracted.summary;
        writeAudit({
          actorUserId: actor.id,
          action: "upload.extraction.succeeded",
          entityType: "upload",
          entityId: id,
          after: {
            format: extracted.format,
            extractedCharacters: extracted.text.length,
            truncated: extracted.truncated,
          },
          requestId: operationRequestId,
        });
      } catch (error) {
        const failure = extractionError(error);
        const extractedAt = Date.now();
        database.prepare(
          `UPDATE uploads
           SET extraction_status = 'failed', extracted_text = NULL,
               extracted_summary = NULL, extraction_error = ?,
               extraction_metadata_json = ?, extracted_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          failure.message,
          JSON.stringify({ code: failure.code }),
          extractedAt,
          extractedAt,
          id,
        );
        extractionStatus = "failed";
        extractionFailure = failure.message;
        writeAudit({
          actorUserId: actor.id,
          action: "upload.extraction.failed",
          entityType: "upload",
          entityId: id,
          after: { code: failure.code },
          requestId: operationRequestId,
        });
      }
    }

    return apiSuccess({
      id,
      originalName: candidate.name,
      objectKey,
      mimeType,
      sizeBytes: candidate.size,
      sha256,
      status: "ready",
      extractionStatus,
      extractedSummary,
      extractionError: extractionFailure,
    }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
