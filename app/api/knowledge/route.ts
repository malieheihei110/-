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
import { notFound } from "@/lib/server/errors";
import { requireRole } from "@/lib/server/rbac";
import {
  enumValue,
  optionalString,
  pagination,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const KNOWLEDGE_STATUSES = ["draft", "published", "archived"] as const;

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const requestedStatus = url.searchParams.get("status");
    const canSeeNonPublished =
      actor.role === "admin" || actor.role === "technical_reviewer";
    const status = canSeeNonPublished
      ? requestedStatus
        ? enumValue(requestedStatus, "status", KNOWLEDGE_STATUSES)
        : null
      : "published";
    const category = url.searchParams.get("category")?.trim() || null;
    const search = url.searchParams.get("q")?.trim().slice(0, 100) || null;

    const conditions: string[] = [];
    const parameters: unknown[] = [];
    if (status) {
      conditions.push("k.status = ?");
      parameters.push(status);
    } else {
      conditions.push("k.status != 'archived'");
    }
    if (category) {
      conditions.push("k.category = ?");
      parameters.push(category);
    }
    if (search) {
      conditions.push("(k.title LIKE ? OR k.content LIKE ?)");
      parameters.push(`%${search}%`, `%${search}%`);
    }
    const where = `WHERE ${conditions.join(" AND ")}`;
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          k.id,
          k.title,
          k.category,
          k.content,
          k.source_upload_id AS sourceUploadId,
          k.status,
          k.version,
          k.created_by AS createdBy,
          k.updated_by AS updatedBy,
          k.created_at AS createdAt,
          k.updated_at AS updatedAt
        FROM knowledge_items k
        ${where}
        ORDER BY k.updated_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = database
      .prepare(`SELECT COUNT(*) AS count FROM knowledge_items k ${where}`)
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
    requireRole(actor, "technical_reviewer", "admin");
    const body = await readJsonObject(request);
    const title = requiredString(body.title, "title", { max: 200 });
    const category = requiredString(body.category, "category", { max: 80 });
    const content = requiredString(body.content, "content", {
      max: 500_000,
    });
    const sourceUploadId = optionalString(
      body.sourceUploadId,
      "sourceUploadId",
      64,
    );
    const status =
      body.status === undefined
        ? "draft"
        : enumValue(body.status, "status", KNOWLEDGE_STATUSES);
    const database = getSqlite();
    if (
      sourceUploadId &&
      !database
        .prepare("SELECT 1 FROM uploads WHERE id = ? AND status != 'deleted'")
        .get(sourceUploadId)
    ) {
      notFound("关联的上传文件不存在");
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const operationRequestId = requestId(request);
    database.transaction(() => {
      database
        .prepare(
          `INSERT INTO knowledge_items (
            id, title, category, content, source_upload_id, status,
            version, created_by, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(
          id,
          title,
          category,
          content,
          sourceUploadId,
          status,
          actor.id,
          actor.id,
          now,
          now,
        );
      writeAudit(
        {
          actorUserId: actor.id,
          action: "knowledge.create",
          entityType: "knowledge",
          entityId: id,
          after: { title, category, status, sourceUploadId, version: 1 },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      { id, title, category, content, sourceUploadId, status, version: 1 },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
