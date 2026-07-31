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
    scopeItems: {
      type: "array",
      maxItems: 12,
      items: { type: "string", maxLength: 300 },
    },
    deliverables: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", maxLength: 200 },
          description: { type: "string", maxLength: 500 },
          quantity: { type: "string", maxLength: 100 },
          acceptanceCriteria: { type: "string", maxLength: 500 },
        },
        required: ["name", "description", "quantity", "acceptanceCriteria"],
      },
    },
    schedule: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          stage: { type: "string", maxLength: 200 },
          duration: { type: "string", maxLength: 100 },
          milestone: { type: "string", maxLength: 500 },
          responsible: { type: "string", maxLength: 100 },
        },
        required: ["stage", "duration", "milestone", "responsible"],
      },
    },
    assumptions: {
      type: "array",
      maxItems: 12,
      items: { type: "string", maxLength: 300 },
    },
    exclusions: {
      type: "array",
      maxItems: 12,
      items: { type: "string", maxLength: 300 },
    },
    customerTargetAmountFen: {
      anyOf: [
        {
          type: "integer",
          minimum: 0,
          maximum: 100_000_000_000,
        },
        { type: "null" },
      ],
    },
    customerTargetAmountSourceIds: {
      type: "array",
      maxItems: 20,
      items: { type: "string", maxLength: 128 },
    },
    confirmedFacts: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          statement: { type: "string", maxLength: 500 },
          sourceIds: {
            type: "array",
            maxItems: 10,
            items: { type: "string", maxLength: 128 },
          },
        },
        required: ["statement", "sourceIds"],
      },
    },
    missingQuestions: {
      type: "array",
      maxItems: 20,
      items: { type: "string", maxLength: 500 },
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
    "scopeItems",
    "deliverables",
    "schedule",
    "assumptions",
    "exclusions",
    "customerTargetAmountFen",
    "customerTargetAmountSourceIds",
    "confirmedFacts",
    "missingQuestions",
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
  scopeItems: string[];
  deliverables: Array<{
    name: string;
    description: string;
    quantity: string;
    acceptanceCriteria: string;
  }>;
  schedule: Array<{
    stage: string;
    duration: string;
    milestone: string;
    responsible: string;
  }>;
  assumptions: string[];
  exclusions: string[];
  customerTargetAmountFen: number | null;
  customerTargetAmountSourceIds: string[];
  confirmedFacts: Array<{
    statement: string;
    sourceIds: string[];
  }>;
  missingQuestions: string[];
  warnings: string[];
};

export type QuoteConversationMessage = {
  role: "user" | "assistant";
  content: string;
  sourceId: string | null;
};

export type QuoteDraftSource = {
  id: string;
  type: "customer_message" | "knowledge" | "upload";
  title: string;
  status: "user_provided" | "published_reference" | "uploaded_reference";
  requiresHumanConfirmation: true;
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
    scopeItems: ModelQuoteDraft["scopeItems"];
    deliverables: ModelQuoteDraft["deliverables"];
    schedule: ModelQuoteDraft["schedule"];
    assumptions: string[];
    exclusions: string[];
    customerTargetAmountFen: number | null;
    customerTargetAmountSourceIds: string[];
    confirmedFacts: Array<{
      statement: string;
      sourceIds: string[];
    }>;
    missingQuestions: string[];
    sources: QuoteDraftSource[];
    sourceKnowledgeItemIds: string[];
    sourceUploadIds: string[];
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

export class QuoteConversationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteConversationValidationError";
  }
}

const MODEL_KEYS = [
  "customerName",
  "projectAddress",
  "expertReviewMode",
  "workplaceSummary",
  "hazardFactors",
  "employeeCount",
  "scopeItems",
  "deliverables",
  "schedule",
  "assumptions",
  "exclusions",
  "customerTargetAmountFen",
  "customerTargetAmountSourceIds",
  "confirmedFacts",
  "missingQuestions",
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

function structuredStringObjects<Key extends string>(
  value: unknown,
  field: string,
  keys: readonly Key[],
  maxItems: number,
  maxLength: number,
): Array<Record<Key, string>> {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new QuoteDraftValidationError(`${field}必须是有效数组`);
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new QuoteDraftValidationError(`${field}[${index}]必须是对象`);
    }
    const object = item as Record<string, unknown>;
    const actualKeys = Object.keys(object).sort();
    const expectedKeys = [...keys].sort();
    if (
      actualKeys.length !== expectedKeys.length ||
      actualKeys.some((key, keyIndex) => key !== expectedKeys[keyIndex])
    ) {
      throw new QuoteDraftValidationError(`${field}[${index}]字段无效`);
    }
    return Object.fromEntries(
      keys.map((key) => [
        key,
        normalizedString(
          object[key],
          `${field}[${index}].${key}`,
          maxLength,
        ),
      ]),
    ) as Record<Key, string>;
  });
}

