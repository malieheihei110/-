import type {
  ApprovalRecord,
  AuditRecord,
  ConsoleSnapshot,
  KnowledgeRecord,
  ProjectRecord,
  QuoteRecord,
  TemplateRecord,
  UserRecord,
} from "./console-data";

export type UserRoleCode =
  | "sales"
  | "technical_reviewer"
  | "commercial_approver"
  | "admin";

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  role: UserRoleCode;
};

export type AiServiceStatus = {
  configured: boolean;
  provider: "deepseek" | "openai" | null;
  model: string | null;
  baseUrlMode: "official" | "custom";
};

export type AiConversationMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AiQuoteSource = {
  id: string;
  type: "customer_message" | "knowledge" | "upload";
  title: string;
  status: "user_provided" | "published_reference" | "uploaded_reference";
  requiresHumanConfirmation: true;
};

export type AiQuoteDraftResult = {
  draft: {
    customerName: string;
    serviceType: "职业卫生现状评价";
    projectAddress: string | null;
    facts: {
      requirements: string;
      expertReviewMode: "required" | "conditional" | "not_required";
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
      sourceKnowledgeItemIds: string[];
      sourceUploadIds: string[];
      customerTargetAmountFen: number | null;
      customerTargetAmountSourceIds: string[];
      confirmedFacts: Array<{
        statement: string;
        sourceIds: string[];
      }>;
      missingQuestions: string[];
      sources: AiQuoteSource[];
    };
    scope: { confirmed: false };
    changeReason: "AI草拟，待人工确认";
  };
  pricing: {
    pricingRuleVersion: string;
    currency: "CNY";
    taxRateBps: number;
    taxInclusive: boolean;
    estimatedWorkdays: number;
    totalAmountFen: number;
    ruleBaseTotalAmountFen?: number;
    targetTotalAmountFen?: number | null;
    pricingAdjustment?: {
      amountFen: number;
      reason: string;
    } | null;
    lineItems: Array<{
      itemName: string;
      amountFen: number;
    }>;
  };
  warnings: string[];
};

export type CompanyResearchResult = {
  status: "succeeded" | "unavailable" | "failed";
  provider: string | null;
  query: string;
  sources: Array<{
    url: string;
    title: string;
    snippet: string;
    status: "unverified";
  }>;
  requiresHumanConfirmation: true;
  message: string;
};

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

type Envelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code?: string; message?: string } };

type ListResult<T> = { items: T[]; total: number };

async function apiRequest<T>(
  url: string,
  options: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  const response = await fetch(url, {
    ...options,
    body,
    headers,
    credentials: "same-origin",
  });
  const payload = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok || !payload || payload.ok !== true) {
    const error = payload && payload.ok === false ? payload.error : null;
    throw new ApiClientError(
      error?.message || `请求失败（${response.status}）`,
      response.status,
      error?.code || "REQUEST_FAILED",
    );
  }
  return payload.data;
}

async function optionalList<T>(url: string): Promise<ListResult<T>> {
  try {
    return await apiRequest<ListResult<T>>(url);
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 403) {
      return { items: [], total: 0 };
    }
    throw error;
  }
}

function formatYuanFen(amountFen: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: amountFen % 100 === 0 ? 0 : 2,
  }).format(amountFen / 100);
}

