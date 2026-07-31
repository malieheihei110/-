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
import { badRequest, HttpError } from "@/lib/server/errors";
import {
  AiServiceError,
  requestQuoteDraftFromAi,
  type QuoteDraftReference,
} from "@/lib/server/openai-responses";
import { requireRole } from "@/lib/server/rbac";
import {
  buildQuoteDraft,
  normalizeQuoteConversation,
  QuoteConversationValidationError,
  type QuoteDraftSource,
} from "@/lib/ai/quote-draft";
import { calculateOccupationalHealthQuote } from "@/lib/quote/occupational-health";

export const runtime = "nodejs";

const AUTO_KNOWLEDGE_LIMIT = 6;
const EXPLICIT_KNOWLEDGE_LIMIT = 10;
const MAX_KNOWLEDGE_ITEM_CHARS = 6_000;
const MAX_KNOWLEDGE_CONTEXT_CHARS = 24_000;
const EXPLICIT_UPLOAD_LIMIT = 6;
const MAX_UPLOAD_ITEM_CHARS = 6_000;
const MAX_UPLOAD_CONTEXT_CHARS = 12_000;

type KnowledgeRow = {
  id: string;
  title: string;
  category: string;
  content: string;
};

type UploadRow = {
  id: string;
  original_name: string;
  extracted_text: string;
  extracted_summary: string | null;
  created_by: string;
  is_referenced: number;
};

function referenceIds(
  value: unknown,
  field: string,
  maxItems: number,
): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    badRequest(`${field}必须是不超过${maxItems}项的ID数组`);
  }
  const normalized = value.map((item) => {
    if (typeof item !== "string") {
      badRequest(`${field}中的每一项必须是字符串`);
    }
    const id = item.trim();
    if (!id || id.length > 64) {
      badRequest(`${field}包含无效ID`);
    }
    return id;
  });
  return [...new Set(normalized)];
}

function knowledgeItemIds(value: unknown): string[] | null {
  const ids = referenceIds(
    value,
    "knowledgeItemIds",
    EXPLICIT_KNOWLEDGE_LIMIT,
  );
  return ids.length ? ids : null;
}

function sourceUploadIds(value: unknown): string[] {
  return referenceIds(value, "sourceUploadIds", EXPLICIT_UPLOAD_LIMIT);
}

