export type QuoteStatus =
  | "待补资料"
  | "草稿"
  | "技术确认中"
  | "待商务审批"
  | "已批准"
  | "已出具";

export type ProjectStatus = "进行中" | "待启动" | "已归档";
export type ApprovalKind = "技术审核" | "商务审批";
export type ApprovalPriority = "普通" | "高";
export type UserStatus = "正常" | "已停用";

export interface DashboardMetric {
  label: string;
  value: string;
  detail: string;
  tone?: "attention" | "positive";
}

export interface QuoteRecord {
  id: string;
  quoteNo?: string;
  company: string;
  project: string;
  projectAddress?: string;
  service: string;
  owner: string;
  ownerUserId?: string;
  amount: string;
  amountFen?: number;
  status: QuoteStatus;
  statusCode?: string;
  revision?: number;
  updatedAt: string;
  pendingItems: number;
}

export interface ProjectRecord {
  id: string;
  code?: string;
  name: string;
  company: string;
  location: string;
  owner: string;
  progress: number;
  status: ProjectStatus;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: string;
  quoteId: string;
  quoteNo?: string;
  quoteRevision?: number;
  stageCode?: "technical" | "commercial";
  statusCode?: string;
  company: string;
  kind: ApprovalKind;
  amount: string;
  submittedBy: string;
  ownerUserId?: string;
  versionCreatedByUserId?: string;
  technicalReviewerUserId?: string;
  waitingFor: string;
  priority: ApprovalPriority;
  submittedAt: string;
}

export interface KnowledgeRecord {
  id: string;
  title: string;
  category: string;
  version: string;
  scope: string;
  sourceUploadId?: string;
  status: "有效" | "待复核";
  updatedAt: string;
}

export interface TemplateRecord {
  id: string;
  name: string;
  fileUploadId?: string;
  kind: "报价方案" | "技术方案" | "邮件正文" | "智能体提示词";
  version: string;
  status: "已发布" | "草稿";
  updatedBy: string;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  department: string;
  roleCode?: "sales" | "technical_reviewer" | "commercial_approver" | "admin";
  isActive?: boolean;
  role: "业务员" | "技术审核人" | "商务审批人" | "系统管理员";
  status: UserStatus;
  lastActive: string;
}

export interface PriceRuleRecord {
  id: string;
  name: string;
  ruleType: string;
  basis: string;
  value: string;
  status: "已启用" | "草稿";
  updatedAt: string;
}

export interface AuditRecord {
  id: string;
  actor: string;
  action: string;
  target: string;
  result: "成功" | "已阻止";
  requestId: string;
  occurredAt: string;
}

export interface ConsoleSnapshot {
  metrics: DashboardMetric[];
  quotes: QuoteRecord[];
  projects: ProjectRecord[];
  approvals: ApprovalRecord[];
  knowledge: KnowledgeRecord[];
  templates: TemplateRecord[];
  users: UserRecord[];
  priceRules: PriceRuleRecord[];
  audits: AuditRecord[];
}
