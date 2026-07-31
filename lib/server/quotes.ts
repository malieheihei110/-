import "server-only";

import { getSqlite } from "./database";
import { badRequest, forbidden, notFound } from "./errors";
import type { AuthenticatedUser } from "./rbac";
import { canEditQuote, canReadQuote } from "./rbac";
import {
  optionalString,
  requiredInteger,
  requiredString,
} from "./validation";

export const QUOTE_STATUSES = [
  "draft",
  "needs_info",
  "scope_confirmed",
  "technical_review",
  "commercial_approval",
  "approved",
  "issued",
  "rejected",
  "archived",
] as const;

export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export type QuoteRow = {
  id: string;
  quote_no: string;
  customer_name: string;
  service_type: string;
  project_address: string | null;
  status: QuoteStatus;
  current_version: number;
  owner_user_id: string;
  revision: number;
  created_at: number;
  updated_at: number;
};

export type CalculatedLineItem = {
  id: string;
  itemCode: string;
  itemName: string;
  note: string | null;
  quantityMilli: number;
  unitAmountFen: number;
  amountFen: number;
  calculationTraceJson: string;
  sortOrder: number;
};

export type PricingAuditSnapshot = {
  ruleBaseTotalAmountFen: number;
  targetTotalAmountFen: number | null;
  pricingAdjustmentAmountFen: number | null;
  pricingAdjustmentReason: string | null;
};

export type QuoteTemplateSnapshot = {
  id: string | null;
  name: string;
  version: number;
  identifier: string;
  contentText: string | null;
  fileUploadId: string | null;
};

export function readQuote(id: string): QuoteRow {
  const quote = getSqlite()
    .prepare("SELECT * FROM quotes WHERE id = ?")
    .get(id) as QuoteRow | undefined;
  if (!quote) notFound("报价不存在");
  return quote;
}

