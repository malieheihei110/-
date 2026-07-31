import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
} from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { badRequest } from "@/lib/server/errors";
import { requireRole } from "@/lib/server/rbac";
import {
  calculateOccupationalHealthQuote,
  type ExpertReviewMode,
  type ManualAdjustment,
} from "@/lib/quote/occupational-health";

export const runtime = "nodejs";

const EXPERT_REVIEW_MODES = new Set<ExpertReviewMode>([
  "required",
  "conditional",
  "not_required",
]);

function parseManualAdjustments(value: unknown): ManualAdjustment[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) {
    badRequest("manualAdjustments必须是最多20项的数组");
  }

  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      badRequest(`manualAdjustments[${index}]必须是对象`);
    }
    const item = raw as Record<string, unknown>;
    if (
      typeof item.code !== "string" ||
      typeof item.name !== "string" ||
      typeof item.reason !== "string" ||
      typeof item.amountFen !== "number"
    ) {
      badRequest(`manualAdjustments[${index}]字段不完整`);
    }
    return {
      code: item.code.slice(0, 80),
      name: item.name.slice(0, 160),
      reason: item.reason.slice(0, 500),
      amountFen: item.amountFen,
    };
  });
}

function serializeQuote(expertReviewMode: ExpertReviewMode, adjustments: ManualAdjustment[]) {
  const result = calculateOccupationalHealthQuote({
    expertReviewMode,
    manualAdjustments: adjustments,
  });
  return {
    ...result,
    quoteLineItems: result.lineItems.map((item) => ({
      itemCode: item.code,
      itemName: item.name,
      note: item.settlementNote,
      quantityMilli: 1000,
      unitAmountFen: item.amountFen,
    })),
  };
}

export async function GET() {
  try {
    const actor = await requireUser();
    requireRole(actor, "sales", "technical_reviewer", "admin");
    return apiSuccess(serializeQuote("conditional", []));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    requireRole(actor, "sales", "technical_reviewer", "admin");
    const body = await readJsonObject(request, 32_000);
    const mode = body.expertReviewMode ?? "conditional";
    if (
      typeof mode !== "string" ||
      !EXPERT_REVIEW_MODES.has(mode as ExpertReviewMode)
    ) {
      badRequest("expertReviewMode无效");
    }

    return apiSuccess(
      serializeQuote(
        mode as ExpertReviewMode,
        parseManualAdjustments(body.manualAdjustments),
      ),
    );
  } catch (error) {
    return apiError(error);
  }
}
