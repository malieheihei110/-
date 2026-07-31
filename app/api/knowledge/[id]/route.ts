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
import { badRequest, forbidden, notFound } from "@/lib/server/errors";
import { requireRole } from "@/lib/server/rbac";
import {
  enumValue,
  optionalString,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const KNOWLEDGE_STATUSES = ["draft", "published", "archived"] as const;

type KnowledgeRow = {
  id: string;
  title: string;
  category: string;
  content: string;
  source_upload_id: string | null;
  status: (typeof KNOWLEDGE_STATUSES)[number];
  version: number;
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
};

function readKnowledge(id: string): KnowledgeRow {
  const item = getSqlite()
    .prepare("SELECT * FROM knowledge_items WHERE id = ?")
    .get(id) as KnowledgeRow | undefined;
  if (!item) notFound("知识条目不存在");
  return item;
}

function serialize(item: KnowledgeRow) {
  return {
    id: item.id,
    title: item.title,
    category: item.category,
    content: item.content,
    sourceUploadId: item.source_upload_id,
    status: item.status,
    version: item.version,
    createdBy: item.created_by,
    updatedBy: item.updated_by,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const item = readKnowledge(id);
    if (
      item.status !== "published" &&
      actor.role !== "admin" &&
      actor.role !== "technical_reviewer"
    ) {
      forbidden();
    }
    return apiSuccess(serialize(item));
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
    requireRole(actor, "technical_reviewer", "admin");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const before = readKnowledge(id);

    const title =
      body.title === undefined
        ? before.title
        : requiredString(body.title, "title", { max: 200 });
    const category =
      body.category === undefined
        ? before.category
        : requiredString(body.category, "category", { max: 80 });
    const content =
      body.content === undefined
        ? before.content
        : requiredString(body.content, "content", { max: 500_000 });
    const sourceUploadId =
      body.sourceUploadId === undefined
        ? before.source_upload_id
        : optionalString(body.sourceUploadId, "sourceUploadId", 64);
    const status =
      body.status === undefined
        ? before.status
        : enumValue(body.status, "status", KNOWLEDGE_STATUSES);

    if (
      title === before.title &&
      category === before.category &&
      content === before.content &&
      sourceUploadId === before.source_upload_id &&
      status === before.status
    ) {
      badRequest("没有需要更新的字段");
    }

    const database = getSqlite();
    if (
      sourceUploadId &&
      !database
        .prepare("SELECT 1 FROM uploads WHERE id = ? AND status != 'deleted'")
        .get(sourceUploadId)
    ) {
      notFound("关联的上传文件不存在");
    }

    const now = Date.now();
    const nextVersion = before.version + 1;
    const operationRequestId = requestId(request);
    database.transaction(() => {
      database
        .prepare(
          `UPDATE knowledge_items
           SET title = ?, category = ?, content = ?, source_upload_id = ?,
               status = ?, version = ?, updated_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title,
          category,
          content,
          sourceUploadId,
          status,
          nextVersion,
          actor.id,
          now,
          id,
        );
      writeAudit(
        {
          actorUserId: actor.id,
          action: "knowledge.update",
          entityType: "knowledge",
          entityId: id,
          before: {
            title: before.title,
            category: before.category,
            status: before.status,
            sourceUploadId: before.source_upload_id,
            version: before.version,
          },
          after: { title, category, status, sourceUploadId, version: nextVersion },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(serialize(readKnowledge(id)));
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
    requireRole(actor, "technical_reviewer", "admin");
    const { id } = await context.params;
    const before = readKnowledge(id);
    const now = Date.now();
    const operationRequestId = requestId(request);

    getSqlite().transaction(() => {
      getSqlite()
        .prepare(
          `UPDATE knowledge_items
           SET status = 'archived', version = version + 1,
               updated_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(actor.id, now, id);
      writeAudit({
        actorUserId: actor.id,
        action: "knowledge.archive",
        entityType: "knowledge",
        entityId: id,
        before: { status: before.status, version: before.version },
        after: { status: "archived", version: before.version + 1 },
        requestId: operationRequestId,
      });
    })();

    return apiSuccess({ id, archived: true });
  } catch (error) {
    return apiError(error);
  }
}
