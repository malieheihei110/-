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
import { badRequest, notFound } from "@/lib/server/errors";
import {
  QuoteTemplateError,
  validateQuoteTemplateUpload,
} from "@/lib/server/quote-document";
import { requireRole } from "@/lib/server/rbac";
import {
  enumValue,
  optionalString,
  pagination,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const TEMPLATE_TYPES = ["quote", "proposal", "email", "prompt"] as const;

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const templateType = url.searchParams.get("type")
      ? enumValue(url.searchParams.get("type"), "type", TEMPLATE_TYPES)
      : null;
    const canSeeInactive =
      actor.role === "admin" || actor.role === "technical_reviewer";

    const conditions = [canSeeInactive ? "1 = 1" : "t.is_active = 1"];
    const parameters: unknown[] = [];
    if (templateType) {
      conditions.push("t.template_type = ?");
      parameters.push(templateType);
    }
    const where = `WHERE ${conditions.join(" AND ")}`;
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          t.id,
          t.name,
          t.template_type AS templateType,
          t.content_text AS contentText,
          t.file_upload_id AS fileUploadId,
          t.version,
          t.is_active AS isActive,
          t.created_by AS createdBy,
          t.updated_by AS updatedBy,
          t.created_at AS createdAt,
          t.updated_at AS updatedAt
        FROM document_templates t
        ${where}
        ORDER BY t.updated_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = database
      .prepare(
        `SELECT COUNT(*) AS count FROM document_templates t ${where}`,
      )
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
    requireRole(actor, "admin");
    const body = await readJsonObject(request);
    const name = requiredString(body.name, "name", { max: 160 });
    const templateType = enumValue(body.templateType, "templateType", TEMPLATE_TYPES);
    const contentText = optionalString(
      body.contentText,
      "contentText",
      750_000,
    );
    const fileUploadId = optionalString(
      body.fileUploadId,
      "fileUploadId",
      64,
    );
    if (!contentText && !fileUploadId) {
      badRequest("contentText与fileUploadId至少提供一个");
    }

    const database = getSqlite();
    if (
      fileUploadId &&
      !database
        .prepare("SELECT 1 FROM uploads WHERE id = ? AND status = 'ready'")
        .get(fileUploadId)
    ) {
      notFound("关联文件不存在或尚未上传完成");
    }
    if (templateType === "quote" && fileUploadId) {
      try {
        await validateQuoteTemplateUpload(fileUploadId);
      } catch (error) {
        if (error instanceof QuoteTemplateError) {
          badRequest(error.message, "INVALID_QUOTE_TEMPLATE");
        }
        throw error;
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const operationRequestId = requestId(request);
    database.transaction(() => {
      database
        .prepare(
          `UPDATE document_templates
           SET is_active = 0, updated_at = ?
           WHERE template_type = ? AND is_active = 1`,
        )
        .run(now, templateType);
      database
        .prepare(
          `INSERT INTO document_templates (
            id, name, template_type, content_text, file_upload_id,
            version, is_active, created_by, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`,
        )
        .run(
          id,
          name,
          templateType,
          contentText,
          fileUploadId,
          actor.id,
          actor.id,
          now,
          now,
        );
      writeAudit(
        {
          actorUserId: actor.id,
          action: "template.create",
          entityType: "template",
          entityId: id,
          after: {
            name,
            templateType,
            fileUploadId,
            version: 1,
            isActive: true,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      {
        id,
        name,
        templateType,
        contentText,
        fileUploadId,
        version: 1,
        isActive: true,
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
