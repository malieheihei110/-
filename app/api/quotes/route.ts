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
import {
  calculateOccupationalHealthQuote,
  type ExpertReviewMode,
} from "@/lib/quote/occupational-health";
import { badRequest } from "@/lib/server/errors";

import {
  assertCompleteOccupationalHealthPlan,
  generateQuoteNumber,
  occupationalHealthScopeJson,
  parseLineItems,
  pricingSnapshotJson,
  QUOTE_STATUSES,
  readActiveQuoteTemplate,
  totalAmountFen,
} from "@/lib/server/quotes";
import { requireRole } from "@/lib/server/rbac";
import {
  enumValue,
  jsonValue,
  optionalString,
  pagination,
  requiredInteger,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const EXPERT_REVIEW_MODES = new Set<ExpertReviewMode>([
  "required",
  "conditional",
  "not_required",
]);

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const status = url.searchParams.get("status")
      ? enumValue(url.searchParams.get("status"), "status", QUOTE_STATUSES)
      : null;
    const search = url.searchParams.get("q")?.trim().slice(0, 100) || null;

    const conditions: string[] = [];
    const parameters: unknown[] = [];
    if (actor.role === "sales") {
      conditions.push("q.owner_user_id = ?");
      parameters.push(actor.id);
    }
    if (status) {
      conditions.push("q.status = ?");
      parameters.push(status);
    }
    if (search) {
      conditions.push(
        "(q.quote_no LIKE ? OR q.customer_name LIKE ? OR q.service_type LIKE ?)",
      );
      parameters.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          q.id,
          q.quote_no AS quoteNo,
          q.customer_name AS customerName,
          q.service_type AS serviceType,
          q.project_address AS projectAddress,
          q.status,
          q.current_version AS currentVersion,
          q.owner_user_id AS ownerUserId,
          q.revision,
          q.created_at AS createdAt,
          q.updated_at AS updatedAt,
          v.total_amount_fen AS totalAmountFen,
          v.currency
        FROM quotes q
        JOIN quote_versions v
          ON v.quote_id = q.id AND v.version_no = q.current_version
        ${where}
        ORDER BY q.updated_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = database
      .prepare(`SELECT COUNT(*) AS count FROM quotes q ${where}`)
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
    requireRole(actor, "sales");
    const body = await readJsonObject(request);
    const customerName = requiredString(body.customerName, "customerName", {
      max: 200,
    });
    const serviceType = requiredString(body.serviceType, "serviceType", {
      max: 160,
    });
    const projectAddress = requiredString(
      body.projectAddress,
      "projectAddress",
      { max: 500 },
    );
    if (serviceType !== "职业卫生现状评价") {
      badRequest("当前版本只允许创建职业卫生现状评价报价");
    }
    const rawFacts = body.facts;
    if (
      !rawFacts ||
      typeof rawFacts !== "object" ||
      Array.isArray(rawFacts)
    ) {
      badRequest("facts必须是对象");
    }
    const facts = rawFacts as Record<string, unknown>;
    const rawExpertReviewMode = facts.expertReviewMode ?? "conditional";
    if (
      typeof rawExpertReviewMode !== "string" ||
      !EXPERT_REVIEW_MODES.has(rawExpertReviewMode as ExpertReviewMode)
    ) {
      badRequest("expertReviewMode无效");
    }
    const expertReviewMode = rawExpertReviewMode as ExpertReviewMode;
    const rawTargetTotalAmountFen = facts.targetTotalAmountFen;
    const targetTotalAmountFen =
      rawTargetTotalAmountFen === undefined ||
      rawTargetTotalAmountFen === null
        ? undefined
        : requiredInteger(
            rawTargetTotalAmountFen,
            "facts.targetTotalAmountFen",
            { min: 1, max: 10_000_000_000 },
          );
    const rawPricingAdjustmentReason = facts.pricingAdjustmentReason;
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
    const sourceUploadIdsValue = facts.sourceUploadIds ?? [];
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
    const database = getSqlite();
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
    const calculatedQuote = calculateOccupationalHealthQuote({
      expertReviewMode,
      targetTotalAmountFen,
      pricingAdjustmentReason,
    });
    assertCompleteOccupationalHealthPlan(facts);
    const now = Date.now();
    const factsJson = jsonValue(
      {
        ...facts,
        expertReviewMode,
        sourceUploadIds,
        targetTotalAmountFen: calculatedQuote.targetTotalAmountFen,
        pricingAdjustmentReason:
          calculatedQuote.pricingAdjustment?.reason ?? null,
      },
      "facts",
    );
    const scopeJson = occupationalHealthScopeJson(
      body.scope,
      actor.id,
      now,
      facts.scopeItems,
    );
    const pricingRuleVersion = calculatedQuote.pricingRuleVersion;
    const template = readActiveQuoteTemplate();
    const documentTemplateVersion = template.identifier;
    const changeReason =
      optionalString(body.changeReason, "changeReason", 500) ?? "初始报价";
    const lineItems = parseLineItems(
      calculatedQuote.lineItems.map((item) => ({
        itemCode: item.code,
        itemName: item.name,
        note: item.settlementNote,
        quantityMilli: 1000,
        unitAmountFen: item.amountFen,
      })),
    );
    const totalFen = totalAmountFen(lineItems);
    const snapshotJson = pricingSnapshotJson(lineItems, totalFen, {
      ruleBaseTotalAmountFen: calculatedQuote.ruleBaseTotalAmountFen,
      targetTotalAmountFen: calculatedQuote.targetTotalAmountFen,
      pricingAdjustmentAmountFen:
        calculatedQuote.pricingAdjustment?.amountFen ?? null,
      pricingAdjustmentReason:
        calculatedQuote.pricingAdjustment?.reason ?? null,
    });

    const quoteId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const quoteNo = generateQuoteNumber();
    const operationRequestId = requestId(request);

    database.transaction(() => {
      database
        .prepare(
          `INSERT INTO quotes (
            id, quote_no, customer_name, service_type, project_address,
            status, current_version, owner_user_id, revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'draft', 1, ?, 1, ?, ?)`,
        )
        .run(
          quoteId,
          quoteNo,
          customerName,
          serviceType,
          projectAddress,
          actor.id,
          now,
          now,
        );
      database
        .prepare(
          `INSERT INTO quote_versions (
            id, quote_id, version_no, facts_json, scope_json,
            pricing_snapshot_json, total_amount_fen, currency,
            pricing_rule_version, document_template_version,
            document_template_id, document_template_name,
            document_template_upload_id, document_template_content_text,
            change_reason, created_by, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, 'CNY', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          versionId,
          quoteId,
          factsJson,
          scopeJson,
          snapshotJson,
          totalFen,
          pricingRuleVersion,
          documentTemplateVersion,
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
          quoteId,
          actorUserId: actor.id,
          action: "quote.create",
          entityType: "quote",
          entityId: quoteId,
          after: {
            quoteNo,
            customerName,
            serviceType,
            status: "draft",
            version: 1,
            totalAmountFen: totalFen,
            ruleBaseTotalAmountFen: calculatedQuote.ruleBaseTotalAmountFen,
            targetTotalAmountFen: calculatedQuote.targetTotalAmountFen,
            pricingAdjustmentAmountFen:
              calculatedQuote.pricingAdjustment?.amountFen ?? null,
            pricingAdjustmentReason:
              calculatedQuote.pricingAdjustment?.reason ?? null,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      {
        id: quoteId,
        quoteNo,
        status: "draft",
        currentVersion: 1,
        revision: 1,
        totalAmountFen: totalFen,
        ruleBaseTotalAmountFen: calculatedQuote.ruleBaseTotalAmountFen,
        targetTotalAmountFen: calculatedQuote.targetTotalAmountFen,
        currency: "CNY",
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
