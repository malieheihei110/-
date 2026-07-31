import { rmSync } from "node:fs";
import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite, type SqliteDatabase } from "@/lib/server/database";
import { badRequest, conflict, forbidden, notFound } from "@/lib/server/errors";
import { resolveStoredObject } from "@/lib/server/storage";
import { enumValue, optionalString } from "@/lib/server/validation";

export const runtime = "nodejs";

const UPLOAD_STATUSES = ["pending", "ready", "failed"] as const;

type UploadRow = {
  id: string;
  original_name: string;
  object_key: string;
  storage_provider: "local" | "cos";
  mime_type: string;
  size_bytes: number;
  sha256: string | null;
  status: "pending" | "ready" | "failed" | "deleted";
  extraction_status: "pending" | "processing" | "succeeded" | "failed" | "unsupported";
  extracted_text: string | null;
  extracted_summary: string | null;
  extraction_error: string | null;
  extraction_metadata_json: string | null;
  extracted_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
};

function readUpload(id: string): UploadRow {
  const row = getSqlite()
    .prepare("SELECT * FROM uploads WHERE id = ?")
    .get(id) as UploadRow | undefined;
  if (!row) notFound("上传记录不存在");
  return row;
}

function serialize(row: UploadRow) {
  return {
    id: row.id,
    originalName: row.original_name,
    objectKey: row.object_key,
    storageProvider: row.storage_provider,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: row.status,
    extractionStatus: row.extraction_status,
    extractedText: row.extracted_text,
    extractedSummary: row.extracted_summary,
    extractionError: row.extraction_error,
    extractionMetadata: row.extraction_metadata_json
      ? JSON.parse(row.extraction_metadata_json)
      : null,
    extractedAt: row.extracted_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertOwnerOrAdmin(
  actor: { id: string; role: string },
  upload: UploadRow,
): void {
  if (actor.role !== "admin" && actor.id !== upload.created_by) forbidden();
}

function assertUploadNotReferenced(
  database: SqliteDatabase,
  uploadId: string,
): void {
  const referenced = database
    .prepare(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM knowledge_items WHERE source_upload_id = ?
       ) OR EXISTS (
         SELECT 1 FROM document_templates WHERE file_upload_id = ?
       ) OR EXISTS (
         SELECT 1 FROM quote_versions WHERE document_template_upload_id = ?
       ) OR EXISTS (
         SELECT 1
         FROM quote_versions v, json_each(v.facts_json, '$.sourceUploadIds') s
         WHERE s.value = ?
       )`,
    )
    .get(uploadId, uploadId, uploadId, uploadId);
  if (referenced) {
    conflict("文件已被知识库、模板或报价引用，不能删除", "UPLOAD_IN_USE");
  }
}

function removeLocalFile(upload: UploadRow): void {
  if (upload.storage_provider !== "local") {
    conflict("当前对象存储文件不能由本机删除", "UPLOAD_DELETE_UNSUPPORTED");
  }
  const target = resolveStoredObject(upload.object_key, "uploads");
  if (!target) conflict("文件存储地址无效", "INVALID_FILE_PATH");
  rmSync(target, { force: true });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const upload = readUpload(id);
    assertOwnerOrAdmin(actor, upload);
    return apiSuccess(serialize(upload));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    const before = readUpload(id);
    assertOwnerOrAdmin(actor, before);
    if (before.status === "deleted") notFound("上传记录不存在");

    const body = await readJsonObject(request, 32_768);
    const status =
      body.status === undefined
        ? before.status
        : enumValue(body.status, "status", UPLOAD_STATUSES);
    const sha256 =
      body.sha256 === undefined
        ? before.sha256
        : optionalString(body.sha256, "sha256", 64)?.toLowerCase() ?? null;
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
      badRequest("sha256必须是64位十六进制字符串");
    }
    if (status === "ready" && !sha256) {
      badRequest("文件标记为ready前必须提供sha256");
    }
    if (status === before.status && sha256 === before.sha256) {
      badRequest("没有需要更新的字段");
    }

    const now = Date.now();
    const operationRequestId = requestId(request);
    const database = getSqlite();
    database.transaction(() => {
      database
        .prepare(
          "UPDATE uploads SET status = ?, sha256 = ?, updated_at = ? WHERE id = ?",
        )
        .run(status, sha256, now, id);
      writeAudit(
        {
          actorUserId: actor.id,
          action: "upload.metadata.update",
          entityType: "upload",
          entityId: id,
          before: { status: before.status, sha256: before.sha256 },
          after: { status, sha256 },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(serialize(readUpload(id)));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    const before = readUpload(id);
    assertOwnerOrAdmin(actor, before);
    if (before.status === "deleted") notFound("上传记录不存在");

    const now = Date.now();
    const operationRequestId = requestId(request);
    const database = getSqlite();
    database.transaction(() => {
      assertUploadNotReferenced(database, id);
      removeLocalFile(before);
      database
        .prepare(
          "UPDATE uploads SET status = 'deleted', updated_at = ? WHERE id = ?",
        )
        .run(now, id);
      writeAudit(
        {
          actorUserId: actor.id,
          action: "upload.metadata.delete",
          entityType: "upload",
          entityId: id,
          before: { status: before.status },
          after: {
            status: "deleted",
            physicalFileDeleted: true,
            quotaBytesRetained: before.size_bytes,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess({ id, deleted: true });
  } catch (error) {
    return apiError(error);
  }
}
