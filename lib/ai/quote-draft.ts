export const AI_QUOTE_DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    customerName: { type: "string" },
    projectAddress: {
      anyOf: [{ type: "string" }, { type: "null" }],
    },
    expertReviewMode: {
      type: "string",
      enum: ["required", "conditional", "not_required"],
    },
    workplaceSummary: {
      anyOf: [{ type: "string" }, { type: "null" }],
    },
    hazardFactors: {
      type: "array",
      items: { type: "string" },
    },
    employeeCount: {
      anyOf: [{ type: "integer" }, { type: "null" }],
    },
    warnings: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: [
    "customerName",
    "projectAddress",
    "expertReviewMode",
    "workplaceSummary",
    "hazardFactors",
    "employeeCount",
    "warnings",
  ],
} as const;

export type AiExpertReviewMode =
  | "required"
  | "conditional"
  | "not_required";

export type ModelQuoteDraft = {
  customerName: string;
  projectAddress: string | null;
  expertReviewMode: AiExpertReviewMode;
  workplaceSummary: string | null;
  hazardFactors: string[];
  employeeCount: number | null;
  warnings: string[];
};

export type QuoteDraft = {
  customerName: string;
  serviceType: "职业卫生现状评价";
  projectAddress: string | null;
  facts: {
    requirements: string;
    expertReviewMode: AiExpertReviewMode;
    workplaceSummary: string | null;
    hazardFactors: string[];
    employeeCount: number | null;
    sourceKnowledgeItemIds: string[];
  };
  scope: { confirmed: false };
  changeReason: "AI草拟，待人工确认";
};

export class QuoteDraftValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteDraftValidationError";
  }
}

const MODEL_KEYS = [
  "customerName",
  "projectAddress",
  "expertReviewMode",
  "workplaceSummary",
  "hazardFactors",
  "employeeCount",
  "warnings",
] as const;

function objectWithExactKeys(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new QuoteDraftValidationError("模型输出必须是JSON对象");
  }
  const object = value as Record<string, unknown>;
  const actualKeys = Object.keys(object).sort();
  const expectedKeys = [...MODEL_KEYS].sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new QuoteDraftValidationError("模型输出字段不符合报价草稿契约");
  }
  return object;
}

function normalizedString(
  value: unknown,
  field: string,
  maxLength: number,
  allowEmpty = false,
): string {
  if (typeof value !== "string") {
    throw new QuoteDraftValidationError(`${field}必须是字符串`);
  }
  const normalized = value.trim();
  if ((!allowEmpty && !normalized) || normalized.length > maxLength) {
    throw new QuoteDraftValidationError(`${field}长度无效`);
  }
  return normalized;
}

function nullableString(
  value: unknown,
  field: string,
  maxLength: number,
): string | null {
  if (value === null) return null;
  const normalized = normalizedString(value, field, maxLength, true);
  return normalized || null;
}

function stringArray(
  value: unknown,
  field: string,
  maxItems: number,
  itemMaxLength: number,
): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new QuoteDraftValidationError(`${field}必须是有效数组`);
  }
  const normalized = value.map((item, index) =>
    normalizedString(item, `${field}[${index}]`, itemMaxLength),
  );
  return [...new Set(normalized)];
}

export function parseModelQuoteDraft(value: unknown): ModelQuoteDraft {
  const object = objectWithExactKeys(value);
  const expertReviewMode = object.expertReviewMode;
  if (
    expertReviewMode !== "required" &&
    expertReviewMode !== "conditional" &&
    expertReviewMode !== "not_required"
  ) {
    throw new QuoteDraftValidationError("expertReviewMode无效");
  }

  const employeeCount = object.employeeCount;
  if (
    employeeCount !== null &&
    (!Number.isSafeInteger(employeeCount) ||
      (employeeCount as number) < 0 ||
      (employeeCount as number) > 1_000_000)
  ) {
    throw new QuoteDraftValidationError("employeeCount无效");
  }

  return {
    customerName: normalizedString(
      object.customerName,
      "customerName",
      200,
      true,
    ),
    projectAddress: nullableString(
      object.projectAddress,
      "projectAddress",
      500,
    ),
    expertReviewMode,
    workplaceSummary: nullableString(
      object.workplaceSummary,
      "workplaceSummary",
      2_000,
    ),
    hazardFactors: stringArray(
      object.hazardFactors,
      "hazardFactors",
      30,
      100,
    ),
    employeeCount: employeeCount as number | null,
    warnings: stringArray(object.warnings, "warnings", 10, 500),
  };
}

export function buildQuoteDraft(
  requirements: string,
  sourceKnowledgeItemIds: string[],
  modelDraft: ModelQuoteDraft,
): { draft: QuoteDraft; warnings: string[] } {
  const warnings = [
    ...modelDraft.warnings,
    ...(modelDraft.customerName ? [] : ["未识别客户全称，请人工补充"]),
    ...(modelDraft.projectAddress ? [] : ["未识别项目地址，请人工确认"]),
    "专家评审模式为AI建议，提交报价前需人工确认",
    "报价金额由系统规则计算，AI未参与定价",
  ];

  return {
    draft: {
      customerName: modelDraft.customerName,
      serviceType: "职业卫生现状评价",
      projectAddress: modelDraft.projectAddress,
      facts: {
        requirements,
        expertReviewMode: modelDraft.expertReviewMode,
        workplaceSummary: modelDraft.workplaceSummary,
        hazardFactors: modelDraft.hazardFactors,
        employeeCount: modelDraft.employeeCount,
        sourceKnowledgeItemIds,
      },
      scope: { confirmed: false },
      changeReason: "AI草拟，待人工确认",
    },
    warnings: [...new Set(warnings)].slice(0, 12),
  };
}