function formatTimestamp(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

const quoteStatusLabels: Record<string, QuoteRecord["status"]> = {
  draft: "草稿",
  needs_info: "待补资料",
  scope_confirmed: "技术确认中",
  technical_review: "技术确认中",
  commercial_approval: "待商务审批",
  approved: "已批准",
  issued: "已出具",
  rejected: "待补资料",
  archived: "已出具",
};

const roleLabels: Record<UserRoleCode, UserRecord["role"]> = {
  sales: "业务员",
  technical_reviewer: "技术审核人",
  commercial_approver: "商务审批人",
  admin: "系统管理员",
};

const templateTypeLabels: Record<string, TemplateRecord["kind"]> = {
  quote: "报价方案",
  proposal: "技术方案",
  email: "邮件正文",
  prompt: "智能体提示词",
};

function projectProgress(status: string): number {
  return {
    draft: 20,
    needs_info: 28,
    scope_confirmed: 45,
    technical_review: 58,
    commercial_approval: 74,
    approved: 92,
    issued: 100,
    rejected: 35,
    archived: 100,
  }[status] ?? 10;
}

type QuoteApiRow = {
  id: string;
  quoteNo: string;
  customerName: string;
  serviceType: string;
  projectAddress: string | null;
  status: string;
  ownerUserId: string;
  revision: number;
  updatedAt: number;
  totalAmountFen: number;
};

type ApprovalApiRow = {
  id: string;
  stage: "technical" | "commercial";
  status: string;
  requestedBy: string;
  createdAt: number;
  quoteId: string;
  quoteNo: string;
  customerName: string;
  ownerUserId: string;
  versionCreatedByUserId: string;
  technicalReviewerUserId: string | null;
  quoteRevision: number;
  totalAmountFen: number;
};

type KnowledgeApiRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  version: number;
  sourceUploadId: string | null;
  updatedAt: number;
};

type TemplateApiRow = {
  id: string;
  name: string;
  templateType: string;
  version: number;
  isActive: number | boolean;
  updatedBy: string;
  fileUploadId: string | null;
  updatedAt: number;
};

type UserApiRow = {
  id: string;
  email: string;
  displayName: string;
  role: UserRoleCode;
  isActive: number | boolean;
  updatedAt: number;
};

type AuditApiRow = {
  id: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  requestId: string;
  createdAt: number;
};

export async function getSystemHealth(): Promise<{
  status: string;
  initialized: boolean;
}> {
  return apiRequest("/api/health");
}

export async function getSession(): Promise<{
  authenticated: boolean;
  user: SessionUser | null;
}> {
  return apiRequest("/api/auth/session");
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const result = await apiRequest<{ user: SessionUser }>("/api/auth/login", {
    method: "POST",
    json: { email, password },
  });
  return result.user;
}

export async function logout(): Promise<void> {
  await apiRequest("/api/auth/logout", { method: "POST", json: {} });
}

export async function bootstrapAdmin(input: {
  token: string;
  email: string;
  displayName: string;
  password: string;
}): Promise<SessionUser> {
  const result = await apiRequest<{ user: SessionUser }>("/api/auth/bootstrap", {
    method: "POST",
    headers: { "X-Bootstrap-Token": input.token },
    json: input,
  });
  return result.user;
}

