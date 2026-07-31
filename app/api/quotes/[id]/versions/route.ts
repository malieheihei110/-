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
import { badRequest, conflict } from "@/lib/server/errors";
import {
  calculateOccupationalHealthQuote,
  type ExpertReviewMode,
} from "@/lib/quote/occupational-health";
import {
  assertCompleteOccupationalHealthPlan,
  assertCanEditQuote,
  occupationalHealthScopeJson,
  parseLineItems,
  parseStoredJson,
  pricingSnapshotJson,
  readActiveQuoteTemplate,
  readQuote,
  totalAmountFen,
} from "@/lib/server/quotes";
import {
  jsonValue,
  optionalString,
  requiredInteger,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const VERSIONABLE_STATUSES = [
  "draft",
  "needs_info",
  "scope_confirmed",
  "rejected",
] as const;

const EXPERT_REVIEW_MODES = new Set<ExpertReviewMode>([
  "required",
  "conditional",
  "not_required",
]);

type StoredVersion = {
  factsJson: string;
};

function asObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    badRequest(`${field}必须是对象`);
  }
  return value as Record<string, unknown>;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const quote = readQuote(id);
    assertCanEditQuote(actor, quote);
    if (
      !VERSIONABLE_STATUSES.includes(
        quote.status as (typeof VERSIONABLE_STATUSES)[number],
      )
    ) {
      conflict("审核中或已生效的报价不能新增版本", "QUOTE_NOT_VERSIONABLE");
    }
    if (quote.service_type !== "职业卫生现状评价") {
      badRequest("当前版本只支持职业卫生现状评价报价修订");
    }
    if (
      Object.hasOwn(body, "lineItems") ||
      Object.hasOwn(body, "pricingRuleVersion") ||
      Object.hasOwn(body, "documentTemplateVersion")
    ) {
      badRequest("金额、计价规则和模板版本只能由服务端确定");
    }

    const expectedRevision = requiredInteger(
      body.expectedRevision,
      "expectedRevision",
      { min: 1 },
    );
    const database = getSqlite();
    const currentVersion = database
      .prepare(
        `SELECT facts_json AS factsJson
         FROM quote_versions
         WHERE quote_id = ? AND version_no = ?`,
      )
      .get(id, quote.current_version) as StoredVersion | undefined;
    if (!currentVersion) {
      conflict("报价当前版本不存在", "VERSION_MISSING");
    }

    const previousFacts = asObject(
      parseStoredJson(currentVersion.factsJson),
      "storedFacts",
    );
    const factsPatch =
      body.facts === undefined ? {} : asObject(body.facts, "facts");
    const facts = { ...previousFacts, ...factsPatch };
    const rawExpertReviewMode =
      facts.expertReviewMode ?? previousFacts.expertReviewMode ?? "conditional";
    if (
      typeof rawExpertReviewMode !== "string" ||
      !EXPERT_REVIEW_MODES.has(rawExpertReviewMode as ExpertReviewMode)
    ) {
      badRequest("expertReviewMode无效");
    }
    const expertReviewMode = rawExpertReviewMode as ExpertReviewMode;
    const hasTargetTotalOverride =
      body.facts !== undefined &&
      Object.hasOwn(factsPatch, "targetTotalAmountFen");
    const rawTargetTotalAmountFen = hasTargetTotalOverride
      ? facts.targetTotalAmountFen
      : previousFacts.targetTotalAmountFen;
    const targetTotalAmountFen =
      rawTargetTotalAmountFen === undefined ||
      rawTargetTotalAmountFen === null
        ? undefined
        : requiredInteger(
            rawTargetTotalAmountFen,
            "facts.targetTotalAmountFen",
            { min: 1, max: 10_000_000_000 },
          );
    const hasPricingReasonOverride =
      body.facts !== undefined &&
      Object.hasOwn(factsPatch, "pricingAdjustmentReason");
    const targetWasCleared =
      hasTargetTotalOverride && targetTotalAmountFen === undefined;
    const rawPricingAdjustmentReason = hasPricingReasonOverride
      ? facts.pricingAdjustmentReason
      : targetWasCleared
        ? undefined
        : previousFacts.pricingAdjustmentReason;
    if (
      targetTotalAmountFen !== undefined &&
      hasTargetTotalOverride &&
      rawTargetTotalAmountFen !== previousFacts.targetTotalAmountFen &&
      !hasPricingReasonOverride
    ) {
      badRequest("调整目标总价时必须提供新的调整理由");
    }
    if (
      targetTotalAmountFen === undefined &&
      rawPricingAdjustmentReason !== undefined &&
      rawPricingAdjustmentReason !== null &&
      rawPricingAdjustmentReason !== ""
    ) {
      badRequest("pricingAdjustmentReason必须与目标总价同时提供");
    }
    const pricingAdjustmentReason =
      targetTotalAmountFen === undefined
        ? undefined
        : requiredString(
            rawPricingAdjustmentReason,
            "facts.pricingAdjustmentReason",
            { max: 500 },
          );
    const sourceUploadIdsValue =
      facts.sourceUploadIds ?? previousFacts.sourceUploadIds ?? [];
    if (
      !Array.isArray(sourceUploadIdsValue) ||
      sourceUploadIdsValue.length > 10 ||
      sourceUploadIdsValue.some(
        (item) => typeof item !== "string" || item.length > 64,
      )
    ) {
      badRequest("sourceUploadIds必须是不超过10项的文件ID数组");
    }
    const sourceUploadIds = [...new Set(sourceUploadIdsValue as string[])];
    for (const uploadId of sourceUploadIds) {
      const upload = database
        .prepare(
          `SELECT created_by AS createdBy
           FROM uploads WHERE id = ? AND status = 'ready'`,
        )
        .get(uploadId) as { createdBy: string } | undefined;
      if (!upload || (actor.role !== "admin" && upload.createdBy !== actor.id)) {
        badRequest("关联文件不存在、尚未就绪或不属于当前用户");
      }
    }

    assertCompleteOccupationalHealthPlan(facts);
    const calculated = calculateOccupationalHealthQuote({
      expertReviewMode,
      targetTotalAmountFen,
      pricingAdjustmentReason,
    });
    const lineItems = parseLineItems(
      calculated.lineItems.map((item) => ({
        itemCode: item.code,
        itemName: item.name,
        note: item.settlementNote,
        quantityMilli: 1000,
        unitAmountFen: item.amountFen,
      })),
    );
    const totalFen = totalAmountFen(lineItems);
    const now = Date.now();
    const factsJson = jsonValue(
      {
        ...facts,
        expertReviewMode,
        sourceUploadIds,
        targetTotalAmountFen: calculated.targetTotalAmountFen,
        pricingAdjustmentReason:
          calculated.pricingAdjustment?.reason ?? null,
      },
      "facts",
    );
    const scopeInput =
      body.scope ??
      {
        confirmed: false,
        confirmedItems: facts.scopeItems,
      };
    const scopeJson = occupationalHealthScopeJson(
      scopeInput,
      actor.id,
      now,
      facts.scopeItems,
    );
    const snapshotJson = pricingSnapshotJson(lineItems, totalFen, {
      ruleBaseTotalAmountFen: calculated.ruleBaseTotalAmountFen,
      targetTotalAmountFen: calculated.targetTotalAmountFen,
      pricingAdjustmentAmountFen:
        calculated.pricingAdjustment?.amountFen ?? null,
      pricingAdjustmentReason: calculated.pricingAdjustment?.reason ?? null,
    });
    const template = readActiveQuoteTemplate();
    const changeReason =
      optionalString(body.changeReason, "changeReason", 500) ?? "报价修订";
    const nextVersion = quote.current_version + 1;
    const versionId = crypto.randomUUID();
    const operationRequestId = requestId(request);

    database.transaction(() => {
      const updated = database
        .prepare(
          `UPDATE quotes
           SET current_version = ?, status = 'draft',
               revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .run(nextVersion, now, id, expectedRevision);
      if (updated.changes !== 1) {
        conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
      }

      database
        .prepare(
          `INSERT INTO quote_versions (
            id, quote_id, version_no, facts_json, scope_json,
            pricing_snapshot_json, total_amount_fen, currency,
            pricing_rule_version, document_template_version,
            document_template_id, document_template_name,
            document_template_upload_id, document_template_content_text,
            change_reason, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CNY', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          versionId,
          id,
          nextVersion,
          factsJson,
          scopeJson,
          snapshotJson,
          totalFen,
          calculated.pricingRuleVersion,
          template.identifier,
          template.id,
          template.name,
          template.fileUploadId,
          template.contentText,
          changeReason,
          actor.id,
          now,
        );
      const insertLine = database.prepare(
        `INSERT INTO quote_line_items (
          id, quote_version_id, item_code, item_name, note,
          quantity_milli, unit_amount_fen, amount_fen,
          calculation_trace_json, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of lineItems) {
        insertLine.run(
          item.id,
          versionId,
          item.itemCode,
          item.itemName,
          item.note,
          item.quantityMilli,
          item.unitAmountFen,
          item.amountFen,
          item.calculationTraceJson,
          item.sortOrder,
        );
      }
      writeAudit(
        {
          quoteId: id,
          actorUserId: actor.id,
          action: "quote.version.create",
          entityType: "quote_version",
          entityId: versionId,
          before: {
            version: quote.current_version,
            revision: quote.revision,
            status: quote.status,
            targetTotalAmountFen: previousFacts.targetTotalAmountFen ?? null,
            pricingAdjustmentReason:
              previousFacts.pricingAdjustmentReason ?? null,
          },
          after: {
            version: nextVersion,
            revision: expectedRevision + 1,
            status: "draft",
            totalAmountFen: totalFen,
            ruleBaseTotalAmountFen: calculated.ruleBaseTotalAmountFen,
            targetTotalAmountFen: calculated.targetTotalAmountFen,
            pricingAdjustmentAmountFen:
              calculated.pricingAdjustment?.amountFen ?? null,
            pricingAdjustmentReason:
              calculated.pricingAdjustment?.reason ?? null,
            pricingRuleVersion: calculated.pricingRuleVersion,
            documentTemplateVersion: template.identifier,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      {
        quoteId: id,
        versionId,
        versionNo: nextVersion,
        revision: expectedRevision + 1,
        status: "draft",
        totalAmountFen: totalFen,
        ruleBaseTotalAmountFen: calculated.ruleBaseTotalAmountFen,
        targetTotalAmountFen: calculated.targetTotalAmountFen,
        currency: "CNY",
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