function confirmedFacts(value: unknown): ModelQuoteDraft["confirmedFacts"] {
  if (!Array.isArray(value) || value.length > 30) {
    throw new QuoteDraftValidationError("confirmedFacts必须是有效数组");
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new QuoteDraftValidationError(
        `confirmedFacts[${index}]必须是对象`,
      );
    }
    const object = item as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    if (
      keys.length !== 2 ||
      keys[0] !== "sourceIds" ||
      keys[1] !== "statement"
    ) {
      throw new QuoteDraftValidationError(
        `confirmedFacts[${index}]字段无效`,
      );
    }
    return {
      statement: normalizedString(
        object.statement,
        `confirmedFacts[${index}].statement`,
        500,
      ),
      sourceIds: stringArray(
        object.sourceIds,
        `confirmedFacts[${index}].sourceIds`,
        10,
        128,
      ),
    };
  });
}

function conversationContent(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new QuoteConversationValidationError(`${field}必须是字符串`);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > 4_000) {
    throw new QuoteConversationValidationError(`${field}长度无效`);
  }
  return normalized;
}

export function normalizeQuoteConversation(input: {
  requirements?: unknown;
  messages?: unknown;
}): {
  requirements: string;
  messages: QuoteConversationMessage[];
} {
  if (input.messages === undefined || input.messages === null) {
    if (typeof input.requirements !== "string") {
      throw new QuoteConversationValidationError(
        "requirements必须是字符串，或提供messages",
      );
    }
    const requirements = input.requirements.trim();
    if (requirements.length < 20 || requirements.length > 10_000) {
      throw new QuoteConversationValidationError(
        "requirements长度必须在20到10000个字符之间",
      );
    }
    return {
      requirements,
      messages: [
        {
          role: "user",
          content: requirements,
          sourceId: "message:user:1",
        },
      ],
    };
  }

  if (!Array.isArray(input.messages) || input.messages.length > 20) {
    throw new QuoteConversationValidationError(
      "messages必须是不超过20项的消息数组",
    );
  }
  if (input.messages.length < 1) {
    throw new QuoteConversationValidationError("messages不能为空");
  }

  let userIndex = 0;
  let totalCharacters = 0;
  const messages = input.messages.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new QuoteConversationValidationError(
        `messages[${index}]必须是对象`,
      );
    }
    const object = item as Record<string, unknown>;
    if (object.role !== "user" && object.role !== "assistant") {
      throw new QuoteConversationValidationError(
        `messages[${index}].role无效`,
      );
    }
    const content = conversationContent(
      object.content,
      `messages[${index}].content`,
    );
    totalCharacters += content.length;
    if (totalCharacters > 10_000) {
      throw new QuoteConversationValidationError(
        "messages内容合计不能超过10000个字符",
      );
    }
    if (object.role === "user") {
      userIndex += 1;
      return {
        role: object.role,
        content,
        sourceId: `message:user:${userIndex}`,
      } satisfies QuoteConversationMessage;
    }
    return {
      role: object.role,
      content,
      sourceId: null,
    } satisfies QuoteConversationMessage;
  });

  const requirements = messages
    .flatMap((message) => (message.role === "user" ? [message.content] : []))
    .join("\n");
  if (requirements.length < 5) {
    throw new QuoteConversationValidationError(
      "messages中的客户需求合计至少需要5个字符",
    );
  }
  return { requirements, messages };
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

  const customerTargetAmountFen = object.customerTargetAmountFen;
  if (
    customerTargetAmountFen !== null &&
    (!Number.isSafeInteger(customerTargetAmountFen) ||
      (customerTargetAmountFen as number) < 0 ||
      (customerTargetAmountFen as number) > 100_000_000_000)
  ) {
    throw new QuoteDraftValidationError("customerTargetAmountFen无效");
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
    scopeItems: stringArray(object.scopeItems, "scopeItems", 12, 300),
    deliverables: structuredStringObjects(
      object.deliverables,
      "deliverables",
      ["name", "description", "quantity", "acceptanceCriteria"] as const,
      12,
      500,
    ),
    schedule: structuredStringObjects(
      object.schedule,
      "schedule",
      ["stage", "duration", "milestone", "responsible"] as const,
      12,
      500,
    ),
    assumptions: stringArray(object.assumptions, "assumptions", 12, 300),
    exclusions: stringArray(object.exclusions, "exclusions", 12, 300),
    customerTargetAmountFen: customerTargetAmountFen as number | null,
    customerTargetAmountSourceIds: stringArray(
      object.customerTargetAmountSourceIds,
      "customerTargetAmountSourceIds",
      20,
      128,
    ),
    confirmedFacts: confirmedFacts(object.confirmedFacts),
    missingQuestions: stringArray(
      object.missingQuestions,
      "missingQuestions",
      20,
      500,
    ),
    warnings: stringArray(object.warnings, "warnings", 10, 500),
  };
}