export async function loadConsoleSnapshot(user: SessionUser): Promise<ConsoleSnapshot> {
  const [quotesResult, approvalsResult, knowledgeResult, templatesResult, usersResult, auditResult] =
    await Promise.all([
      optionalList<QuoteApiRow>("/api/quotes?limit=100"),
      optionalList<ApprovalApiRow>("/api/approvals?limit=100"),
      optionalList<KnowledgeApiRow>("/api/knowledge?limit=100"),
      optionalList<TemplateApiRow>("/api/templates?limit=100"),
      user.role === "admin"
        ? optionalList<UserApiRow>("/api/users?limit=100")
        : Promise.resolve({ items: [] as UserApiRow[], total: 0 }),
      user.role === "admin"
        ? optionalList<AuditApiRow>("/api/audit?limit=100")
        : Promise.resolve({ items: [] as AuditApiRow[], total: 0 }),
    ]);

  const usersById = new Map(usersResult.items.map((item) => [item.id, item.displayName]));
  usersById.set(user.id, user.displayName);
  const quotes: QuoteRecord[] = quotesResult.items.map((item) => ({
    id: item.id,
    quoteNo: item.quoteNo,
    company: item.customerName,
    project: `${item.customerName} · ${item.serviceType}`,
    projectAddress: item.projectAddress || undefined,
    service: item.serviceType,
    owner: usersById.get(item.ownerUserId) || (item.ownerUserId === user.id ? user.displayName : "经办人"),
    ownerUserId: item.ownerUserId,
    amount: formatYuanFen(item.totalAmountFen),
    amountFen: item.totalAmountFen,
    status: quoteStatusLabels[item.status] || "草稿",
    statusCode: item.status,
    revision: item.revision,
    updatedAt: formatTimestamp(item.updatedAt),
    pendingItems: ["draft", "needs_info"].includes(item.status) ? 1 : 0,
  }));
  const projects: ProjectRecord[] = quotes.map((item) => ({
    id: item.id,
    code: item.quoteNo || item.id,
    name: item.project,
    company: item.company,
    location: item.projectAddress || "项目地址待确认",
    owner: item.owner,
    progress: projectProgress(item.statusCode || "draft"),
    status: item.statusCode === "archived" ? "已归档" : item.statusCode === "draft" ? "待启动" : "进行中",
    updatedAt: item.updatedAt,
  }));
  const approvals: ApprovalRecord[] = approvalsResult.items
    .filter((item) => item.status === "pending")
    .map((item) => ({
      id: item.id,
      quoteId: item.quoteId,
      quoteNo: item.quoteNo,
      quoteRevision: item.quoteRevision,
      stageCode: item.stage,
      statusCode: item.status,
      company: item.customerName,
      kind: item.stage === "technical" ? "技术审核" : "商务审批",
      amount: formatYuanFen(item.totalAmountFen),
      submittedBy: usersById.get(item.requestedBy) || "报价发起人",
      ownerUserId: item.ownerUserId,
      versionCreatedByUserId: item.versionCreatedByUserId,
      technicalReviewerUserId: item.technicalReviewerUserId || undefined,
      waitingFor: formatTimestamp(item.createdAt),
      priority: item.totalAmountFen >= 100_000_00 ? "高" : "普通",
      submittedAt: formatTimestamp(item.createdAt),
    }));
  const knowledge: KnowledgeRecord[] = knowledgeResult.items.map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    version: `v${item.version}`,
    scope: item.sourceUploadId ? "含原始附件" : "结构化知识",
    sourceUploadId: item.sourceUploadId || undefined,
    status: item.status === "published" ? "有效" : "待复核",
    updatedAt: formatTimestamp(item.updatedAt),
  }));
  const templates: TemplateRecord[] = templatesResult.items.map((item) => ({
    id: item.id,
    name: item.name,
    fileUploadId: item.fileUploadId || undefined,
    kind: templateTypeLabels[item.templateType] || "报价方案",
    version: `v${item.version}`,
    status: Boolean(item.isActive) ? "已发布" : "草稿",
    updatedBy: usersById.get(item.updatedBy) || "管理员",
    updatedAt: formatTimestamp(item.updatedAt),
  }));
  const users: UserRecord[] = usersResult.items.map((item) => ({
    id: item.id,
    name: item.displayName,
    email: item.email,
    department: "企业成员",
    roleCode: item.role,
    isActive: Boolean(item.isActive),
    role: roleLabels[item.role],
    status: Boolean(item.isActive) ? "正常" : "已停用",
    lastActive: formatTimestamp(item.updatedAt),
  }));
  const audits: AuditRecord[] = auditResult.items.map((item) => ({
    id: item.id,
    actor: item.actorUserId ? usersById.get(item.actorUserId) || "系统用户" : "系统",
    action: item.action,
    target: `${item.entityType}:${item.entityId.slice(0, 10)}`,
    result: "成功",
    requestId: item.requestId,
    occurredAt: formatTimestamp(item.createdAt),
  }));
  const totalFen = quotes.reduce((sum, item) => sum + (item.amountFen || 0), 0);
  const approved = quotes.filter((item) => ["approved", "issued"].includes(item.statusCode || "")).length;

  return {
    metrics: [
      { label: "全部报价", value: String(quotes.length), detail: `累计 ${formatYuanFen(totalFen)}` },
      { label: "待我处理", value: String(approvals.length), detail: approvals.length ? "请及时完成审批" : "当前无待办", tone: approvals.length ? "attention" : "positive" },
      { label: "已批准", value: String(approved), detail: quotes.length ? `批准率 ${Math.round((approved / quotes.length) * 100)}%` : "暂无数据", tone: "positive" },
      { label: "知识与模板", value: String(knowledge.length + templates.length), detail: "企业资产已入库" },
    ],
    quotes,
    projects,
    approvals,
    knowledge,
    templates,
    users,
    priceRules: [
      { id: "OH-START", name: "项目启动与资料审核", ruleType: "固定费用", basis: "单项目", value: "¥6,000", status: "已启用", updatedAt: "OH-CURRENT-1.0" },
      { id: "OH-LAB", name: "现场采样、检测与实验室分析", ruleType: "技术服务", basis: "当前基准范围", value: "¥45,000", status: "已启用", updatedAt: "OH-CURRENT-1.0" },
      { id: "OH-EXPERT", name: "专家评审与整改闭环", ruleType: "条件费用", basis: "实际发生结算", value: "¥6,000", status: "已启用", updatedAt: "OH-CURRENT-1.0" },
    ],
    audits,
  };
}