function readKnowledge(requestedIds: string[] | null): QuoteDraftReference[] {
  const database = getSqlite();
  let rows: KnowledgeRow[];

  if (!requestedIds) {
    rows = database
      .prepare(
        `SELECT id, title, category, content
         FROM knowledge_items
         WHERE status = 'published'
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(AUTO_KNOWLEDGE_LIMIT) as KnowledgeRow[];
  } else {
    const placeholders = requestedIds.map(() => "?").join(", ");
    const found = database
      .prepare(
        `SELECT id, title, category, content
         FROM knowledge_items
         WHERE status = 'published' AND id IN (${placeholders})`,
      )
      .all(...requestedIds) as KnowledgeRow[];
    const byId = new Map(found.map((item) => [item.id, item]));
    if (requestedIds.some((id) => !byId.has(id))) {
      badRequest("指定知识不存在或尚未发布", "KNOWLEDGE_NOT_AVAILABLE");
    }
    rows = requestedIds.map((id) => byId.get(id) as KnowledgeRow);
  }

  let remaining = MAX_KNOWLEDGE_CONTEXT_CHARS;
  const references: QuoteDraftReference[] = [];
  for (const row of rows) {
    if (remaining <= 0) break;
    const content = row.content
      .slice(0, Math.min(MAX_KNOWLEDGE_ITEM_CHARS, remaining))
      .trim();
    if (!content) continue;
    references.push({
      sourceId: `knowledge:${row.id}`,
      sourceType: "knowledge",
      id: row.id,
      title: row.title.slice(0, 200),
      category: row.category.slice(0, 80),
      content,
    });
    remaining -= content.length;
  }
  return references;
}

function readUploads(
  requestedIds: string[],
  actor: { id: string; role: string },
): QuoteDraftReference[] {
  if (!requestedIds.length) return [];
  const database = getSqlite();
  const placeholders = requestedIds.map(() => "?").join(", ");
  const rows = database
    .prepare(
      `SELECT
         u.id,
         u.original_name,
         u.extracted_text,
         u.extracted_summary,
         u.created_by,
         CASE WHEN EXISTS (
           SELECT 1 FROM knowledge_items k
           WHERE k.source_upload_id = u.id AND k.status = 'published'
         ) OR EXISTS (
           SELECT 1 FROM document_templates t
           WHERE t.file_upload_id = u.id AND t.is_active = 1
         ) THEN 1 ELSE 0 END AS is_referenced
       FROM uploads u
       WHERE u.id IN (${placeholders})
         AND u.status = 'ready'
         AND u.extraction_status = 'succeeded'
         AND u.extracted_text IS NOT NULL`,
    )
    .all(...requestedIds) as UploadRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const available = requestedIds.every((id) => {
    const row = byId.get(id);
    return Boolean(
      row &&
        row.extracted_text.trim() &&
        (actor.role === "admin" ||
          row.created_by === actor.id ||
          row.is_referenced),
    );
  });
  if (!available) {
    badRequest(
      "指定上传文件不可读或尚未成功提取文本",
      "UPLOAD_NOT_AVAILABLE",
    );
  }

  let remaining = MAX_UPLOAD_CONTEXT_CHARS;
  const references: QuoteDraftReference[] = [];
  for (const id of requestedIds) {
    if (remaining <= 0) break;
    const row = byId.get(id) as UploadRow;
    const combined = [row.extracted_summary, row.extracted_text]
      .filter((item): item is string => Boolean(item?.trim()))
      .join("\n\n");
    const content = combined
      .slice(0, Math.min(MAX_UPLOAD_ITEM_CHARS, remaining))
      .trim();
    if (!content) continue;
    references.push({
      sourceId: `upload:${row.id}`,
      sourceType: "upload",
      id: row.id,
      title: row.original_name.slice(0, 200),
      category: "客户上传资料",
      content,
    });
    remaining -= content.length;
  }
  return references;
}

export async function POST(request: Request) {
  const operationRequestId = requestId(request);
  let actor: Awaited<ReturnType<typeof requireUser>> | null = null;
  let requirementsLength = 0;
  let knowledgeCount = 0;
  let uploadCount = 0;
  let messageCount = 0;

  try {
    assertSameOrigin(request);
    actor = await requireUser();
    requireRole(actor, "sales", "admin");
    const body = await readJsonObject(request);
    let conversation: ReturnType<typeof normalizeQuoteConversation>;
    try {
      conversation = normalizeQuoteConversation({
        requirements: body.requirements,
        messages: body.messages,
      });
    } catch (error) {
      if (error instanceof QuoteConversationValidationError) {
        badRequest(error.message, "INVALID_AI_CONVERSATION");
      }
      throw error;
    }
    const { requirements, messages } = conversation;
    requirementsLength = requirements.length;
    messageCount = messages.length;
    const requestedKnowledgeIds = knowledgeItemIds(body.knowledgeItemIds);
    const knowledge = readKnowledge(requestedKnowledgeIds);
    knowledgeCount = knowledge.length;
    const uploads = readUploads(sourceUploadIds(body.sourceUploadIds), actor);
    uploadCount = uploads.length;
    const references = [...knowledge, ...uploads];
    const sources: QuoteDraftSource[] = [
      ...messages
        .flatMap((message) =>
          message.role === "user" && message.sourceId
            ? [
                {
                  id: message.sourceId,
                  type: "customer_message" as const,
                  title: `客户消息 ${message.sourceId.split(":").at(-1)}`,
                  status: "user_provided" as const,
                  requiresHumanConfirmation: true as const,
                },
              ]
            : [],
        ),
      ...references.map((reference) => ({
        id: reference.sourceId,
        type: reference.sourceType,
        title: reference.title,
        status:
          reference.sourceType === "knowledge"
            ? ("published_reference" as const)
            : ("uploaded_reference" as const),
        requiresHumanConfirmation: true as const,
      })),
    ];

    const generated = await requestQuoteDraftFromAi({
      requirements,
      messages,
      knowledge: references,
    });
    const assembled = buildQuoteDraft(
      requirements,
      knowledge.map((item) => item.id),
      generated.draft,
      {
        sourceUploadIds: uploads.map((item) => item.id),
        sources,
      },
    );
    const customerTargetAmountFen =
      assembled.draft.facts.customerTargetAmountFen;
    const pricing = calculateOccupationalHealthQuote({
      expertReviewMode: generated.draft.expertReviewMode,
      ...(customerTargetAmountFen === null
        ? {}
        : {
            targetTotalAmountFen: customerTargetAmountFen,
            pricingAdjustmentReason:
              "客户消息明确的项目目标金额（AI草稿，待人工确认）",
          }),
    });

    writeAudit({
      actorUserId: actor.id,
      action: "ai.quote_draft.generated",
      entityType: "ai_quote_draft",
      entityId: operationRequestId,
      after: {
        provider: generated.provider,
        model: generated.model,
        requirementsLength,
        messageCount,
        knowledgeItemCount: knowledgeCount,
        uploadCount,
        customerTargetAmountPresent:
          assembled.draft.facts.customerTargetAmountFen !== null,
        expertReviewMode: generated.draft.expertReviewMode,
        pricingRuleVersion: pricing.pricingRuleVersion,
      },
      requestId: operationRequestId,
    });

    return apiSuccess({
      draft: assembled.draft,
      pricing: {
        pricingRuleVersion: pricing.pricingRuleVersion,
        currency: pricing.currency,
        taxRateBps: pricing.taxRateBps,
        taxInclusive: pricing.taxInclusive,
        estimatedWorkdays: pricing.estimatedWorkdays,
        totalAmountFen: pricing.totalAmountFen,
        ruleBaseTotalAmountFen: pricing.ruleBaseTotalAmountFen,
        targetTotalAmountFen: pricing.targetTotalAmountFen,
        pricingAdjustment: pricing.pricingAdjustment,
        lineItems: pricing.lineItems,
        paymentMilestones: pricing.paymentMilestones,
        requiredConfirmations: pricing.requiredConfirmations,
      },
      warnings: assembled.warnings,
    });
  } catch (error) {
    if (actor && error instanceof AiServiceError) {
      writeAudit({
        actorUserId: actor.id,
        action: "ai.quote_draft.failed",
        entityType: "ai_quote_draft",
        entityId: operationRequestId,
        after: {
          errorCode: error.code,
          providerStatus: error.providerStatus ?? null,
          providerRequestId: error.providerRequestId ?? null,
          requirementsLength,
          messageCount,
          knowledgeItemCount: knowledgeCount,
          uploadCount,
        },
        requestId: operationRequestId,
      });
      return apiError(new HttpError(error.status, error.code, error.message));
    }
    return apiError(error);
  }
}
