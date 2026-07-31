"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  approvalSeparationReason,
  canUserReviewApprovalStage,
} from "@/lib/quote/approval-separation";
import { AppIcon, type AppIconName } from "./components/app-icon";
import {
  type ApprovalRecord,
  type ConsoleSnapshot,
  type QuoteRecord,
  type QuoteStatus,
  type UserRecord,
} from "./components/console-data";
import {
  ChangePasswordDialog,
  KnowledgeDialog,
  NewQuoteDialog,
  SystemSetupScreen,
  TemplateDialog,
  UserDialog,
} from "./components/operation-dialogs";
import {
  advanceQuote,
  decideApproval,
  getAiServiceStatus,
  getSession,
  getSystemHealth,
  issueQuote,
  loadConsoleSnapshot,
  login,
  logout,
  quoteExportUrl,
  setUserActive,
  type AiServiceStatus,
  type SessionUser,
} from "./components/system-client";

type BusinessView =
  | "assistant"
  | "overview"
  | "projects"
  | "quotes"
  | "knowledge"
  | "templates"
  | "approvals";
type AdminView = "users" | "rules" | "settings" | "audit";
type WorkspaceMode = "business" | "admin";

type NavigationItem<T extends string> = {
  id: T;
  label: string;
  icon: AppIconName;
  count?: number;
};

const businessNavigation: NavigationItem<BusinessView>[] = [
  { id: "assistant", label: "AI报价", icon: "activity" },
  { id: "overview", label: "工作总览", icon: "dashboard" },
  { id: "projects", label: "项目", icon: "project" },
  { id: "quotes", label: "报价", icon: "quote" },
  { id: "knowledge", label: "知识库", icon: "book" },
  { id: "templates", label: "模板", icon: "template" },
  { id: "approvals", label: "审批中心", icon: "approval" },
];

const adminNavigation: NavigationItem<AdminView>[] = [
  { id: "users", label: "用户与角色", icon: "users" },
  { id: "rules", label: "计价规则", icon: "rules" },
  { id: "settings", label: "系统设置", icon: "settings" },
  { id: "audit", label: "审计日志", icon: "audit" },
];

const businessTitles: Record<BusinessView, string> = {
  assistant: "AI报价",
  overview: "工作总览",
  projects: "项目管理",
  quotes: "报价管理",
  knowledge: "企业知识库",
  templates: "文档模板",
  approvals: "审批中心",
};

const adminTitles: Record<AdminView, string> = {
  users: "用户与角色",
  rules: "计价规则",
  settings: "系统设置",
  audit: "审计日志",
};

const emptySnapshot: ConsoleSnapshot = {
  metrics: [
    { label: "全部报价", value: "0", detail: "尚未创建报价" },
    { label: "待我处理", value: "0", detail: "当前无待办", tone: "positive" },
    { label: "已批准", value: "0", detail: "暂无数据", tone: "positive" },
    { label: "知识与模板", value: "0", detail: "等待企业资料入库" },
  ],
  quotes: [],
  projects: [],
  approvals: [],
  knowledge: [],
  templates: [],
  users: [],
  priceRules: [],
  audits: [],
};

function statusTone(status: QuoteStatus | string) {
  if (["已批准", "已出具", "有效", "已发布", "已启用", "正常", "成功"].includes(status)) {
    return "success";
  }
  if (["技术确认中", "待商务审批", "待启动", "草稿"].includes(status)) {
    return "progress";
  }
  if (["待补资料", "待复核", "已阻止", "高"].includes(status)) {
    return "warning";
  }
  if (["已停用", "已归档"].includes(status)) {
    return "muted";
  }
  return "neutral";
}

