import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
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
import { conflict } from "@/lib/server/errors";
import {
  generateQuoteDocx,
  QuoteTemplateError,
  type QuoteDocumentInput,
} from "@/lib/server/quote-document";
import { assertCanEditQuote, readQuote } from "@/lib/server/quotes";
import {
  generatedObjectKey,
  resolveStoredObject,
} from "@/lib/server/storage";
import { requiredInteger } from "@/lib/server/validation";

export const runtime = "nodejs";

type VersionRow = Omit<
  QuoteDocumentInput,
  | "quoteId"
  | "quoteNo"
  | "customerName"
  | "projectAddress"
  | "serviceType"
  | "lineItems"
>;

type ExistingDocument = {
  id: string;
  fileName: string;
  sha256: string;
  generatedAt: number;
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    const body = await readJsonObject(request, 32_768);
    const expectedRevision = requiredInteger(
      body.expectedRevision,
      "expectedRevision",
      { min: 1 },
    );
    const quote = readQuote(id);
    assertCanEditQuote(actor, quote);
    const database = getSqlite();

    if (quote.status === "issued") {
      const existing = database
        .prepare(
          `SELECT id, file_name AS fileName, sha256,
                  generated_at AS generatedAt
           FROM generated_documents
           WHERE quote_id = ? AND format = 'docx'
           ORDER BY generated_at DESC
           LIMIT 1`,
        )
        .get(id) as ExistingDocument | undefined;
      if (!existing) {
        conflict("报价已标记出具，但正式文件记录缺失", "DOCUMENT_MISSING");
      }
      return apiSuccess({
        quoteId: id,
        status: quote.status,
        revision: quote.revision,
        document: existing,
      });
    }
    if (quote.status !== "approved") {
      conflict("只有完成商务审批的报价才能正式出具", "QUOTE_NOT_APPROVED");
    }
    if (quote.revision !== expectedRevision) {
      conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
    }

    const version = database
      .prepare(
        `SELECT
          id AS versionId,
          facts_json AS factsJson,
          scope_json AS scopeJson,
          pricing_rule_version AS pricingRuleVersion,
          document_template_version AS documentTemplateVersion,
          document_template_name AS documentTemplateName,
          document_template_upload_id AS documentTemplateUploadId,
          document_template_content_text AS documentTemplateContentText,
          total_amount_fen AS totalAmountFen
        FROM quote_versions
        WHERE quote_id = ? AND version_no = ?`,
      )
      .get(id, quote.current_version) as VersionRow | undefined;
    if (!version) {
      conflict("报价当前版本不存在", "VERSION_MISSING");
    }
    const lineItems = database
      .prepare(
        `SELECT item_name AS itemName, note, amount_fen AS amountFen
         FROM quote_line_items
         WHERE quote_version_id = ?
         ORDER BY sort_order`,
      )
      .all(version.versionId) as QuoteDocumentInput["lineItems"];

    let generated;
    try {
      generated = await generateQuoteDocx({
        ...version,
        quoteId: id,
        quoteNo: quote.quote_no,
        customerName: quote.customer_name,
        projectAddress: quote.project_address,
        serviceType: quote.service_type,
        lineItems,
      });
    } catch (error) {
      if (error instanceof QuoteTemplateError) {
        conflict(error.message, "TEMPLATE_RENDER_FAILED");
      }
      throw error;
    }

    const documentId = crypto.randomUUID();
    const generatedAt = Date.now();
    const objectKey = generatedObjectKey(documentId, generatedAt, "docx");
    const target = resolveStoredObject(objectKey, "generated");
    if (!target) {
      conflict("正式文件存储地址无效", "DOCUMENT_PATH_INVALID");
    }
    const fileName = `${quote.quote_no}-正式报价.docx`;
    const mimeType =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const sha256 = createHash("sha256")
      .update(generated.bytes)
      .digest("hex");
    await mkdir(/* turbopackIgnore: true */ path.dirname(target), {
      recursive: true,
    });
    await writeFile(/* turbopackIgnore: true */ target, generated.bytes, {
      flag: "wx",
    });

    const operationRequestId = requestId(request);
    try {
      database.transaction(() => {
        const updated = database
          .prepare(
            `UPDATE quotes
             SET status = 'issued', revision = revision + 1, updated_at = ?
             WHERE id = ? AND status = 'approved' AND revision = ?`,
          )
          .run(generatedAt, id, expectedRevision);
        if (updated.changes !== 1) {
          conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
        }
        database
          .prepare(
            `INSERT INTO generated_documents (
              id, quote_id, quote_version_id, format, file_name, mime_type,
              object_key, sha256, size_bytes, template_identifier,
              generated_by, generated_at
            ) VALUES (?, ?, ?, 'docx', ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            documentId,
            id,
            version.versionId,
            fileName,
            mimeType,
            objectKey,
            sha256,
            generated.bytes.byteLength,
            generated.templateIdentifier,
            actor.id,
            generatedAt,
          );
        writeAudit(
          {
            quoteId: id,
            actorUserId: actor.id,
            action: "quote.issue",
            entityType: "generated_document",
            entityId: documentId,
            before: {
              status: quote.status,
              revision: quote.revision,
            },
            after: {
              status: "issued",
              revision: expectedRevision + 1,
              quoteVersion: quote.current_version,
              format: "docx",
              fileName,
              sha256,
              sizeBytes: generated.bytes.byteLength,
              templateIdentifier: generated.templateIdentifier,
            },
            requestId: operationRequestId,
          },
          database,
        );
      })();
    } catch (error) {
      await rm(/* turbopackIgnore: true */ target, { force: true });
      throw error;
    }

    return apiSuccess(
      {
        quoteId: id,
        status: "issued",
        revision: expectedRevision + 1,
        document: {
          id: documentId,
          fileName,
          sha256,
          sizeBytes: generated.bytes.byteLength,
          generatedAt,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
