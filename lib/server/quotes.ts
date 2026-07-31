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

export const OCCUPATIONAL_HEALTH_SCOPE_ITEMS = [
  "评价地址与范围",
  "生产线、区域、岗位与班次",
  "危害因素、点位、样品量与检测矩阵",
  "专家评审触发方式",
  "正式成果份数",
  "付款节点与发票信息",
] as const;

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

export function occupationalHealthScopeJson(
  value: unknown,
  actorUserId: string,
  now = Date.now(),
): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    badRequest("scope必须是对象");
  }
  const confirmed = (value as Record<string, unknown>).confirmed === true;
  return JSON.stringify({
    confirmed,
    confirmedAt: confirmed ? new Date(now).toISOString() : null,
    confirmedBy: confirmed ? actorUserId : null,
    confirmedItems: confirmed ? [...OCCUPATIONAL_HEALTH_SCOPE_ITEMS] : [],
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
    confirmedItems.length === OCCUPATIONAL_HEALTH_SCOPE_ITEMS.length &&
    OCCUPATIONAL_HEALTH_SCOPE_ITEMS.every(
      (item, index) => confirmedItems[index] === item,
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
): string {
  return JSON.stringify({
    currency: "CNY",
    totalAmountFen: totalFen,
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
