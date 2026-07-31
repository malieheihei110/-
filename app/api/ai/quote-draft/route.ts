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
import { requiredString } from "@/lib/server/validation";
import { buildQuoteDraft } from "@/lib/ai/quote-draft";
import { calculateOccupationalHealthQuote } from "@/lib/quote/occupational-health";

export const runtime = "nodejs";

const AUTO_KNOWLEDGE_LIMIT = 6;
const EXPLICIT_KNOWLEDGE_LIMIT = 10;
const MAX_KNOWLEDGE_ITEM_CHARS = 6_000;
const MAX_KNOWLEDGE_CONTEXT_CHARS = 24_000;

type KnowledgeRow = {
  id: string;
  title: string;
  category: string;
  content: string;
};

function knowledgeItemIds(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > EXPLICIT_KNOWLEDGE_LIMIT) {
    badRequest(
      `knowledgeItemIds必须是不超过${EXPLICIT_KNOWLEDGE_LIMIT}项的知识ID数组`,
    );
  }
  const normalized = value.map((item) => {
    if (typeof item !== "string") {
      badRequest("knowledgeItemIds中的每一项必须是字符串");
    }
    const id = item.trim();
    if (!id || id.length > 64) {
      badRequest("knowledgeItemIds包含无效ID");
    }
    return id;
  });
  return normalized.length ? [...new Set(normalized)] : null;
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
      id: row.id,
      title: row.title.slice(0, 200),
      category: row.category.slice(0, 80),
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

  try {
    assertSameOrigin(request);
    actor = await requireUser();
    requireRole(actor, "sales", "admin");
    const body = await readJsonObject(request);
    const requirements = requiredString(body.requirements, "requirements", {
      min: 20,
      max: 10_000,
    });
    requirementsLength = requirements.length;
    const requestedKnowledgeIds = knowledgeItemIds(body.knowledgeItemIds);
    const knowledge = readKnowledge(requestedKnowledgeIds);
    knowledgeCount = knowledge.length;

    const generated = await requestQuoteDraftFromAi({
      requirements,
      knowledge,
    });
    const assembled = buildQuoteDraft(
      requirements,
      knowledge.map((item) => item.id),
      generated.draft,
    );
    const pricing = calculateOccupationalHealthQuote({
      expertReviewMode: generated.draft.expertReviewMode,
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
        knowledgeItemCount: knowledgeCount,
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
          knowledgeItemCount: knowledgeCount,
        },
        requestId: operationRequestId,
      });
      return apiError(new HttpError(error.status, error.code, error.message));
    }
    return apiError(error);
  }
}