export async function uploadFile(file: File) {
  const form = new FormData();
  form.set("file", file);
  return apiRequest<{
    id: string;
    originalName: string;
    status: string;
    extractionStatus: "succeeded" | "failed" | "unsupported";
    extractedSummary: string | null;
    extractionError: string | null;
  }>("/api/uploads/file", { method: "POST", body: form });
}

export async function createKnowledge(input: {
  title: string;
  category: string;
  content: string;
  file?: File | null;
}) {
  const upload = input.file ? await uploadFile(input.file) : null;
  const manualContent = input.content.trim();
  if (!manualContent && upload?.extractionStatus !== "succeeded") {
    throw new ApiClientError(
      upload?.extractionError || "该文件无法自动解析，请填写知识摘要后再保存",
      422,
      "EXTRACTION_NOT_READY",
    );
  }
  return apiRequest("/api/knowledge", {
    method: "POST",
    json: {
      title: input.title,
      category: input.category,
      content: manualContent || undefined,
      importExtractedContent: !manualContent && Boolean(upload),
      sourceUploadId: upload?.id,
      status: "published",
    },
  });
}

export async function createTemplate(input: {
  name: string;
  templateType: "quote" | "proposal" | "email" | "prompt";
  contentText?: string;
  file?: File | null;
}) {
  const upload = input.file ? await uploadFile(input.file) : null;
  return apiRequest("/api/templates", {
    method: "POST",
    json: {
      name: input.name,
      templateType: input.templateType,
      contentText: input.contentText || undefined,
      fileUploadId: upload?.id,
    },
  });
}

export async function createUser(input: {
  email: string;
  displayName: string;
  role: UserRoleCode;
  password: string;
}) {
  return apiRequest("/api/users", { method: "POST", json: input });
}

export async function setUserActive(
  userId: string,
  isActive: boolean,
): Promise<void> {
  await apiRequest(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    json: { isActive },
  });
}

export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  password: string,
): Promise<void> {
  await apiRequest(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    json: { currentPassword, password },
  });
}

export async function getAiServiceStatus(): Promise<AiServiceStatus> {
  return apiRequest<AiServiceStatus>("/api/ai/status");
}

export async function draftOccupationalHealthQuote(
  input:
    | string
    | {
        requirements: string;
        messages?: AiConversationMessage[];
        knowledgeItemIds?: string[];
        sourceUploadIds?: string[];
      },
  legacyKnowledgeItemIds: string[] = [],
): Promise<AiQuoteDraftResult> {
  const payload =
    typeof input === "string"
      ? { requirements: input, knowledgeItemIds: legacyKnowledgeItemIds }
      : {
          requirements: input.requirements,
          messages: input.messages,
          knowledgeItemIds: input.knowledgeItemIds ?? [],
          sourceUploadIds: input.sourceUploadIds ?? [],
        };
  return apiRequest<AiQuoteDraftResult>("/api/ai/quote-draft", {
    method: "POST",
    json: payload,
  });
}

export async function researchCompany(
  companyName: string,
): Promise<CompanyResearchResult> {
  return apiRequest<CompanyResearchResult>("/api/ai/company-research", {
    method: "POST",
    json: { companyName },
  });
}

