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
import {
  QuoteTemplateError,
  validateQuoteTemplateUpload,
} from "@/lib/server/quote-document";
import { requireRole } from "@/lib/server/rbac";
import {
  enumValue,
  optionalBoolean,
  optionalString,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const TEMPLATE_TYPES = ["quote", "proposal", "email", "prompt"] as const;

type TemplateRow = {
  id: string;
  name: string;
  template_type: (typeof TEMPLATE_TYPES)[number];
  content_text: string | null;
  file_upload_id: string | null;
  version: number;
  is_active: number;
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
};

function readTemplate(id: string): TemplateRow {
  const row = getSqlite()
    .prepare("SELECT * FROM document_templates WHERE id = ?")
    .get(id) as TemplateRow | undefined;
  if (!row) notFound("模板不存在");
  return row;
}

function serialize(row: TemplateRow) {
  return {
    id: row.id,
    name: row.name,
    templateType: row.template_type,
    contentText: row.content_text,
    fileUploadId: row.file_upload_id,
    version: row.version,
    isActive: row.is_active === 1,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const template = readTemplate(id);
    if (
      template.is_active !== 1 &&
      actor.role !== "admin" &&
      actor.role !== "technical_reviewer"
    ) {
      forbidden();
    }
    return apiSuccess(serialize(template));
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
    requireRole(actor, "admin");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const before = readTemplate(id);

    const name =
      body.name === undefined
        ? before.name
        : requiredString(body.name, "name", { max: 160 });
    const templateType =
      body.templateType === undefined
        ? before.template_type
        : enumValue(body.templateType, "templateType", TEMPLATE_TYPES);
    const contentText =
      body.contentText === undefined
        ? before.content_text
        : optionalString(body.contentText, "contentText", 750_000);
    const fileUploadId =
      body.fileUploadId === undefined
        ? before.file_upload_id
        : optionalString(body.fileUploadId, "fileUploadId", 64);
    const requestedActive = optionalBoolean(body.isActive, "isActive");
    const isActive =
      requestedActive === null ? before.is_active === 1 : requestedActive;
    if (!contentText && !fileUploadId) {
      badRequest("contentText与fileUploadId至少保留一个");
    }

    if (
      name === before.name &&
      templateType === before.template_type &&
      contentText === before.content_text &&
      fileUploadId === before.file_upload_id &&
      isActive === (before.is_active === 1)
    ) {
      badRequest("没有需要更新的字段");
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

    const now = Date.now();
    const nextVersion = before.version + 1;
    const operationRequestId = requestId(request);
    database.transaction(() => {
      if (isActive) {
        database
          .prepare(
            `UPDATE document_templates
             SET is_active = 0, updated_at = ?
             WHERE template_type = ? AND id <> ? AND is_active = 1`,
          )
          .run(now, templateType, id);
      }
      database
        .prepare(
          `UPDATE document_templates
           SET name = ?, template_type = ?, content_text = ?,
               file_upload_id = ?, version = ?, is_active = ?,
               updated_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          templateType,
          contentText,
          fileUploadId,
          nextVersion,
          isActive ? 1 : 0,
          actor.id,
          now,
          id,
        );
      writeAudit(
        {
          actorUserId: actor.id,
          action: "template.update",
          entityType: "template",
          entityId: id,
          before: {
            name: before.name,
            templateType: before.template_type,
            fileUploadId: before.file_upload_id,
            version: before.version,
            isActive: before.is_active === 1,
          },
          after: {
            name,
            templateType,
            fileUploadId,
            version: nextVersion,
            isActive,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(serialize(readTemplate(id)));
  } catch (error) {
    return apiError(error);
  }
}