export function buildQuoteDraft(
  requirements: string,
  sourceKnowledgeItemIds: string[],
  modelDraft: ModelQuoteDraft,
  context: {
    sourceUploadIds?: string[];
    sources?: QuoteDraftSource[];
  } = {},
): { draft: QuoteDraft; warnings: string[] } {
  const sources =
    context.sources ??
    sourceKnowledgeItemIds.map(
      (id): QuoteDraftSource => ({
        id: `knowledge:${id}`,
        type: "knowledge",
        title: id,
        status: "published_reference",
        requiresHumanConfirmation: true,
      }),
    );
  const userSourceIds = new Set(
    sources
      .filter((source) => source.type === "customer_message")
      .map((source) => source.id),
  );
  const targetAmountSourceIds = modelDraft.customerTargetAmountSourceIds.filter(
    (id) => userSourceIds.has(id),
  );
  const customerTargetAmountFen =
    modelDraft.customerTargetAmountFen !== null &&
    targetAmountSourceIds.length > 0
      ? modelDraft.customerTargetAmountFen
      : null;
  const confirmed = modelDraft.confirmedFacts
    .map((fact) => ({
      statement: fact.statement,
      sourceIds: fact.sourceIds.filter((id) => userSourceIds.has(id)),
    }))
    .filter((fact) => fact.sourceIds.length > 0);
  const warnings = [
    ...modelDraft.warnings,
    ...(modelDraft.customerName ? [] : ["未识别客户全称，请人工补充"]),
    ...(modelDraft.projectAddress ? [] : ["未识别项目地址，请人工确认"]),
    ...(modelDraft.customerTargetAmountFen !== null &&
    customerTargetAmountFen === null
      ? ["AI提取到目标金额，但缺少客户消息来源，已忽略该金额"]
      : []),
    ...(customerTargetAmountFen === null
      ? []
      : ["客户目标金额已用于本轮项目报价草案，创建前须人工确认价格依据"]),
    "专家评审模式为AI建议，提交报价前需人工确认",
    "AI负责起草范围、交付和进度；金额明细由系统规则按项目目标总价校验",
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
        scopeItems: modelDraft.scopeItems,
        deliverables: modelDraft.deliverables,
        schedule: modelDraft.schedule,
        assumptions: modelDraft.assumptions,
        exclusions: modelDraft.exclusions,
        customerTargetAmountFen,
        customerTargetAmountSourceIds:
          customerTargetAmountFen === null ? [] : targetAmountSourceIds,
        confirmedFacts: confirmed,
        missingQuestions: modelDraft.missingQuestions,
        sources,
        sourceKnowledgeItemIds,
        sourceUploadIds: context.sourceUploadIds ?? [],
      },
      scope: { confirmed: false },
      changeReason: "AI草拟，待人工确认",
    },
    warnings: [...new Set(warnings)].slice(0, 16),
  };
}
