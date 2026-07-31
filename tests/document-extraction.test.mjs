import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { Document, Packer, Paragraph } from "docx";
import {
  DocumentExtractionError,
  extractDocument,
  supportsDocumentExtraction,
} from "../lib/server/document-extraction.ts";

function source(filePath) {
  return readFileSync(new URL(`../${filePath}`, import.meta.url), "utf8");
}

function createTextPdf(text) {
  const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const content = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, "ascii");
}

test("supported local document types are explicit", () => {
  for (const name of [
    "a.txt",
    "a.md",
    "a.csv",
    "a.json",
    "a.docx",
    "a.pdf",
  ]) {
    assert.equal(supportsDocumentExtraction(name), true, name);
  }
  assert.equal(supportsDocumentExtraction("legacy.doc"), false);
  assert.equal(supportsDocumentExtraction("sheet.xlsx"), false);
});

test("plain text, CSV, Markdown and JSON extraction is bounded and normalized", async () => {
  for (const [fileName, content, expected] of [
    ["notes.txt", "职业卫生\r\n现状评价", "职业卫生\n现状评价"],
    ["readme.md", "# 标题\n\n内容", "# 标题\n\n内容"],
    ["data.csv", "项目,金额\n评价,95000", "项目,金额\n评价,95000"],
    ["data.json", '{"amount":95000}', '"amount": 95000'],
  ]) {
    const result = await extractDocument({
      bytes: Buffer.from(content, "utf8"),
      fileName,
      mimeType: "text/plain",
    });
    assert.match(result.text, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.ok(result.summary.length > 0);
    assert.equal(result.truncated, false);
  }

  const large = await extractDocument({
    bytes: Buffer.from("中".repeat(510_000), "utf8"),
    fileName: "large.txt",
  });
  assert.equal(large.truncated, true);
  assert.ok(large.text.length <= 500_000);
  assert.ok(large.summary.length <= 2_000);
});

test("DOCX extraction reads text after archive safety checks", async () => {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph("职业卫生现状评价"),
          new Paragraph("报价金额 95000 元"),
        ],
      },
    ],
  });
  const bytes = await Packer.toBuffer(document);
  const result = await extractDocument({
    bytes,
    fileName: "quote.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  assert.match(result.text, /职业卫生现状评价/);
  assert.match(result.text, /95000/);
  assert.equal(result.format, "docx");
  assert.equal(typeof result.metadata.entryCount, "number");

  await assert.rejects(
    () =>
      extractDocument({
        bytes: Buffer.from("not-a-zip"),
        fileName: "broken.docx",
      }),
    (error) =>
      error instanceof DocumentExtractionError &&
      error.code === "DOCX_INVALID_ZIP",
  );
});

test("PDF extraction reads text without an external service", async () => {
  const result = await extractDocument({
    bytes: createTextPdf("Occupational health quote 95000"),
    fileName: "quote.pdf",
    mimeType: "application/pdf",
  });
  assert.match(result.text, /Occupational health quote 95000/);
  assert.equal(result.format, "pdf");
  assert.equal(result.metadata.pageCount, 1);
});

test("migration and APIs persist extraction state and gate knowledge import", () => {
  const migrationSource = source("db/migrations.ts");
  const migrations = [
    ...migrationSource.matchAll(
      /version:\s*(\d+),\s*sql:\s*`([\s\S]*?)`,\s*\n\s*},/g,
    ),
  ].sort((left, right) => Number(left[1]) - Number(right[1]));
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON;");
  for (const migration of migrations) database.exec(migration[2]);
  const uploadColumns = database
    .prepare("PRAGMA table_info(uploads)")
    .all()
    .map((column) => column.name);
  for (const column of [
    "extraction_status",
    "extracted_text",
    "extracted_summary",
    "extraction_error",
    "extraction_metadata_json",
    "extracted_at",
  ]) {
    assert.ok(uploadColumns.includes(column), column);
  }
  database.close();

  const uploadRoute = source("app/api/uploads/file/route.ts");
  assert.match(uploadRoute, /extractDocument/);
  assert.match(uploadRoute, /upload\.extraction\.failed/);
  assert.match(uploadRoute, /status:\s*"ready"/);
  const knowledgeRoute = source("app/api/knowledge/route.ts");
  assert.match(knowledgeRoute, /importExtractedContent/);
  assert.match(knowledgeRoute, /EXTRACTION_NOT_READY/);
  assert.match(knowledgeRoute, /actor\.role !== "admin"/);
});