function StatusPill({ children }: { children: string }) {
  return (
    <span className={`status-pill status-${statusTone(children)}`}>
      <span aria-hidden="true" />
      {children}
    </span>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true">
        <AppIcon name="file" />
      </span>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="page-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

function SystemBoundary() {
  return (
    <div className="demo-boundary" role="note">
      <AppIcon name="shield" />
      <div>
        <strong>真实业务工作区</strong>
        <span>数据写入企业数据库；金额由规则引擎计算，正式文件须完成人工审批。</span>
      </div>
      <span className="demo-badge">已启用审计</span>
    </div>
  );
}
function LoginScreen({
  onLogin,
}: {
  onLogin: (email: string, password: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("请输入企业邮箱和密码");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onLogin(email, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-story" aria-label="产品介绍">
        <div className="login-brand">
          <span className="brand-symbol" aria-hidden="true">中</span>
          <div><strong>中京智价</strong><span>企业专业服务报价系统</span></div>
        </div>
        <div className="login-story-copy">
          <span className="login-kicker">ZHONGJING SMARTQUOTE</span>
          <h1>把专业判断，沉淀成可复核的报价流程。</h1>
          <p>从项目资料、范围确认到计价审批，在同一条业务链路中完成。</p>
        </div>
        <ol className="login-principles" aria-label="产品能力">
          <li><span>01</span><div><strong>资料先理解</strong><p>企业知识、客户资料和模板统一管理。</p></div></li>
          <li><span>02</span><div><strong>金额可解释</strong><p>价格由服务端规则计算，保留版本和依据。</p></div></li>
          <li><span>03</span><div><strong>出具可追溯</strong><p>技术复核、商务审批和正式导出完整留痕。</p></div></li>
        </ol>
        <p className="login-copyright">广东中京检测认证有限公司 · 内部系统</p>
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={handleLogin} noValidate>
          <div className="login-form-heading"><span>企业账号</span><h2>欢迎回来</h2><p>使用管理员分配的企业账号登录。</p></div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <label className="field"><span>企业邮箱</span><input autoComplete="username" inputMode="email" onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" type="email" value={email} /></label>
          <label className="field"><span>密码</span><input autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} placeholder="请输入密码" type="password" value={password} /></label>
          <button className="button button-primary login-submit" disabled={submitting} type="submit">
            {submitting ? "正在登录…" : "登录工作台"}
            <AppIcon name="arrow-right" />
          </button>
          <div className="login-help"><AppIcon name="help" /><span>无法登录？请联系企业系统管理员创建或启用账号。</span></div>
        </form>
      </section>
    </main>
  );
}
function OverviewView({
  snapshot,
  user,
  onNavigate,
  onNewQuote,
}: {
  snapshot: ConsoleSnapshot;
  user: SessionUser;
  onNavigate: (view: BusinessView) => void;
  onNewQuote: () => void;
}) {
  const featuredQuote = snapshot.quotes[0];

  return (
    <>
      <PageHeading
        eyebrow="2026年7月30日 · 星期四"
        title={`欢迎回来，${user.displayName}`}
        description="这里汇总你今天需要推进的项目、报价和审批。"
        actions={
          user.role === "sales" ? (
            <button className="button button-primary" onClick={onNewQuote}>
              <AppIcon name="plus" />
              新建报价
            </button>
          ) : null
        }
      />
      <SystemBoundary />

      <section className="metrics-strip" aria-label="工作数据概览">
        {snapshot.metrics.map((metric) => (
          <article className="metric-item" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            <small className={metric.tone ? `metric-${metric.tone}` : ""}>
              {metric.detail}
            </small>
          </article>
        ))}
      </section>

      <div className="overview-grid">
        <section className="panel work-panel">
          <div className="panel-heading">
            <div>
              <span className="section-kicker">继续处理</span>
              <h2>当前重点报价</h2>
            </div>
            <button
              className="text-button with-icon"
              onClick={() => onNavigate("quotes")}
            >
              查看全部
              <AppIcon name="arrow-right" />
            </button>
          </div>

          {featuredQuote ? (
            <div className="featured-quote">
              <div className="featured-quote-main">
                <div className="quote-title-row"><span className="record-code">{featuredQuote.quoteNo || featuredQuote.id}</span><StatusPill>{featuredQuote.status}</StatusPill></div>
                <h3>{featuredQuote.company}</h3>
                <p>{featuredQuote.project}</p>
                <div className="quote-meta-line"><span>负责人 {featuredQuote.owner}</span><span>更新于 {featuredQuote.updatedAt}</span></div>
              </div>
              <div className="featured-amount"><span>当前报价（含税）</span><strong>{featuredQuote.amount}</strong><small>OH-CURRENT-1.0 · 服务端计价</small></div>
              <div className="featured-action"><span><b>{featuredQuote.pendingItems}</b> 项关键边界待确认</span><button className="button button-primary" onClick={() => onNavigate("quotes")}>继续处理</button></div>
            </div>
          ) : (
            <EmptyState title="还没有报价" description="点击“新建报价”，创建第一份职业卫生现状评价报价。" />
          )}
          <div className="table-wrap compact-table">
            <table>
              <thead>
                <tr>
                  <th>客户 / 项目</th>
                  <th>金额</th>
                  <th>状态</th>
                  <th>负责人</th>
                  <th>更新时间</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.quotes.slice(1, 4).map((quote) => (
                  <tr key={quote.id}>
                    <td data-label="客户 / 项目">
                      <strong>{quote.company}</strong>
                      <small>{quote.service}</small>
                    </td>
                    <td data-label="金额" className="numeric-cell">
                      {quote.amount}
                    </td>
                    <td data-label="状态">
                      <StatusPill>{quote.status}</StatusPill>
                    </td>
                    <td data-label="负责人">{quote.owner}</td>
                    <td data-label="更新时间">{quote.updatedAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="overview-side">
          <section className="panel attention-panel">
            <div className="panel-heading">
              <div>
                <span className="section-kicker">待我处理</span>
                <h2>审批队列</h2>
              </div>
              <span className="count-badge">{snapshot.approvals.length}</span>
            </div>
            <div className="approval-list">
              {snapshot.approvals.slice(0, 3).map((approval) => (
                <button
                  className="approval-item"
                  key={approval.id}
                  onClick={() => onNavigate("approvals")}
                >
                  <div>
                    <span>{approval.kind}</span>
                    {approval.priority === "高" && (
                      <em className="priority-mark">优先</em>
                    )}
                  </div>
                  <strong>{approval.company}</strong>
                  <p>
                    {approval.amount} · 已等待 {approval.waitingFor}
                  </p>
                  <AppIcon name="arrow-right" />
                </button>
              ))}
            </div>
          </section>

          <section className="panel system-health">
            <div className="panel-heading">
              <div>
                <span className="section-kicker">系统状态</span>
                <h2>业务配置</h2>
              </div>
              <span className="health-dot">正常</span>
            </div>
            <dl>
              <div>
                <dt>报价规则</dt>
                <dd>OH-CURRENT-1.0 · 已启用</dd>
              </div>
              <div>
                <dt>正式模板</dt>
                <dd>{snapshot.templates.filter((item) => item.status === "已发布").length} 个可用</dd>
              </div>
              <div>
                <dt>知识库</dt>
                <dd>{snapshot.knowledge.filter((item) => item.status === "待复核").length} 项待复核</dd>
              </div>
              <div>
                <dt>数据来源</dt>
                <dd>企业数据库实时读取</dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </>
  );
}

function ProjectsView({
  snapshot,
  onNewQuote,
  onOpen,
  canCreate,
}: {
  snapshot: ConsoleSnapshot;
  onNewQuote: () => void;
  onOpen: (projectId: string) => void;
  canCreate: boolean;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"全部" | "进行中" | "待启动" | "已归档">("全部");
  const projects = snapshot.projects.filter((project) => {
    const matchesSearch = [project.name, project.company, project.owner, project.code || project.id]
      .join(" ")
      .toLocaleLowerCase("zh-CN")
      .includes(search.trim().toLocaleLowerCase("zh-CN"));
    return matchesSearch && (status === "全部" || project.status === status);
  });
  return (
    <>
      <PageHeading
        eyebrow="业务工作台 / 项目"
        title="项目管理"
        description="以客户项目为主线，集中查看服务范围、报价进度和责任人。"
        actions={
          canCreate ? (
            <button className="button button-primary" onClick={onNewQuote}>
              <AppIcon name="plus" />
              新建项目
            </button>
          ) : null
        }
      />

      <section className="panel list-panel">
        <div className="list-toolbar">
          <label className="search-control">
            <AppIcon name="search" />
            <span className="sr-only">搜索项目</span>
            <input onChange={(event) => setSearch(event.target.value)} placeholder="搜索客户、项目编号或负责人" value={search} />
          </label>
          <div className="segmented-control" aria-label="项目状态筛选">
            {(["全部", "进行中", "待启动", "已归档"] as const).map((item) => (
              <button className={status === item ? "active" : ""} key={item} onClick={() => setStatus(item)}>{item}</button>
            ))}
          </div>
        </div>

        <div className="project-grid">
          {projects.map((project) => (
            <article className="project-row" key={project.id}>
              <div className="project-index">
                <AppIcon name="project" />
              </div>
              <div className="project-copy">
                <span className="record-code">{project.code || project.id}</span>
                <h2>{project.name}</h2>
                <p>{project.company}</p>
              </div>
              <dl className="project-details">
                <div>
                  <dt>地区</dt>
                  <dd>{project.location}</dd>
                </div>
                <div>
                  <dt>负责人</dt>
                  <dd>{project.owner}</dd>
                </div>
                <div>
                  <dt>更新时间</dt>
                  <dd>{project.updatedAt}</dd>
                </div>
              </dl>
              <div className="project-progress">
                <div>
                  <span>资料与报价进度</span>
                  <strong>{project.progress}%</strong>
                </div>
                <span className="progress-track">
                  <span style={{ width: `${project.progress}%` }} />
                </span>
              </div>
              <StatusPill>{project.status}</StatusPill>
              <button className="icon-button" aria-label={`打开${project.name}`} onClick={() => onOpen(project.id)}>
                <AppIcon name="arrow-right" />
              </button>
            </article>
          ))}
          {!projects.length && <EmptyState title="没有匹配项目" description="调整搜索词或状态筛选后重试。" />}
        </div>
      </section>
    </>
  );
}

function QuotesView({
  snapshot,
  query,
  onQueryChange,
  selectedQuoteId,
  onSelectQuote,
  onNewQuote,
  onAdvance,
  onExport,
  canOperate,
}: {
  snapshot: ConsoleSnapshot;
  query: string;
  onQueryChange: (query: string) => void;
  selectedQuoteId: string;
  onSelectQuote: (quoteId: string) => void;
  onNewQuote: () => void;
  onAdvance: (quote: QuoteRecord) => void;
  onExport: (quote: QuoteRecord, official: boolean) => void;
  canOperate: boolean;
}) {
  const [quoteFilter, setQuoteFilter] = useState<"全部" | "草稿" | "审批中" | "已批准">("全部");
  const filteredQuotes = snapshot.quotes.filter((quote) => {
    const matchesSearch = [
      quote.company,
      quote.project,
      quote.quoteNo || quote.id,
      quote.owner,
    ]
      .join(" ")
      .toLocaleLowerCase("zh-CN")
      .includes(query.trim().toLocaleLowerCase("zh-CN"));
    const statusCode = quote.statusCode || "draft";
    const matchesStatus =
      quoteFilter === "全部" ||
      (quoteFilter === "草稿" &&
        ["draft", "needs_info", "scope_confirmed", "rejected"].includes(statusCode)) ||
      (quoteFilter === "审批中" &&
        ["technical_review", "commercial_approval"].includes(statusCode)) ||
      (quoteFilter === "已批准" &&
        ["approved", "issued"].includes(statusCode));
    return matchesSearch && matchesStatus;
  });
  const selectedQuote =
    snapshot.quotes.find((quote) => quote.id === selectedQuoteId) ??
    snapshot.quotes[0];
  const pendingApproval = selectedQuote
    ? snapshot.approvals.find(
        (approval) =>
          approval.quoteId === selectedQuote.id &&
          approval.statusCode === "pending",
      )
    : undefined;
  let primaryLabel = "新建报价";
  if (selectedQuote?.statusCode === "issued") {
    primaryLabel = "下载正式报价";
  } else if (selectedQuote?.statusCode === "approved") {
    primaryLabel = canOperate ? "出具并下载正式报价" : "等待业务出具";
  } else if (selectedQuote?.statusCode === "technical_review") {
    primaryLabel = "等待技术审核";
  } else if (selectedQuote?.statusCode === "commercial_approval") {
    primaryLabel =
      pendingApproval?.stageCode === "commercial"
        ? "等待商务审批"
        : "提交商务审批";
  } else if (selectedQuote?.statusCode === "rejected") {
    primaryLabel = "创建修订版";
  } else if (selectedQuote) {
    primaryLabel = "提交技术审核";
  }
  const canAdvance = Boolean(
    canOperate &&
      selectedQuote &&
      !pendingApproval &&
      !["technical_review", "approved", "issued", "archived"].includes(
        selectedQuote.statusCode || "",
      ),
  );

  return (
    <>
      <PageHeading
        eyebrow="业务工作台 / 报价"
        title="报价管理"
        description="查看报价状态、金额依据和审批进度，所有正式操作均保留版本。"
        actions={canOperate ? <button className="button button-primary" onClick={onNewQuote}><AppIcon name="plus" />新建报价</button> : null}
      />

      <div className="quote-management-layout">
        <section className="panel list-panel quote-list-panel">
          <div className="list-toolbar">
            <label className="search-control"><AppIcon name="search" /><span className="sr-only">搜索报价</span><input onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索客户、报价编号或负责人" value={query} /></label>
            <div className="segmented-control" aria-label="报价状态筛选">{(["全部", "草稿", "审批中", "已批准"] as const).map((item) => <button className={quoteFilter === item ? "active" : ""} key={item} onClick={() => setQuoteFilter(item)}>{item}</button>)}</div>
          </div>
          {filteredQuotes.length ? (
            <div className="quote-record-list">
              {filteredQuotes.map((quote) => (
                <button aria-pressed={selectedQuote?.id === quote.id} className={`quote-record ${selectedQuote?.id === quote.id ? "active" : ""}`} key={quote.id} onClick={() => onSelectQuote(quote.id)}>
                  <span className="quote-record-code">{quote.quoteNo || quote.id}</span>
                  <span className="quote-record-main"><strong>{quote.company}</strong><small>{quote.service}</small></span>
                  <span className="quote-record-amount">{quote.amount}</span>
                  <StatusPill>{quote.status}</StatusPill>
                  <span className="quote-record-time">{quote.updatedAt}</span>
                </button>
              ))}
            </div>
          ) : <EmptyState title="没有报价" description="点击“新建报价”创建第一份职业卫生现状评价报价。" />}
        </section>

        <aside className="panel quote-inspector">
          {selectedQuote ? (
            <>
              <div className="inspector-heading"><div><span className="record-code">{selectedQuote.quoteNo || selectedQuote.id}</span><StatusPill>{selectedQuote.status}</StatusPill></div><button className="icon-button" aria-label="在线预览报价" onClick={() => onExport(selectedQuote, false)}><AppIcon name="download" /></button></div>
              <h2>{selectedQuote.company}</h2><p>{selectedQuote.project}</p>
              <div className="inspector-amount"><span>当前报价（含税）</span><strong>{selectedQuote.amount}</strong><small>规则版本 OH-CURRENT-1.0</small></div>
              <div className="workflow-rail" aria-label="报价进度">
                {["资料与范围", "技术审核", "商务审批"].map((step, index) => {
                  const progress = selectedQuote.statusCode === "draft" ? 0 : selectedQuote.statusCode === "technical_review" ? 1 : ["commercial_approval", "approved", "issued"].includes(selectedQuote.statusCode || "") ? 2 : 0;
                  return <div className={index < progress ? "complete" : index === progress ? "current" : ""} key={step}><span>{index < progress ? "✓" : index + 1}</span><strong>{step}</strong></div>;
                })}
              </div>
              {selectedQuote.pendingItems > 0 ? <div className="inline-warning"><strong>范围确认已记录</strong><p>提交后将由技术审核人核对检测矩阵和服务边界。</p></div> : <div className="inline-success"><AppIcon name="check" />当前范围和金额已具备审核条件</div>}
              <dl className="inspector-details"><div><dt>负责人</dt><dd>{selectedQuote.owner}</dd></div><div><dt>项目地址</dt><dd>{selectedQuote.projectAddress || "待确认"}</dd></div><div><dt>最后更新</dt><dd>{selectedQuote.updatedAt}</dd></div></dl>
              {["approved", "issued"].includes(selectedQuote.statusCode || "") ? (
                <button className="button button-primary inspector-primary" disabled={selectedQuote.statusCode === "approved" && !canOperate} onClick={() => onExport(selectedQuote, true)}>{primaryLabel}<AppIcon name="download" /></button>
              ) : (
                <button className="button button-primary inspector-primary" disabled={!canAdvance} onClick={() => onAdvance(selectedQuote)}>{primaryLabel}<AppIcon name="arrow-right" /></button>
              )}
              <button className="button button-secondary" onClick={() => onExport(selectedQuote, false)}>在线预览</button>
            </>
          ) : <EmptyState title="选择一份报价" description="创建报价后，可在这里提交审批和导出文件。" />}
        </aside>
      </div>
    </>
  );
}
function KnowledgeView({ snapshot, onAdd }: { snapshot: ConsoleSnapshot; onAdd: () => void }) {
  const [category, setCategory] = useState("全部内容");
  const [search, setSearch] = useState("");
  const categories = ["全部内容", "服务标准", "技术知识", "商务口径", "交付规范"];
  const knowledge = snapshot.knowledge.filter((item) => {
    const matchesCategory = category === "全部内容" || item.category === category;
    const matchesSearch = [item.title, item.category, item.scope]
      .join(" ")
      .toLocaleLowerCase("zh-CN")
      .includes(search.trim().toLocaleLowerCase("zh-CN"));
    return matchesCategory && matchesSearch;
  });
  const pendingReview = snapshot.knowledge.filter(
    (item) => item.status === "待复核",
  ).length;
  return (
    <>
      <PageHeading
        eyebrow="业务工作台 / 知识库"
        title="企业知识库"
        description="集中管理服务标准、技术知识与商务口径；当前供团队人工检索，AI 接口接入后可作为引用源。"
        actions={
          <button className="button button-primary" onClick={onAdd}>
            <AppIcon name="plus" />
            添加知识
          </button>
        }
      />

      <SystemBoundary />
      <div className="knowledge-layout">
        <aside className="panel knowledge-categories">
          <span className="section-kicker">知识空间</span>
          {categories.map((item) => (
            <button className={category === item ? "active" : ""} key={item} onClick={() => setCategory(item)}>
              <span>{item}</span>
              <b>{item === "全部内容" ? snapshot.knowledge.length : snapshot.knowledge.filter((knowledgeItem) => knowledgeItem.category === item).length}</b>
            </button>
          ))}
          <div className="knowledge-review-note">
            <AppIcon name="shield" />
            <div>
              <strong>{pendingReview} 项内容待复核</strong>
              <p>发布后供团队检索；AI 接口接入前不会自动写入报价。</p>
            </div>
          </div>
        </aside>

        <section className="panel list-panel">
          <div className="list-toolbar">
            <label className="search-control">
              <AppIcon name="search" />
              <span className="sr-only">搜索知识库</span>
              <input onChange={(event) => setSearch(event.target.value)} placeholder="搜索标题、分类或适用范围" value={search} />
            </label>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>知识内容</th>
                  <th>分类</th>
                  <th>适用范围</th>
                  <th>版本</th>
                  <th>状态</th>
                  <th>原始文件</th>
                  <th>更新日期</th>
                </tr>
              </thead>
              <tbody>
                {knowledge.map((item) => (
                  <tr key={item.id}>
                    <td data-label="知识内容">
                      <strong>{item.title}</strong>
                      <small>{item.id}</small>
                    </td>
                    <td data-label="分类">{item.category}</td>
                    <td data-label="适用范围">{item.scope}</td>
                    <td data-label="版本">{item.version}</td>
                    <td data-label="状态">
                      <StatusPill>{item.status}</StatusPill>
                    </td>
                    <td data-label="原始文件">
                      {item.sourceUploadId ? (
                        <a
                          className="text-button"
                          href={`/api/uploads/${encodeURIComponent(item.sourceUploadId)}/content`}
                        >
                          下载
                        </a>
                      ) : (
                        "无"
                      )}
                    </td>
                    <td data-label="更新日期">{item.updatedAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!knowledge.length && <EmptyState title="没有匹配知识" description="可调整分类或搜索词，也可以添加新的企业知识。" />}
        </section>
      </div>
    </>
  );
}

function TemplatesView({ snapshot, onAdd }: { snapshot: ConsoleSnapshot; onAdd: () => void }) {
  const [kind, setKind] = useState<
    "全部模板" | "报价方案" | "技术方案" | "邮件正文" | "智能体提示词"
  >("全部模板");
  const templates = snapshot.templates.filter(
    (template) => kind === "全部模板" || template.kind === kind,
  );
  return (
    <>
      <PageHeading
        eyebrow="业务工作台 / 模板"
        title="文档模板"
        description="统一报价方案、技术方案、邮件正文与智能体提示词的版本和发布状态。"
        actions={
          <button className="button button-primary" onClick={onAdd}>
            <AppIcon name="plus" />
            上传模板
          </button>
        }
      />

      <section className="panel list-panel">
        <div className="list-toolbar">
          <div className="segmented-control" aria-label="模板类型筛选">
            {(["全部模板", "报价方案", "技术方案", "邮件正文", "智能体提示词"] as const).map((item) => (
              <button className={kind === item ? "active" : ""} key={item} onClick={() => setKind(item)}>{item}</button>
            ))}
          </div>
        </div>
        <div className="template-list">
          {templates.map((template) => (
            <article className="template-row" key={template.id}>
              <div className="template-file-icon">
                <AppIcon name="template" />
                <span>{template.fileUploadId ? "DOCX" : "TEXT"}</span>
              </div>
              <div className="template-main">
                <div>
                  <h2>{template.name}</h2>
                  <StatusPill>{template.status}</StatusPill>
                </div>
                <p>
                  {template.kind} · {template.version} · 由 {template.updatedBy} 于{" "}
                  {template.updatedAt} 更新
                </p>
              </div>
              {template.fileUploadId ? (
                <a className="button button-secondary" href={`/api/uploads/${encodeURIComponent(template.fileUploadId)}/content`}>下载原文件</a>
              ) : (
                <StatusPill>仅正文</StatusPill>
              )}
            </article>
          ))}
          {!templates.length && <EmptyState title="没有匹配模板" description="调整类型筛选或上传一个新模板。" />}
        </div>
      </section>
    </>
  );
}

function approvalDecisionBlockReason(
  user: SessionUser,
  approval: ApprovalRecord,
): string | null {
  if (!approval.stageCode) return "审批阶段信息不完整，请刷新后重试";
  if (!canUserReviewApprovalStage(user.role, approval.stageCode)) {
    return user.role === "admin"
      ? "系统管理员仅可管理账号和查看流程，不能代替技术或商务审批"
      : `当前账号不是${approval.kind}角色，不能处理此事项`;
  }
  if (!approval.ownerUserId || !approval.versionCreatedByUserId) {
    return "职责分离信息不完整，请刷新后重试";
  }
  return approvalSeparationReason({
    actorUserId: user.id,
    ownerUserId: approval.ownerUserId,
    versionCreatedByUserId: approval.versionCreatedByUserId,
    technicalReviewerUserId: approval.technicalReviewerUserId || null,
    stage: approval.stageCode,
  });
}

function ApprovalDetail({
  approval,
  decisionBlockedReason,
  onDecision,
}: {
  approval: ApprovalRecord;
  decisionBlockedReason: string | null;
  onDecision: (approval: ApprovalRecord, decision: "approved" | "rejected") => void;
}) {
  return (
    <section className="panel approval-detail">
      <div className="approval-detail-heading"><div><span className="record-code">{approval.quoteNo || approval.quoteId}</span><h2>{approval.company}</h2><p>{approval.kind} · 由 {approval.submittedBy} 提交</p></div><StatusPill>{approval.priority === "高" ? "高" : "待处理"}</StatusPill></div>
      <div className="approval-amount"><div><span>本次审批金额</span><strong>{approval.amount}</strong></div><dl><div><dt>规则原价</dt><dd>{approval.amount}</dd></div><div><dt>商务调整</dt><dd>¥0</dd></div><div><dt>规则版本</dt><dd>OH-CURRENT-1.0</dd></div></dl></div>
      <div className="approval-checks"><h3>提交检查</h3>{["服务范围已由经办人确认","费用由服务端计价规则生成","金额与价格快照校验一致","审批决定将写入审计日志"].map((item) => <div key={item}><AppIcon name="check" /><span>{item}</span></div>)}</div>
      {decisionBlockedReason && <div className="form-error" role="note">{decisionBlockedReason}</div>}
      <div className="approval-actions"><button className="button button-secondary" disabled={Boolean(decisionBlockedReason)} onClick={() => onDecision(approval, "rejected")}>退回修改</button><button className="button button-primary" disabled={Boolean(decisionBlockedReason)} onClick={() => onDecision(approval, "approved")}>通过{approval.kind}</button></div>
    </section>
  );
}

function ApprovalsView({
  snapshot,
  selectedApprovalId,
  onSelectApproval,
  onDecision,
  user,
}: {
  snapshot: ConsoleSnapshot;
  selectedApprovalId: string;
  onSelectApproval: (approvalId: string) => void;
  onDecision: (approval: ApprovalRecord, decision: "approved" | "rejected") => void;
  user: SessionUser;
}) {
  const [stage, setStage] = useState<"全部" | "技术审核" | "商务审批">("全部");
  const approvals = snapshot.approvals.filter(
    (approval) => stage === "全部" || approval.kind === stage,
  );
  const selected = approvals.find((item) => item.id === selectedApprovalId) ?? approvals[0];
  return (
    <>
      <PageHeading eyebrow="业务工作台 / 审批" title="审批中心" description="在同一视图中核对范围、金额、规则版本和提交风险。" />
      {selected ? (
        <div className="approval-layout">
          <section className="panel approval-queue"><div className="list-toolbar"><div className="segmented-control" aria-label="审批类型筛选">{(["全部", "技术审核", "商务审批"] as const).map((item) => <button className={stage === item ? "active" : ""} disabled={item !== "全部" && !snapshot.approvals.some((approval) => approval.kind === item)} key={item} onClick={() => setStage(item)}>{item === "全部" ? "待我处理" : item}</button>)}</div></div><div className="approval-queue-list">{approvals.map((approval) => <button aria-pressed={selected.id === approval.id} className={selected.id === approval.id ? "active" : ""} key={approval.id} onClick={() => onSelectApproval(approval.id)}><span><b>{approval.company}</b><small>{approval.kind} · {approval.amount}</small></span><span><b>{approval.priority}</b><small>{approval.submittedAt}</small></span></button>)}</div></section>
          <ApprovalDetail approval={selected} decisionBlockedReason={approvalDecisionBlockReason(user, selected)} onDecision={onDecision} />
        </div>
      ) : <section className="panel"><EmptyState title="暂无待审批事项" description="技术或商务审批提交后会显示在这里。" /></section>}
    </>
  );
}
function UsersAdminView({
  snapshot,
  onAdd,
  onToggle,
}: {
  snapshot: ConsoleSnapshot;
  onAdd: () => void;
  onToggle: (user: UserRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<"全部角色" | UserRecord["role"]>("全部角色");
  const users = snapshot.users.filter((user) => {
    const matchesRole = role === "全部角色" || user.role === role;
    const matchesSearch = [user.name, user.email, user.department]
      .join(" ")
      .toLocaleLowerCase("zh-CN")
      .includes(search.trim().toLocaleLowerCase("zh-CN"));
    return matchesRole && matchesSearch;
  });
  return (
    <>
      <PageHeading
        eyebrow="管理后台 / 组织权限"
        title="用户与角色"
        description="成员身份与业务授权分开管理，权限变更将进入审计记录。"
        actions={
          <button className="button button-primary" onClick={onAdd}>
            <AppIcon name="plus" />
            创建成员
          </button>
        }
      />
      <section className="admin-summary-line" aria-label="组织概览">
        <div>
          <span>企业成员</span>
          <strong>{snapshot.users.length}</strong>
        </div>
        <div>
          <span>活跃账号</span>
          <strong>{snapshot.users.filter((user) => user.status === "正常").length}</strong>
        </div>
        <div>
          <span>管理员</span>
          <strong>{snapshot.users.filter((user) => user.role === "系统管理员").length}</strong>
        </div>
        <div>
          <span>已停用</span>
          <strong>{snapshot.users.filter((user) => user.status === "已停用").length}</strong>
        </div>
      </section>
      <section className="panel list-panel">
        <div className="list-toolbar">
          <label className="search-control">
            <AppIcon name="search" />
            <span className="sr-only">搜索成员</span>
            <input onChange={(event) => setSearch(event.target.value)} placeholder="搜索姓名、邮箱或部门" value={search} />
          </label>
          <select aria-label="角色筛选" className="button button-secondary" onChange={(event) => setRole(event.target.value as typeof role)} value={role}><option>全部角色</option><option>业务员</option><option>技术审核人</option><option>商务审批人</option><option>系统管理员</option></select>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>部门</th>
                <th>角色</th>
                <th>账号状态</th>
                <th>账号更新时间</th>
                <th>
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td data-label="成员">
                    <span className="user-cell">
                      <span className="table-avatar">{user.name[0]}</span>
                      <span>
                        <strong>{user.name}</strong>
                        <small>{user.email}</small>
                      </span>
                    </span>
                  </td>
                  <td data-label="部门">{user.department}</td>
                  <td data-label="角色">
                    <span className="role-label">{user.role}</span>
                  </td>
                  <td data-label="账号状态">
                    <StatusPill>{user.status}</StatusPill>
                  </td>
                  <td data-label="账号更新时间">{user.lastActive}</td>
                  <td>
                    <button className="text-button" onClick={() => onToggle(user)}>
                      {user.status === "正常" ? "停用" : "启用"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!users.length && <EmptyState title="没有匹配成员" description="调整姓名、邮箱或角色筛选后重试。" />}
      </section>
    </>
  );
}

function RulesAdminView({ snapshot }: { snapshot: ConsoleSnapshot }) {
  return (
    <>
      <PageHeading
        eyebrow="管理后台 / 计价治理"
        title="计价规则"
        description="价格规则只由确定性引擎执行；发布后形成只读版本快照。"
        actions={<StatusPill>已启用</StatusPill>}
      />

      <section className="rule-version-header">
        <div>
          <span className="section-kicker">当前已发布</span>
          <h2>职业卫生报价规则 OH-CURRENT-1.0</h2>
          <p>服务端只读规则 · {snapshot.priceRules.length} 组关键费用摘要</p>
        </div>
        <div className="rule-version-state">
          <StatusPill>已启用</StatusPill>
          <span>计算校验正常</span>
        </div>
      </section>

      <div className="configuration-alert">
        <AppIcon name="shield" />
        <div>
          <strong>正式出价门禁已启用</strong>
          <p>
            税率、最低报价、折扣权限与舍入方式必须完整配置，缺失时阻止提交审批。
          </p>
        </div>
      </div>

      <section className="panel list-panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>规则名称</th>
                <th>规则类型</th>
                <th>触发依据</th>
                <th>配置值</th>
                <th>状态</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.priceRules.map((rule) => (
                <tr key={rule.id}>
                  <td data-label="规则名称">
                    <strong>{rule.name}</strong>
                    <small>{rule.id}</small>
                  </td>
                  <td data-label="规则类型">{rule.ruleType}</td>
                  <td data-label="触发依据">{rule.basis}</td>
                  <td data-label="配置值" className="numeric-cell">
                    {rule.value}
                  </td>
                  <td data-label="状态">
                    <StatusPill>{rule.status}</StatusPill>
                  </td>
                  <td data-label="更新时间">{rule.updatedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function SettingsAdminView({
  aiStatus,
  settings,
}: {
  aiStatus: AiServiceStatus | null;
  settings: Record<string, boolean>;
}) {
  const aiConfigured = aiStatus?.configured === true;
  const aiProviderName =
    aiStatus?.provider === "deepseek" ? "DeepSeek" : "OpenAI";
  const settingGroups = [
    {
      title: "报价与审批",
      description: "控制报价提交、审批与文件出具的默认行为。",
      items: [
        {
          key: "requireTechnicalReview",
          label: "强制技术审核",
          detail: "所有报价在商务审批前必须由技术负责人确认范围。",
        },
        {
          key: "invalidateApproval",
          label: "变更后审批自动失效",
          detail: "范围或金额发生变化时，自动生成新版本并重新审批。",
        },
      ],
    },
    {
      title: "智能体边界",
      description: aiConfigured
        ? `${aiProviderName} 草拟接口已连接（${aiStatus.model || "模型由环境变量指定"}），价格和审批门禁仍由服务端执行。`
        : "AI 草拟接口尚未配置；手工报价、审批和正式文件仍可正常使用。",
      items: [
        {
          key: "showSources",
          label: "知识来源追溯",
          detail: "AI 草稿记录实际采用的已发布知识，未找到来源时给出提示。",
        },
        {
          key: "manualConfirmation",
          label: "AI 草稿必须人工确认",
          detail: "AI 只能填草稿；未经人工确认的范围不能进入正式审批和签发。",
        },
      ],
    },
  ];

  return (
    <>
      <PageHeading
        eyebrow="管理后台 / 系统"
        title="系统策略与接入边界"
        description="审批、计价和 AI 草拟边界均由服务端执行，密钥只允许通过服务器环境变量配置。"
        actions={<StatusPill>{aiConfigured ? "AI 已连接" : "AI 未配置"}</StatusPill>}
      />
      <div className="settings-layout">
        {settingGroups.map((group) => (
          <section className="panel settings-group" key={group.title}>
            <div className="settings-group-heading">
              <h2>{group.title}</h2>
              <p>{group.description}</p>
            </div>
            <div className="settings-list">
              {group.items.map((item) => (
                <div className="setting-row" key={item.key}>
                  <div>
                    <strong>{item.label}</strong>
                    <p>{item.detail}</p>
                  </div>
                  <button
                    aria-checked={settings[item.key]}
                    aria-label={`${item.label}：${settings[item.key] ? "已开启" : "已关闭"}`}
                    className={`switch ${settings[item.key] ? "active" : ""}`}
                    disabled
                    role="switch"
                  >
                    <span />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))}
        <aside className="settings-note">
          <AppIcon name={aiConfigured ? "check" : "shield"} />
          <div>
            <strong>{aiConfigured ? "AI 草拟可以使用" : "当前 AI 接口尚未配置"}</strong>
            <p>
              {aiConfigured
                ? `服务商：${aiProviderName}；连接方式：${aiStatus.baseUrlMode === "custom" ? "自定义 HTTPS 接口" : `${aiProviderName} 官方接口`}。模型不接收也不返回可直接落账的价格。`
                : "在服务器配置 AI_PROVIDER、DEEPSEEK_API_KEY、DEEPSEEK_MODEL 和 DEEPSEEK_BASE_URL 后即可启用；未配置时不会影响确定性计价、角色审批和审计留痕。"}
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}

function AuditAdminView({ snapshot }: { snapshot: ConsoleSnapshot }) {
  const [search, setSearch] = useState("");
  const audits = snapshot.audits.filter((audit) =>
    [audit.actor, audit.action, audit.target, audit.requestId]
      .join(" ")
      .toLocaleLowerCase("zh-CN")
      .includes(search.trim().toLocaleLowerCase("zh-CN")),
  );

  function exportCsv() {
    const escapeCell = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const rows = [
      ["发生时间", "操作人", "业务动作", "对象", "结果", "请求ID"],
      ...audits.map((audit) => [
        audit.occurredAt,
        audit.actor,
        audit.action,
        audit.target,
        audit.result,
        audit.requestId,
      ]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(escapeCell).join(",")).join("\r\n")}`;
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `中京智价-审计日志-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <PageHeading
        eyebrow="管理后台 / 安全审计"
        title="审计日志"
        description="只读查看关键业务动作、阻断结果和请求追踪标识。"
        actions={
          <button className="button button-secondary" disabled={!audits.length} onClick={exportCsv}>
            <AppIcon name="download" />
            导出记录
          </button>
        }
      />
      <section className="panel list-panel">
        <div className="list-toolbar">
          <label className="search-control">
            <AppIcon name="search" />
            <span className="sr-only">搜索审计日志</span>
            <input onChange={(event) => setSearch(event.target.value)} placeholder="搜索人员、动作、对象或请求 ID" value={search} />
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>发生时间</th>
                <th>操作人</th>
                <th>业务动作</th>
                <th>对象</th>
                <th>结果</th>
                <th>请求 ID</th>
              </tr>
            </thead>
            <tbody>
              {audits.map((audit) => (
                <tr key={audit.id}>
                  <td data-label="发生时间">{audit.occurredAt}</td>
                  <td data-label="操作人">{audit.actor}</td>
                  <td data-label="业务动作">
                    <strong>{audit.action}</strong>
                  </td>
                  <td data-label="对象">{audit.target}</td>
                  <td data-label="结果">
                    <StatusPill>{audit.result}</StatusPill>
                  </td>
                  <td data-label="请求 ID">
                    <code>{audit.requestId}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!audits.length && <EmptyState title="没有匹配日志" description="调整搜索词或执行一项业务操作后再查看。" />}
      </section>
    </>
  );
}

export default function Home() {
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [startupError, setStartupError] = useState("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("business");
  const [businessView, setBusinessView] = useState<BusinessView>("assistant");
  const [adminView, setAdminView] = useState<AdminView>("users");
  const [snapshot, setSnapshot] = useState<ConsoleSnapshot>(emptySnapshot);
  const [query, setQuery] = useState("");
  const [selectedQuoteId, setSelectedQuoteId] = useState("");
  const [selectedApprovalId, setSelectedApprovalId] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notice, setNotice] = useState("");
  const [aiStatus, setAiStatus] = useState<AiServiceStatus | null>(null);
  const [settings] = useState<Record<string, boolean>>({
    requireTechnicalReview: true,
    invalidateApproval: true,
    showSources: true,
    manualConfirmation: true,
  });

  const activeTitle = workspaceMode === "business" ? businessTitles[businessView] : adminTitles[adminView];
  const activeNavigation = useMemo(
    () =>
      workspaceMode === "business"
        ? businessNavigation
            .filter((item) => item.id !== "assistant" || sessionUser?.role === "sales")
            .map((item) => ({
              ...item,
              count:
                item.id === "quotes"
                  ? snapshot.quotes.length
                  : item.id === "approvals"
                    ? snapshot.approvals.length
                    : undefined,
            }))
        : adminNavigation,
    [sessionUser?.role, snapshot.approvals.length, snapshot.quotes.length, workspaceMode],
  );
  const anyDialogOpen =
    knowledgeOpen ||
    templateOpen ||
    userOpen ||
    passwordOpen;
  const roleName = sessionUser
    ? ({ sales: "业务员", technical_reviewer: "技术审核人", commercial_approver: "商务审批人", admin: "系统管理员" } as const)[sessionUser.role]
    : "";

  function installSnapshot(next: ConsoleSnapshot) {
    setSnapshot(next);
    setSelectedQuoteId((current) => next.quotes.some((item) => item.id === current) ? current : next.quotes[0]?.id || "");
    setSelectedApprovalId((current) => next.approvals.some((item) => item.id === current) ? current : next.approvals[0]?.id || "");
  }

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      try {
        const health = await getSystemHealth();
        if (cancelled) return;
        if (!health.initialized) {
          setNeedsSetup(true);
          return;
        }
        const session = await getSession();
        if (cancelled) return;
        if (session.authenticated && session.user) {
          const next = await loadConsoleSnapshot(session.user);
          if (cancelled) return;
          setSessionUser(session.user);
          setBusinessView(session.user.role === "sales" ? "assistant" : "overview");
          installSnapshot(next);
        }
      } catch (cause) {
        if (!cancelled) setStartupError(cause instanceof Error ? cause.message : "系统启动失败");
      } finally {
        if (!cancelled) setCheckingSession(false);
      }
    }
    void initialize();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!sessionUser) return;
    let cancelled = false;
    void getAiServiceStatus()
      .then((status) => {
        if (!cancelled) setAiStatus(status);
      })
      .catch(() => {
        if (!cancelled) setAiStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionUser]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setSidebarOpen(false);
      setProfileOpen(false);
      setKnowledgeOpen(false);
      setTemplateOpen(false);
      setUserOpen(false);
      setPasswordOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, []);

  function showNotice(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3000);
  }

  async function refreshSnapshot(user = sessionUser) {
    if (!user) return;
    setIsRefreshing(true);
    try {
      installSnapshot(await loadConsoleSnapshot(user));
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleLogin(email: string, password: string) {
    const user = await login(email, password);
    installSnapshot(await loadConsoleSnapshot(user));
    setSessionUser(user);
    setBusinessView(user.role === "sales" ? "assistant" : "overview");
  }

  async function handleSetup(user: SessionUser) {
    installSnapshot(await loadConsoleSnapshot(user));
    setNeedsSetup(false);
    setSessionUser(user);
    setBusinessView("overview");
  }

  async function handleLogout() {
    await logout();
    setProfileOpen(false);
    setPasswordOpen(false);
    setSessionUser(null);
    setAiStatus(null);
    setWorkspaceMode("business");
    setBusinessView("assistant");
    installSnapshot(emptySnapshot);
  }

  function openBusinessView(view: BusinessView) {
    setBusinessView(view);
    setSidebarOpen(false);
  }

  function openAdminView(view: AdminView) {
    setAdminView(view);
    setSidebarOpen(false);
  }

  function openNewQuote() {
    if (!sessionUser || sessionUser.role !== "sales") {
      showNotice("只有业务员可以创建报价；管理员仅负责账号与系统管理");
      return;
    }
    setWorkspaceMode("business");
    setBusinessView("assistant");
    setSidebarOpen(false);
  }

  async function handleAdvanceQuote(quote: QuoteRecord) {
    try {
      await advanceQuote(quote);
      await refreshSnapshot();
      showNotice(
        quote.statusCode === "commercial_approval"
          ? "已提交商务审批"
          : quote.statusCode === "rejected"
            ? "已创建修订版，请重新提交技术审核"
            : "已提交技术审核",
      );
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : "提交失败");
    }
  }

  async function handleDecision(approval: ApprovalRecord, decision: "approved" | "rejected") {
    const note = decision === "rejected" ? window.prompt("请输入退回原因") || "" : undefined;
    if (decision === "rejected" && !note) return;
    try {
      await decideApproval(approval, decision, note);
      await refreshSnapshot();
      showNotice(decision === "approved" ? "审批已通过" : "已退回修改");
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : "审批失败");
    }
  }

  async function handleToggleUser(user: UserRecord) {
    const nextActive = user.status !== "正常";
    if (
      !nextActive &&
      !window.confirm(`确认停用 ${user.name}？该账号的现有会话会立即失效。`)
    ) {
      return;
    }
    try {
      await setUserActive(user.id, nextActive);
      await refreshSnapshot();
      showNotice(nextActive ? "成员账号已启用" : "成员账号已停用");
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : "账号状态更新失败");
    }
  }

  async function handleExport(quote: QuoteRecord, official: boolean) {
    if (!official) {
      window.open(
        quoteExportUrl(quote.id, false),
        "_blank",
        "noopener,noreferrer",
      );
      return;
    }
    try {
      if (quote.statusCode === "approved") {
        await issueQuote(quote);
        await refreshSnapshot();
        showNotice("正式DOCX已生成并记录文件哈希");
      }
      const link = document.createElement("a");
      link.href = quoteExportUrl(quote.id, true);
      link.download = "";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : "正式出具失败");
    }
  }

  if (checkingSession) {
    return <main className="login-shell"><section className="login-story"><div className="login-brand"><span className="brand-symbol">中</span><div><strong>中京智价</strong><span>正在连接企业数据库…</span></div></div></section></main>;
  }
  if (startupError) {
    return <main className="login-shell"><section className="login-panel"><div className="login-form"><div className="login-form-heading"><span>系统状态</span><h2>暂时无法启动</h2><p>{startupError}</p></div><button className="button button-primary" onClick={() => window.location.reload()}>重新连接</button></div></section></main>;
  }
  if (needsSetup) return <SystemSetupScreen onCompleted={handleSetup} />;
  if (!sessionUser) return <LoginScreen onLogin={handleLogin} />;

  return (
    <>
      <div className={`console-shell ${sidebarOpen ? "sidebar-visible" : ""}`} inert={anyDialogOpen ? true : undefined}>
        <aside className="app-sidebar">
          <div className="sidebar-brand"><span className="brand-symbol" aria-hidden="true">中</span><div><strong>中京智价</strong><span>{workspaceMode === "business" ? "业务工作台" : "管理后台"}</span></div><button aria-label="关闭导航" className="mobile-close icon-button" onClick={() => setSidebarOpen(false)}><AppIcon name="close" /></button></div>
          <div className="workspace-switcher"><span>{workspaceMode === "business" ? "企业报价空间" : "企业管理中心"}</span><strong>广东中京检测认证</strong></div>
          <nav aria-label={workspaceMode === "business" ? "业务导航" : "管理导航"} className="sidebar-nav">
            <span className="nav-label">{workspaceMode === "business" ? "业务应用" : "管理功能"}</span>
            {activeNavigation.map((item) => {
              const active = workspaceMode === "business" ? businessView === item.id : adminView === item.id;
              return <button aria-current={active ? "page" : undefined} className={active ? "active" : ""} key={item.id} onClick={() => workspaceMode === "business" ? openBusinessView(item.id as BusinessView) : openAdminView(item.id as AdminView)}><AppIcon name={item.icon} /><span>{item.label}</span>{item.count ? <b>{item.count}</b> : null}</button>;
            })}
          </nav>
          {workspaceMode === "business" && businessView === "assistant" && sessionUser.role === "sales" && (
            <section className="sidebar-quote-context" aria-label="报价工作上下文">
              <div className="sidebar-context-heading">
                <span>最近报价</span>
                <button onClick={() => setBusinessView("quotes")}>查看全部</button>
              </div>
              <div className="sidebar-recent-quotes">
                {snapshot.quotes.slice(0, 4).map((quote) => (
                  <button
                    key={quote.id}
                    onClick={() => {
                      setSelectedQuoteId(quote.id);
                      setBusinessView("quotes");
                    }}
                  >
                    <strong>{quote.company}</strong>
                    <span>{quote.amount} · {quote.status}</span>
                  </button>
                ))}
                {!snapshot.quotes.length && <p>完成第一次对话后，报价会出现在这里。</p>}
              </div>
              <div className="sidebar-context-stats">
                <button onClick={() => setBusinessView("templates")}><strong>{snapshot.templates.length}</strong><span>可用模板</span></button>
                <button onClick={() => setBusinessView("approvals")}><strong>{snapshot.approvals.length}</strong><span>待办审批</span></button>
              </div>
            </section>
          )}
          <div className="sidebar-spacer" />
          {sessionUser.role === "admin" && (
            <button className="mode-switch-button" onClick={() => { setWorkspaceMode((current) => current === "business" ? "admin" : "business"); setSidebarOpen(false); }}><span><AppIcon name={workspaceMode === "business" ? "settings" : "arrow-left"} /></span><span><strong>{workspaceMode === "business" ? "进入管理后台" : "返回业务工作台"}</strong><small>{workspaceMode === "business" ? "规则、成员与审计" : "项目、报价与审批"}</small></span><AppIcon name="arrow-right" /></button>
          )}
          <div className="sidebar-governance"><AppIcon name="shield" /><p>规则计价 · 人工审批 · 全程留痕</p></div>
        </aside>

        <button aria-label="关闭导航遮罩" className="sidebar-scrim" onClick={() => setSidebarOpen(false)} tabIndex={sidebarOpen ? 0 : -1} />
        <div className="console-main">
          <header className="console-header">
            <div className="header-context"><button aria-label="打开导航" className="mobile-menu icon-button" onClick={() => setSidebarOpen(true)}><AppIcon name="menu" /></button><span>{workspaceMode === "business" ? "业务工作台" : "管理后台"}</span><b aria-hidden="true">/</b><strong>{activeTitle}</strong></div>
            <label className="global-search"><AppIcon name="search" /><span className="sr-only">全局搜索</span><input onChange={(event) => setQuery(event.target.value)} placeholder="搜索客户、项目或报价" value={query} /></label>
            <div className="header-actions">
              <button aria-label="刷新数据" className={`icon-button ${isRefreshing ? "is-spinning" : ""}`} disabled={isRefreshing} onClick={() => void refreshSnapshot()}><AppIcon name="refresh" /></button>
              <div className="profile-menu"><button aria-expanded={profileOpen} className="profile-trigger" onClick={() => setProfileOpen((current) => !current)}><span className="profile-avatar">{sessionUser.displayName[0]}</span><span className="profile-label"><strong>{sessionUser.displayName}</strong><small>{roleName}</small></span><AppIcon name="chevron-down" /></button>{profileOpen && <div className="profile-popover"><div><strong>{sessionUser.displayName}</strong><span>{sessionUser.email}</span></div>{sessionUser.role === "admin" && <button onClick={() => { setProfileOpen(false); setWorkspaceMode("admin"); setAdminView("users"); }}>用户与角色</button>}<button onClick={() => { setProfileOpen(false); setPasswordOpen(true); }}>修改密码</button><button onClick={() => void handleLogout()}>退出登录</button></div>}</div>
            </div>
          </header>

          <main className="console-content">
            {workspaceMode === "business" && businessView === "assistant" && sessionUser.role === "sales" && (
              <NewQuoteDialog
                embedded
                onClose={() => undefined}
                onCompleted={async (quoteId) => {
                  await refreshSnapshot();
                  setSelectedQuoteId(quoteId);
                  setBusinessView("quotes");
                  showNotice("报价草稿已创建，已进入报价管理");
                }}
                open
              />
            )}
            {workspaceMode === "business" && businessView === "overview" && <OverviewView onNavigate={openBusinessView} onNewQuote={openNewQuote} snapshot={snapshot} user={sessionUser} />}
            {workspaceMode === "business" && businessView === "projects" && <ProjectsView canCreate={sessionUser.role === "sales"} onNewQuote={openNewQuote} onOpen={(projectId) => { setSelectedQuoteId(projectId); setBusinessView("quotes"); }} snapshot={snapshot} />}
            {workspaceMode === "business" && businessView === "quotes" && <QuotesView canOperate={sessionUser.role === "sales"} onAdvance={(quote) => void handleAdvanceQuote(quote)} onExport={(quote, official) => void handleExport(quote, official)} onNewQuote={openNewQuote} onQueryChange={setQuery} onSelectQuote={setSelectedQuoteId} query={query} selectedQuoteId={selectedQuoteId} snapshot={snapshot} />}
            {workspaceMode === "business" && businessView === "knowledge" && <KnowledgeView onAdd={() => sessionUser.role === "admin" || sessionUser.role === "technical_reviewer" ? setKnowledgeOpen(true) : showNotice("只有技术审核人或管理员可以发布知识")} snapshot={snapshot} />}
            {workspaceMode === "business" && businessView === "templates" && <TemplatesView onAdd={() => sessionUser.role === "admin" ? setTemplateOpen(true) : showNotice("只有管理员可以上传模板")} snapshot={snapshot} />}
            {workspaceMode === "business" && businessView === "approvals" && <ApprovalsView onDecision={(approval, decision) => void handleDecision(approval, decision)} onSelectApproval={setSelectedApprovalId} selectedApprovalId={selectedApprovalId} snapshot={snapshot} user={sessionUser} />}
            {workspaceMode === "admin" && adminView === "users" && <UsersAdminView onAdd={() => setUserOpen(true)} onToggle={(user) => void handleToggleUser(user)} snapshot={snapshot} />}
            {workspaceMode === "admin" && adminView === "rules" && <RulesAdminView snapshot={snapshot} />}
            {workspaceMode === "admin" && adminView === "settings" && <SettingsAdminView aiStatus={aiStatus} settings={settings} />}
            {workspaceMode === "admin" && adminView === "audit" && <AuditAdminView snapshot={snapshot} />}
          </main>
        </div>
      </div>

      <KnowledgeDialog allowAutomaticImport={sessionUser.role === "admin"} onClose={() => setKnowledgeOpen(false)} onCompleted={async () => { setKnowledgeOpen(false); await refreshSnapshot(); showNotice("知识已入库并发布"); }} open={knowledgeOpen} />
      <TemplateDialog onClose={() => setTemplateOpen(false)} onCompleted={async () => { setTemplateOpen(false); await refreshSnapshot(); showNotice("模板已保存"); }} open={templateOpen} />
      <UserDialog onClose={() => setUserOpen(false)} onCompleted={async () => { setUserOpen(false); await refreshSnapshot(); showNotice("企业成员已创建"); }} open={userOpen} />
      <ChangePasswordDialog
        onClose={() => setPasswordOpen(false)}
        onCompleted={() => {
          setPasswordOpen(false);
          setSessionUser(null);
          setWorkspaceMode("business");
          installSnapshot(emptySnapshot);
          showNotice("密码已更新，请使用新密码重新登录");
        }}
        open={passwordOpen}
        userId={sessionUser.id}
      />
      {notice && <div aria-live="polite" className="toast" role="status"><AppIcon name="check" />{notice}</div>}
    </>
  );
}