export function readActiveQuoteTemplate(): QuoteTemplateSnapshot {
  const template = getSqlite()
    .prepare(
      `SELECT id, name, version, content_text AS contentText,
              file_upload_id AS fileUploadId
       FROM document_templates
       WHERE template_type = 'quote' AND is_active = 1
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
    .get() as
    | {
        id: string;
        name: string;
        version: number;
        contentText: string | null;
        fileUploadId: string | null;
      }
    | undefined;

  if (!template) {
    return {
      id: null,
      name: "职业卫生现状评价报价方案（系统内置）",
      version: 1,
      identifier: "OH-PROPOSAL-1.0",
      contentText: null,
      fileUploadId: null,
    };
  }

  return {
    ...template,
    identifier: `TEMPLATE:${template.id}:v${template.version}`,
  };
}

function completePlanString(
  value: unknown,
  field: string,
  max: number,
): string {
  const result = requiredString(value, field, { max });
  if (
    /(?:待(?:甲方|乙方|双方)?确认|待补充|待填写|待完善|\bTBD\b|X{3,}|_{3,})$/i.test(
      result,
    )
  ) {
    badRequest(`${field}仍含未解决的占位内容`);
  }
  return result;
}

function completeStringArray(
  value: unknown,
  field: string,
  options: { maxItems: number; maxLength: number; required: boolean },
): string[] {
  if (
    !Array.isArray(value) ||
    (options.required && value.length < 1) ||
    value.length > options.maxItems
  ) {
    const minimum = options.required ? "1" : "0";
    badRequest(`${field}必须包含${minimum}到${options.maxItems}项`);
  }
  return value.map((item, index) =>
    completePlanString(item, `${field}[${index}]`, options.maxLength),
  );
}

function completeStructuredItems(
  value: unknown,
  field: string,
  fields: readonly string[],
): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    badRequest(`${field}必须包含1到20项`);
  }
  value.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      badRequest(`${field}[${index}]必须是对象`);
    }
    const item = raw as Record<string, unknown>;
    fields.forEach((itemField) => {
      completePlanString(
        item[itemField],
        `${field}[${index}].${itemField}`,
        500,
      );
    });
  });
}

export function assertCompleteOccupationalHealthPlan(
  facts: Record<string, unknown>,
): void {
  completePlanString(facts.requirements, "facts.requirements", 5_000);
  const missingQuestions = completeStringArray(
    facts.missingQuestions,
    "facts.missingQuestions",
    { maxItems: 20, maxLength: 500, required: false },
  );
  if (missingQuestions.length > 0) {
    badRequest("仍有未回答的报价问题，请先完成AI沟通");
  }
  completeStringArray(facts.scopeItems, "facts.scopeItems", {
    maxItems: 20,
    maxLength: 300,
    required: true,
  });
  completeStructuredItems(facts.deliverables, "facts.deliverables", [
    "name",
    "description",
    "quantity",
    "acceptanceCriteria",
  ]);
  completeStructuredItems(facts.schedule, "facts.schedule", [
    "stage",
    "duration",
    "milestone",
    "responsible",
  ]);
  completeStringArray(facts.assumptions, "facts.assumptions", {
    maxItems: 20,
    maxLength: 500,
    required: true,
  });
  completeStringArray(facts.exclusions, "facts.exclusions", {
    maxItems: 20,
    maxLength: 500,
    required: true,
  });
}

export function occupationalHealthScopeJson(
  value: unknown,
  actorUserId: string,
  now = Date.now(),
  expectedItems?: unknown,
): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    badRequest("scope必须是对象");
  }
  const scope = value as Record<string, unknown>;
  const confirmed = scope.confirmed === true;
  const confirmedItems = completeStringArray(
    scope.confirmedItems,
    "scope.confirmedItems",
    {
      maxItems: 20,
      maxLength: 300,
      required: true,
    },
  );
  if (expectedItems !== undefined) {
    const planItems = completeStringArray(
      expectedItems,
      "facts.scopeItems",
      {
        maxItems: 20,
        maxLength: 300,
        required: true,
      },
    );
    if (
      confirmedItems.length !== planItems.length ||
      confirmedItems.some((item, index) => item !== planItems[index])
    ) {
      badRequest("确认的服务范围与AI方案不一致，请重新确认");
    }
  }
  return JSON.stringify({
    confirmed,
    confirmedAt: confirmed ? new Date(now).toISOString() : null,
    confirmedBy: confirmed ? actorUserId : null,
    confirmedItems,
  });
}

export function isConfirmedOccupationalHealthScope(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const scope = value as Record<string, unknown>;
  const confirmedItems = Array.isArray(scope.confirmedItems)
    ? scope.confirmedItems
    : [];
  return (
    scope.confirmed === true &&
    typeof scope.confirmedBy === "string" &&
    Boolean(scope.confirmedBy) &&
    typeof scope.confirmedAt === "string" &&
    confirmedItems.length >= 1 &&
    confirmedItems.length <= 20 &&
    confirmedItems.every(
      (item) =>
        typeof item === "string" &&
        item.trim().length >= 1 &&
        item.trim().length <= 300,
    )
  );
}

export function assertCanReadQuote(
  user: AuthenticatedUser,
  quote: QuoteRow,
): void {
  if (!canReadQuote(user, quote.owner_user_id)) forbidden();
}

export function assertCanEditQuote(
  user: AuthenticatedUser,
  quote: QuoteRow,
): void {
  if (!canEditQuote(user, quote.owner_user_id)) forbidden();
}

function calculateLineAmountFen(
  quantityMilli: number,
  unitAmountFen: number,
): number {
  const product = BigInt(quantityMilli) * BigInt(unitAmountFen);
  const rounded = (product + BigInt(500)) / BigInt(1000);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    badRequest("报价金额超出系统安全范围");
  }
  return Number(rounded);
}

export function parseLineItems(value: unknown): CalculatedLineItem[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    badRequest("lineItems必须包含1到100个费用项");
  }

  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      badRequest(`lineItems[${index}]必须是对象`);
    }
    const item = raw as Record<string, unknown>;
    const itemCode = requiredString(
      item.itemCode,
      `lineItems[${index}].itemCode`,
      { max: 80 },
    );
    const itemName = requiredString(
      item.itemName,
      `lineItems[${index}].itemName`,
      { max: 160 },
    );
    const note = optionalString(
      item.note,
      `lineItems[${index}].note`,
      500,
    );
    const quantityMilli = requiredInteger(
      item.quantityMilli ?? 1000,
      `lineItems[${index}].quantityMilli`,
      { min: 1, max: 100_000_000 },
    );
    const unitAmountFen = requiredInteger(
      item.unitAmountFen,
      `lineItems[${index}].unitAmountFen`,
      { min: 0, max: 10_000_000_000 },
    );
    const amountFen = calculateLineAmountFen(quantityMilli, unitAmountFen);

    return {
      id: crypto.randomUUID(),
      itemCode,
      itemName,
      note,
      quantityMilli,
      unitAmountFen,
      amountFen,
      calculationTraceJson: JSON.stringify({
        formula: "round_half_up(quantityMilli * unitAmountFen / 1000)",
        quantityMilli,
        unitAmountFen,
        amountFen,
      }),
      sortOrder: index,
    };
  });
}

export function totalAmountFen(items: CalculatedLineItem[]): number {
  const total = items.reduce(
    (sum, item) => sum + BigInt(item.amountFen),
    BigInt(0),
  );
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    badRequest("报价总额超出系统安全范围");
  }
  return Number(total);
}

export function pricingSnapshotJson(
  items: CalculatedLineItem[],
  totalFen: number,
  audit: PricingAuditSnapshot,
): string {
  return JSON.stringify({
    currency: "CNY",
    totalAmountFen: totalFen,
    ruleBaseTotalAmountFen: audit.ruleBaseTotalAmountFen,
    targetTotalAmountFen: audit.targetTotalAmountFen,
    pricingAdjustmentAmountFen: audit.pricingAdjustmentAmountFen,
    pricingAdjustmentReason: audit.pricingAdjustmentReason,
    items: items.map((item) => ({
      itemCode: item.itemCode,
      itemName: item.itemName,
      note: item.note,
      quantityMilli: item.quantityMilli,
      unitAmountFen: item.unitAmountFen,
      amountFen: item.amountFen,
    })),
  });
}

export function generateQuoteNumber(now = new Date()): string {
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  return `Q-${date}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export function parseStoredJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
