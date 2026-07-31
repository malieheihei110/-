import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { badRequest } from "@/lib/server/errors";
import { assertUploadLimits } from "@/lib/server/upload-limits";
import {
  pagination,
  requiredInteger,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

function maxUploadBytes(): number {
  const configured = Number(process.env.MAX_UPLOAD_BYTES ?? "");
  return Number.isSafeInteger(configured) &&
    configured > 0 &&
    configured <= 500 * 1024 * 1024
    ? configured
    : 25 * 1024 * 1024;
}

function storageProvider(): "local" | "cos" {
  return process.env.UPLOAD_STORAGE_PROVIDER === "cos" ? "cos" : "local";
}

function safeObjectName(originalName: string): string {
  const cleaned = originalName
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_")
    .replace(/\s+/g, "_")
    .slice(-120);
  return cleaned || "file";
}

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const status = url.searchParams.get("status")?.trim() || null;
    if (
      status &&
      !["pending", "ready", "failed", "deleted"].includes(status)
    ) {
      badRequest("status无效");
    }

    const conditions: string[] = [];
    const parameters: unknown[] = [];
    if (actor.role !== "admin") {
      conditions.push("u.created_by = ?");
      parameters.push(actor.id);
    }
    if (status) {
      conditions.push("u.status = ?");
      parameters.push(status);
    } else {
      conditions.push("u.status != 'deleted'");
    }
    const where = `WHERE ${conditions.join(" AND ")}`;
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          u.id,
          u.original_name AS originalName,
          u.object_key AS objectKey,
          u.storage_provider AS storageProvider,
          u.mime_type AS mimeType,
          u.size_bytes AS sizeBytes,
          u.sha256,
          u.status,
          u.extraction_status AS extractionStatus,
          u.extracted_summary AS extractedSummary,
          u.extraction_error AS extractionError,
          u.extracted_at AS extractedAt,
          u.created_by AS createdBy,
          u.created_at AS createdAt,
          u.updated_at AS updatedAt
        FROM uploads u
        ${where}
        ORDER BY u.created_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = database
      .prepare(`SELECT COUNT(*) AS count FROM uploads u ${where}`)
      .get(...parameters) as { count: number };

    return apiSuccess({ items, total: total.count, limit, offset });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const body = await readJsonObject(request, 32_768);
    const originalName = requiredString(body.originalName, "originalName", {
      max: 255,
    });
    const mimeType = requiredString(body.mimeType, "mimeType", { max: 120 });
    const sizeBytes = requiredInteger(body.sizeBytes, "sizeBytes", {
      min: 0,
      max: maxUploadBytes(),
    });

    const id = crypto.randomUUID();
    const now = Date.now();
    const date = new Date(now).toISOString().slice(0, 10).replaceAll("-", "/");
    const objectKey = `uploads/${date}/${id}-${safeObjectName(originalName)}`;
    const provider = storageProvider();
    const operationRequestId = requestId(request);
    const database = getSqlite();

    database.transaction(() => {
      assertUploadLimits(database, actor.id, sizeBytes, now);
      database
        .prepare(
          `INSERT INTO uploads (
            id, original_name, object_key, storage_provider, mime_type,
            size_bytes, status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        )
        .run(
          id,
          originalName,
          objectKey,
          provider,
          mimeType,
          sizeBytes,
          actor.id,
          now,
          now,
        );
      writeAudit(
        {
          actorUserId: actor.id,
          action: "upload.metadata.create",
          entityType: "upload",
          entityId: id,
          after: {
            originalName,
            objectKey,
            storageProvider: provider,
            mimeType,
            sizeBytes,
            status: "pending",
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      {
        id,
        originalName,
        objectKey,
        storageProvider: provider,
        mimeType,
        sizeBytes,
        status: "pending",
        extractionStatus: "pending",
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
