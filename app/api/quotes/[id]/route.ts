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
  assertCanEditQuote,
  assertCanReadQuote,
  isConfirmedOccupationalHealthScope,
  parseStoredJson,
  readQuote,
} from "@/lib/server/quotes";
import {
  enumValue,
  optionalString,
  requiredInteger,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const EDITABLE_STATUSES = ["draft", "needs_info", "scope_confirmed"] as const;

function readQuoteDetail(id: string) {
  const database = getSqlite();
  const quote = readQuote(id);
  const version = database
    .prepare(
      `SELECT
        id,
        version_no AS versionNo,
        facts_json AS factsJson,
        scope_json AS scopeJson,
        pricing_snapshot_json AS pricingSnapshotJson,
        total_amount_fen AS totalAmountFen,
        currency,
        pricing_rule_version AS pricingRuleVersion,
        document_template_version AS documentTemplateVersion,
        change_reason AS changeReason,
        created_by AS createdBy,
        created_at AS createdAt
      FROM quote_versions
      WHERE quote_id = ? AND version_no = ?`,
    )
    .get(id, quote.current_version) as
    | {
        id: string;
        versionNo: number;
        factsJson: string;
        scopeJson: string;
        pricingSnapshotJson: string;
        totalAmountFen: number;
        currency: string;
        pricingRuleVersion: string;
        documentTemplateVersion: string;
        changeReason: string | null;
        createdBy: string;
        createdAt: number;
      }
    | undefined;
  const lineItems = version
    ? database
        .prepare(
          `SELECT
            id,
            item_code AS itemCode,
            item_name AS itemName,
            note,
            quantity_milli AS quantityMilli,
            unit_amount_fen AS unitAmountFen,
            amount_fen AS amountFen,
            calculation_trace_json AS calculationTraceJson,
            sort_order AS sortOrder
          FROM quote_line_items
          WHERE quote_version_id = ?
          ORDER BY sort_order`,
        )
        .all(version.id)
    : [];
  const approvals = version
    ? database
        .prepare(
          `SELECT
            id,
            stage,
            status,
            requested_by AS requestedBy,
            decided_by AS decidedBy,
            decision_note AS decisionNote,
            created_at AS createdAt,
            decided_at AS decidedAt
          FROM approval_requests
          WHERE quote_version_id = ?
          ORDER BY created_at`,
        )
        .all(version.id)
    : [];

  return {
    id: quote.id,
    quoteNo: quote.quote_no,
    customerName: quote.customer_name,
    serviceType: quote.service_type,
    projectAddress: quote.project_address,
    status: quote.status,
    currentVersion: quote.current_version,
    ownerUserId: quote.owner_user_id,
    revision: quote.revision,
    createdAt: quote.created_at,
    updatedAt: quote.updated_at,
    version: version
      ? {
          ...version,
          facts: parseStoredJson(version.factsJson),
          scope: parseStoredJson(version.scopeJson),
          pricingSnapshot: parseStoredJson(version.pricingSnapshotJson),
          factsJson: undefined,
          scopeJson: undefined,
          pricingSnapshotJson: undefined,
          lineItems,
        }
      : null,
    approvals,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const quote = readQuote(id);
    assertCanReadQuote(actor, quote);
    return apiSuccess(readQuoteDetail(id));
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
    const { id } = await context.params;
    const body = await readJsonObject(request, 64_000);
    const before = readQuote(id);
    assertCanEditQuote(actor, before);
    if (!EDITABLE_STATUSES.includes(before.status as (typeof EDITABLE_STATUSES)[number])) {
      conflict("当前状态下不能修改报价基本信息", "QUOTE_NOT_EDITABLE");
    }

    const expectedRevision = requiredInteger(
      body.expectedRevision,
      "expectedRevision",
      { min: 1 },
    );
    const customerName =
      body.customerName === undefined
        ? before.customer_name
        : requiredString(body.customerName, "customerName", { max: 200 });
    const serviceType =
      body.serviceType === undefined
        ? before.service_type
        : requiredString(body.serviceType, "serviceType", { max: 160 });
    const projectAddress =
      body.projectAddress === undefined
        ? before.project_address
        : optionalString(body.projectAddress, "projectAddress", 500);
    const status =
      body.status === undefined
        ? before.status
        : enumValue(body.status, "status", EDITABLE_STATUSES);

    if (status === "scope_confirmed" && before.status !== "scope_confirmed") {
      const currentScopeRow = getSqlite()
        .prepare(
          `SELECT scope_json AS scopeJson
           FROM quote_versions
           WHERE quote_id = ? AND version_no = ?`,
        )
        .get(id, before.current_version) as { scopeJson: string } | undefined;
      const parsedScope = currentScopeRow
        ? parseStoredJson(currentScopeRow.scopeJson)
        : null;
      if (!isConfirmedOccupationalHealthScope(parsedScope)) {
        conflict("请先确认评价范围、检测矩阵和交付口径", "SCOPE_NOT_CONFIRMED");
      }
    }

    if (
      customerName === before.customer_name &&
      serviceType === before.service_type &&
      projectAddress === before.project_address &&
      status === before.status
    ) {
      badRequest("没有需要更新的字段");
    }

    const now = Date.now();
    const operationRequestId = requestId(request);
    const database = getSqlite();
    database.transaction(() => {
      const result = database
        .prepare(
          `UPDATE quotes
           SET customer_name = ?, service_type = ?, project_address = ?,
               status = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .run(
          customerName,
          serviceType,
          projectAddress,
          status,
          now,
          id,
          expectedRevision,
        );
      if (result.changes !== 1) {
        conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
      }
      writeAudit(
        {
          quoteId: id,
          actorUserId: actor.id,
          action: "quote.update",
          entityType: "quote",
          entityId: id,
          before: {
            customerName: before.customer_name,
            serviceType: before.service_type,
            projectAddress: before.project_address,
            status: before.status,
            revision: before.revision,
          },
          after: {
            customerName,
            serviceType,
            projectAddress,
            status,
            revision: expectedRevision + 1,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(readQuoteDetail(id));
  } catch (error) {
    return apiError(error);
  }
}