export async function createOccupationalHealthQuote(input: {
  customerName: string;
  projectAddress: string;
  requirements: string;
  expertReviewMode: "required" | "conditional" | "not_required";
  targetTotalAmountFen: number;
  pricingAdjustmentReason: string;
  scopeConfirmed: boolean;
  file?: File | null;
  sourceUploadId?: string | null;
  aiFacts?: {
    workplaceSummary?: string | null;
    hazardFactors?: string[];
    employeeCount?: number | null;
    scopeItems?: string[];
    deliverables?: Array<{
      name: string;
      description: string;
      quantity: string;
      acceptanceCriteria: string;
    }>;
    schedule?: Array<{
      stage: string;
      duration: string;
      milestone: string;
      responsible: string;
    }>;
    assumptions?: string[];
    exclusions?: string[];
    warnings?: string[];
    conversation?: AiConversationMessage[];
    companyResearch?: CompanyResearchResult | null;
    confirmedFacts?: Array<{ statement: string; sourceIds: string[] }>;
    missingQuestions?: string[];
    sources?: AiQuoteSource[];
  };
}) {
  const upload =
    input.sourceUploadId || !input.file ? null : await uploadFile(input.file);
  const sourceUploadId = input.sourceUploadId || upload?.id || null;
  return apiRequest<{ id: string; quoteNo: string }>("/api/quotes", {
    method: "POST",
    json: {
      customerName: input.customerName,
      serviceType: "职业卫生现状评价",
      projectAddress: input.projectAddress,
      facts: {
        ...input.aiFacts,
        requirements: input.requirements,
        expertReviewMode: input.expertReviewMode,
        targetTotalAmountFen: input.targetTotalAmountFen,
        pricingAdjustmentReason: input.pricingAdjustmentReason,
        sourceUploadIds: sourceUploadId ? [sourceUploadId] : [],
      },
      scope: {
        confirmed: input.scopeConfirmed,
        confirmedAt: input.scopeConfirmed ? new Date().toISOString() : null,
        confirmedItems: input.aiFacts?.scopeItems ?? [],
      },
      documentTemplateVersion: "OH-PROPOSAL-1.0",
      changeReason: "首次创建职业卫生现状评价报价",
    },
  });
}
export async function advanceQuote(quote: QuoteRecord): Promise<void> {
  const status = quote.statusCode || "draft";
  let revision = quote.revision || 1;
  if (status === "rejected") {
    await apiRequest(`/api/quotes/${quote.id}/versions`, {
      method: "POST",
      json: {
        expectedRevision: revision,
        scope: { confirmed: true },
        changeReason: "按审批意见修订并重新确认范围",
      },
    });
    return;
  }
  if (["draft", "needs_info"].includes(status)) {
    const updated = await apiRequest<{ revision: number }>(`/api/quotes/${quote.id}`, {
      method: "PATCH",
      json: { expectedRevision: revision, status: "scope_confirmed" },
    });
    revision = updated.revision;
    await apiRequest("/api/approvals", {
      method: "POST",
      json: { quoteId: quote.id, stage: "technical", expectedRevision: revision },
    });
    return;
  }
  if (status === "scope_confirmed") {
    await apiRequest("/api/approvals", {
      method: "POST",
      json: { quoteId: quote.id, stage: "technical", expectedRevision: revision },
    });
    return;
  }
  if (status === "commercial_approval") {
    await apiRequest("/api/approvals", {
      method: "POST",
      json: { quoteId: quote.id, stage: "commercial", expectedRevision: revision },
    });
  }
}

export async function decideApproval(
  approval: ApprovalRecord,
  decision: "approved" | "rejected",
  decisionNote?: string,
): Promise<void> {
  await apiRequest(`/api/approvals/${approval.id}`, {
    method: "PATCH",
    json: {
      decision,
      decisionNote: decisionNote || undefined,
      expectedRevision: approval.quoteRevision || 1,
    },
  });
}

export async function issueQuote(
  quote: QuoteRecord,
): Promise<{ status: string; revision: number }> {
  return apiRequest(`/api/quotes/${encodeURIComponent(quote.id)}/issue`, {
    method: "POST",
    json: { expectedRevision: quote.revision || 1 },
  });
}

export function quoteExportUrl(quoteId: string, official = false): string {
  return `/api/quotes/${encodeURIComponent(quoteId)}/export${official ? "?format=docx" : "?preview=1"}`;
}
