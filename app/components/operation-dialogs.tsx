"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon";
import {
  bootstrapAdmin,
  changeOwnPassword,
  createKnowledge,
  createOccupationalHealthQuote,
  createTemplate,
  createUser,
  draftOccupationalHealthQuote,
  researchCompany,
  uploadFile,
  type AiConversationMessage,
  type AiQuoteSource,
  type CompanyResearchResult,
  type SessionUser,
  type UserRoleCode,
} from "./system-client";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请稍后重试";
}

function formatYuan(amountFen: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: amountFen % 100 === 0 ? 0 : 2,
  }).format(amountFen / 100);
}

function amountFenMentionedIn(text: string): number | null {
  if (!/(报价|预算|金额|价格|目标价)/.test(text)) return null;
  const matches = [
    ...text.matchAll(/(\d+(?:\.\d+)?)\s*(万元|万|元)/g),
  ];
  const match = matches.at(-1);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const yuan = match[2] === "元" ? value : value * 10_000;
  const amountFen = Math.round(yuan * 100);
  return Number.isSafeInteger(amountFen) ? amountFen : null;
}

function DialogShell({
  open,
  title,
  eyebrow,
  description,
  onClose,
  children,
  wide = false,
  embedded = false,
}: {
  open: boolean;
  title: string;
  eyebrow: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  embedded?: boolean;
}) {
  if (!open) return null;
  if (embedded) {
    return (
      <section aria-labelledby={`${eyebrow}-title`} className="quote-agent-workspace">
        <div className="quote-agent-workspace-heading">
          <div>
            <span className="section-kicker">{eyebrow}</span>
            <h1 id={`${eyebrow}-title`}>{title}</h1>
            <p>{description}</p>
          </div>
          <div className="quote-agent-workspace-state">
            <span />
            AI报价顾问在线
          </div>
        </div>
        {children}
      </section>
    );
  }
  return (
    <div className="dialog-backdrop" role="presentation">
      <section aria-labelledby={`${eyebrow}-title`} aria-modal="true" className={`dialog${wide ? " dialog-wide" : ""}`} role="dialog">
        <div className="dialog-heading">
          <div>
            <span className="section-kicker">{eyebrow}</span>
            <h2 id={`${eyebrow}-title`}>{title}</h2>
            <p>{description}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <AppIcon name="close" />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function NewQuoteDialog({
  open,
  onClose,
  onCompleted,
  embedded = false,
}: {
  open: boolean;
  onClose: () => void;
  onCompleted: (quoteId: string) => void | Promise<void>;
  embedded?: boolean;
}) {
  const firstFieldRef = useRef<HTMLTextAreaElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [projectAddress, setProjectAddress] = useState("");
  const [requirements, setRequirements] = useState("");
  const [expertReviewMode, setExpertReviewMode] = useState<"required" | "conditional" | "not_required">("conditional");
  const [targetAmountYuan, setTargetAmountYuan] = useState("");
  const [pricingAdjustmentReason, setPricingAdjustmentReason] = useState("客户确认的本项目目标报价");
  const [scopeConfirmed, setScopeConfirmed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sourceUploadId, setSourceUploadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiConversationMessage[]>([]);
  const [composer, setComposer] = useState("");
  const [missingQuestions, setMissingQuestions] = useState<string[]>([]);
  const [aiFacts, setAiFacts] = useState<{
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
    confirmedFacts: Array<{ statement: string; sourceIds: string[] }>;
    missingQuestions: string[];
    sources: AiQuoteSource[];
  }>({
    workplaceSummary: null,
    hazardFactors: [],
    employeeCount: null,
    scopeItems: [],
    deliverables: [],
    schedule: [],
    assumptions: [],
    exclusions: [],
    confirmedFacts: [],
    missingQuestions: [],
    sources: [],
  });
  const [ruleBaseTotalFen, setRuleBaseTotalFen] = useState<number | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [companyResearch, setCompanyResearch] = useState<CompanyResearchResult | null>(null);
  const [researching, setResearching] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) firstFieldRef.current?.focus();
  }, [open]);

  async function runCompanyResearch(name: string) {
    const normalized = name.trim();
    if (normalized.length < 2) return;
    setResearching(true);
    try {
      setCompanyResearch(await researchCompany(normalized));
    } catch (cause) {
      setCompanyResearch({
        status: "failed",
        provider: null,
        query: normalized,
        sources: [],
        requiresHumanConfirmation: true,
        message: messageOf(cause),
      });
    } finally {
      setResearching(false);
    }
  }

  async function generateAiDraft() {
    const prompt = composer.trim();
    if (prompt.length < 5) {
      setError("请至少说明客户、目标价格或本轮需要补充的事实");
      return;
    }
    setAiDrafting(true);
    setError("");
    try {
      let effectiveUploadId = sourceUploadId;
      if (file && !effectiveUploadId) {
        setUploading(true);
        const upload = await uploadFile(file);
        effectiveUploadId = upload.id;
        setSourceUploadId(upload.id);
        if (upload.extractionStatus !== "succeeded") {
          setError(upload.extractionError || "文件已保存，但内容暂时无法自动读取");
        }
      }

      const userMessages = [...messages, { role: "user" as const, content: prompt }];
      const combinedRequirements = userMessages
        .filter((item) => item.role === "user")
        .map((item) => item.content)
        .join("\n");
      const result = await draftOccupationalHealthQuote({
        requirements: combinedRequirements,
        messages: userMessages,
        sourceUploadIds: effectiveUploadId ? [effectiveUploadId] : [],
      });
      const draftFacts = result.draft.facts;
      const resolvedCustomerName = result.draft.customerName || customerName;
      const resolvedProjectAddress = result.draft.projectAddress || projectAddress;
      const mentionedAmountFen =
        draftFacts.customerTargetAmountFen ??
        amountFenMentionedIn(combinedRequirements);
      if (resolvedCustomerName) setCustomerName(resolvedCustomerName);
      if (resolvedProjectAddress) setProjectAddress(resolvedProjectAddress);
      if (mentionedAmountFen) setTargetAmountYuan(String(mentionedAmountFen / 100));
      setRequirements(draftFacts.requirements || combinedRequirements);
      setExpertReviewMode(draftFacts.expertReviewMode);
      setScopeConfirmed(false);
      setRuleBaseTotalFen(
        result.pricing.ruleBaseTotalAmountFen ?? result.pricing.totalAmountFen,
      );
      setMissingQuestions(draftFacts.missingQuestions ?? []);
      setAiFacts({
        workplaceSummary: draftFacts.workplaceSummary,
        hazardFactors: draftFacts.hazardFactors,
        employeeCount: draftFacts.employeeCount,
        scopeItems: draftFacts.scopeItems ?? [],
        deliverables: draftFacts.deliverables ?? [],
        schedule: draftFacts.schedule ?? [],
        assumptions: draftFacts.assumptions ?? [],
        exclusions: draftFacts.exclusions ?? [],
        confirmedFacts: draftFacts.confirmedFacts ?? [],
        missingQuestions: draftFacts.missingQuestions ?? [],
        sources: draftFacts.sources ?? [],
      });
      setAiWarnings(result.warnings ?? []);

      const amountCopy = mentionedAmountFen
        ? `，目标报价为 ${formatYuan(mentionedAmountFen)}`
        : `。当前规则基准为 ${formatYuan(result.pricing.totalAmountFen)}，还需要你确认本项目目标价`;
      const questionCopy = draftFacts.missingQuestions?.length
        ? `。还需要确认：${draftFacts.missingQuestions.join("；")}`
        : "。关键资料已整理，请检查下方确认卡。";
      const assistantMessage = `已整理${resolvedCustomerName ? `“${resolvedCustomerName}”` : "本项目"}${amountCopy}${questionCopy}`;
      setMessages([
        ...userMessages,
        { role: "assistant", content: assistantMessage },
      ]);
      setComposer("");
      if (resolvedCustomerName && companyResearch?.query !== resolvedCustomerName) {
        void runCompanyResearch(resolvedCustomerName);
      }
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setAiDrafting(false);
      setUploading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedAmountYuan = Number(
      targetAmountYuan.replace(/[,\s￥¥]/g, ""),
    );
    if (!Number.isFinite(normalizedAmountYuan) || normalizedAmountYuan <= 0) {
      setError("请确认本项目的目标报价金额");
      return;
    }
    if (!scopeConfirmed) {
      setError("请先通过交流补齐信息，并确认不存在待填业务项");
      return;
    }
    if (missingQuestions.length > 0) {
      setError("请先在上方逐项回答AI提出的问题，未决问题清零后才能创建报价");
      return;
    }
    if (
      aiFacts.scopeItems.length === 0 ||
      aiFacts.deliverables.length === 0 ||
      aiFacts.schedule.length === 0 ||
      aiFacts.assumptions.length === 0 ||
      aiFacts.exclusions.length === 0
    ) {
      setError("AI尚未形成完整的服务范围、交付成果、进度、报价前提和排除项，请继续交流");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const quote = await createOccupationalHealthQuote({
        customerName,
        projectAddress,
        requirements,
        expertReviewMode,
        targetTotalAmountFen: Math.round(normalizedAmountYuan * 100),
        pricingAdjustmentReason,
        scopeConfirmed,
        file,
        sourceUploadId,
        aiFacts: {
          ...aiFacts,
          warnings: aiWarnings,
          conversation: messages,
          companyResearch,
        },
      });
      await onCompleted(quote.id);
      setCustomerName("");
      setProjectAddress("");
      setRequirements("");
      setExpertReviewMode("conditional");
      setTargetAmountYuan("");
      setPricingAdjustmentReason("客户确认的本项目目标报价");
      setScopeConfirmed(false);
      setFile(null);
      setSourceUploadId(null);
      setMessages([]);
      setComposer("");
      setMissingQuestions([]);
      setAiFacts({
        workplaceSummary: null,
        hazardFactors: [],
        employeeCount: null,
        scopeItems: [],
        deliverables: [],
        schedule: [],
        assumptions: [],
        exclusions: [],
        confirmedFacts: [],
        missingQuestions: [],
        sources: [],
      });
      setRuleBaseTotalFen(null);
      setAiWarnings([]);
      setCompanyResearch(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell
      description="先交流，再核验公开信息和客户资料；所有业务事实确认后才生成正式报价。"
      eyebrow="AI报价顾问"
      onClose={onClose}
      open={open}
      title="和AI一起完成报价"
      wide
      embedded={embedded}
    >
      <form className="quote-agent-form" onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <section className="quote-agent-chat" aria-label="报价交流">
          <div className="quote-agent-message assistant">
            <span className="quote-agent-avatar"><AppIcon name="activity" /></span>
            <div>
              <strong>告诉我客户、项目和目标价格</strong>
              <p>例如：“给斯拓恩（广州）新能源有限公司做职业卫生现状评价，目标报价20万元”。我会读取资料、核验企业公开信息，并继续追问缺失项。</p>
            </div>
          </div>
          {messages.map((message, index) => (
            <div className={`quote-agent-message ${message.role}`} key={`${message.role}-${index}`}>
              <span className="quote-agent-avatar">
                {message.role === "assistant" ? <AppIcon name="activity" /> : "我"}
              </span>
              <p>{message.content}</p>
            </div>
          ))}
          <div className="quote-agent-composer">
            <textarea
              aria-label="继续说明报价需求"
              onChange={(event) => setComposer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void generateAiDraft();
                }
              }}
              placeholder={messages.length ? "继续回答问题或提出修改，例如：项目地址在南沙，删除专家评审…" : "输入客户名称、服务内容和目标价格…"}
              ref={firstFieldRef}
              rows={3}
              value={composer}
            />
            <div className="quote-agent-composer-actions">
              <span>{file ? `${file.name}${sourceUploadId ? " · 已读取" : " · 待读取"}` : "Enter发送，Shift+Enter换行"}</span>
              <label className="button button-secondary quote-agent-upload">
                <AppIcon name="file" />
                {file ? "更换资料" : "上传资料"}
                <input
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.txt,.md,.csv"
                  hidden
                  onChange={(event) => {
                    setFile(event.target.files?.[0] || null);
                    setSourceUploadId(null);
                  }}
                  type="file"
                />
              </label>
              <button
                className="button button-primary"
                disabled={aiDrafting || uploading}
                onClick={() => void generateAiDraft()}
                type="button"
              >
                {uploading ? "正在读取资料…" : aiDrafting ? "正在整理…" : "发送"}
                <AppIcon name="arrow-right" />
              </button>
            </div>
          </div>
        </section>

        <section className="quote-confirmation-card">
          <div className="quote-confirmation-heading">
            <div>
              <span className="section-kicker">结构化确认</span>
              <h3>AI整理结果</h3>
              <p>这里是报价和后续合同共同使用的唯一事实来源。</p>
            </div>
            <button
              className="button button-secondary"
              disabled={!customerName.trim() || researching}
              onClick={() => void runCompanyResearch(customerName)}
              type="button"
            >
              {researching ? "正在查询…" : "核验企业公开信息"}
            </button>
          </div>
          <div className="field-row">
            <label className="field">
              <span>客户全称 *</span>
              <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="由AI识别或在此修正" required />
            </label>
            <label className="field">
              <span>项目地址 *</span>
              <input value={projectAddress} onChange={(event) => setProjectAddress(event.target.value)} placeholder="请确认项目地址，不默认等同注册地址" required />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>本项目目标报价（元） *</span>
              <input
                inputMode="decimal"
                min="0.01"
                onChange={(event) => setTargetAmountYuan(event.target.value)}
                placeholder="例如：200000"
                step="0.01"
                type="number"
                value={targetAmountYuan}
                required
              />
              {ruleBaseTotalFen !== null && (
                <small>规则基准 {formatYuan(ruleBaseTotalFen)}；最终以本项目确认金额为准。</small>
              )}
            </label>
            <label className="field">
              <span>专家评审口径</span>
              <select value={expertReviewMode} onChange={(event) => setExpertReviewMode(event.target.value as typeof expertReviewMode)}>
                <option value="conditional">按实际发生</option>
                <option value="required">确定需要</option>
                <option value="not_required">确定不需要</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>价格确认依据 *</span>
            <input
              onChange={(event) => setPricingAdjustmentReason(event.target.value)}
              placeholder="例如：客户预算确认、现场工作量增项、商务谈判结果"
              value={pricingAdjustmentReason}
              required
            />
          </label>
          <label className="field">
            <span>交流整理摘要</span>
            <textarea onChange={(event) => setRequirements(event.target.value)} placeholder="AI会把对话结论持续整理到这里" rows={3} value={requirements} />
          </label>
          {(aiFacts.workplaceSummary || aiFacts.hazardFactors.length > 0 || aiFacts.employeeCount !== null) && (
            <div className="captured-facts">
              {aiFacts.workplaceSummary && <span>现场：{aiFacts.workplaceSummary}</span>}
              {aiFacts.employeeCount !== null && <span>人数：{aiFacts.employeeCount}</span>}
              {aiFacts.hazardFactors.map((factor) => <span key={factor}>危害因素：{factor}</span>)}
            </div>
          )}
          <div className="quote-plan-grid">
            <label className="field quote-plan-card">
              <span>本项目服务范围 *</span>
              <textarea
                onChange={(event) =>
                  setAiFacts((current) => ({
                    ...current,
                    scopeItems: event.target.value
                      .split("\n")
                      .map((item) => item.trim())
                      .filter(Boolean),
                  }))
                }
                placeholder="AI会根据交流生成，每行一项；你也可以直接修正"
                rows={Math.max(4, aiFacts.scopeItems.length)}
                value={aiFacts.scopeItems.join("\n")}
              />
            </label>
            <section className="quote-plan-card">
              <strong>交付成果 *</strong>
              {aiFacts.deliverables.length ? (
                <ol>
                  {aiFacts.deliverables.map((item) => (
                    <li key={`${item.name}-${item.quantity}`}>
                      <b>{item.name}</b>
                      <span>{item.description}</span>
                      <small>{item.quantity} · 验收：{item.acceptanceCriteria}</small>
                    </li>
                  ))}
                </ol>
              ) : <p>请继续交流，明确成果名称、数量和验收条件。</p>}
            </section>
            <section className="quote-plan-card">
              <strong>实施进度 *</strong>
              {aiFacts.schedule.length ? (
                <ol>
                  {aiFacts.schedule.map((item) => (
                    <li key={`${item.stage}-${item.duration}`}>
                      <b>{item.stage} · {item.duration}</b>
                      <span>{item.milestone}</span>
                      <small>责任方：{item.responsible}</small>
                    </li>
                  ))}
                </ol>
              ) : <p>请继续交流，明确阶段、周期、完成标志和责任方。</p>}
            </section>
            <section className="quote-plan-card">
              <strong>报价前提与不包含事项</strong>
              <p>{aiFacts.assumptions.length ? `前提：${aiFacts.assumptions.join("；")}` : "尚未形成报价前提。"}</p>
              <p>{aiFacts.exclusions.length ? `不包含：${aiFacts.exclusions.join("；")}` : "尚未形成排除项。"}</p>
            </section>
          </div>
          {aiWarnings.length > 0 && (
            <div className="quote-ai-warnings" role="status">
              <strong>AI核验提示</strong>
              <ul>{aiWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            </div>
          )}
          {missingQuestions.length > 0 && (
            <div className="quote-open-questions" role="status">
              <strong>生成正式文件前还需在上方交流确认</strong>
              <ul>{missingQuestions.map((question) => <li key={question}>{question}</li>)}</ul>
            </div>
          )}
          {companyResearch && (
            <div className="company-research-result">
              <div>
                <strong>企业公开信息核验</strong>
                <span>{companyResearch.message}</span>
              </div>
              {companyResearch.sources.length > 0 && (
                <ul>
                  {companyResearch.sources.map((source) => (
                    <li key={source.url}>
                      <a href={source.url} rel="noreferrer" target="_blank">{source.title}</a>
                      <p>{source.snippet}</p>
                      <span>待人工确认</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <label className="check-field">
            <input
              type="checkbox"
              checked={scopeConfirmed}
              disabled={
                missingQuestions.length > 0 ||
                aiFacts.scopeItems.length === 0 ||
                aiFacts.deliverables.length === 0 ||
                aiFacts.schedule.length === 0 ||
                aiFacts.assumptions.length === 0 ||
                aiFacts.exclusions.length === 0
              }
              onChange={(event) => setScopeConfirmed(event.target.checked)}
            />
            <span>我已确认客户主体、项目地址、服务范围、目标价格和交付口径，不存在待填业务项</span>
          </label>
        </section>
        <div className="dialog-actions">
          {!embedded && <button className="button button-secondary" onClick={onClose} type="button">取消</button>}
          <button className="button button-primary" disabled={submitting} type="submit">
            {submitting ? "正在创建…" : "确认并创建项目报价"}
            <AppIcon name="arrow-right" />
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

export function KnowledgeDialog({
  open,
  allowAutomaticImport,
  onClose,
  onCompleted,
}: {
  open: boolean;
  allowAutomaticImport: boolean;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("服务标准");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim() && !file) {
      setError("请填写知识摘要或选择原始文件");
      return;
    }
    if (!content.trim() && file && !allowAutomaticImport) {
      setError("技术审核人可上传附件，但自动解析整篇内容入库需要管理员操作；请先填写知识摘要");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await createKnowledge({ title, category, content, file });
      await onCompleted();
      setTitle("");
      setContent("");
      setFile(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell description="上传的原始文件会保留哈希、上传人和版本记录；管理员可直接把PDF、Word或文本解析入库。" eyebrow="知识治理" onClose={onClose} open={open} title="添加企业知识">
      <form onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field"><span>标题 *</span><input value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
        <label className="field"><span>分类</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option>服务标准</option><option>技术知识</option><option>商务口径</option><option>交付规范</option></select></label>
        <label className="field"><span>知识摘要</span><textarea rows={5} value={content} onChange={(event) => setContent(event.target.value)} placeholder={allowAutomaticImport ? "可填写人工摘要；留空时将自动解析所选文件全文" : "请填写适用范围、关键口径和复核要求"} /></label>
        <label className="upload-placeholder"><AppIcon name="file" /><div><strong>{file ? file.name : "选择原始文件（可选）"}</strong><span>支持自动解析 PDF、DOCX、TXT、Markdown、CSV、JSON</span></div><span className="button button-secondary">选择文件</span><input accept=".pdf,.docx,.txt,.md,.csv,.json" hidden type="file" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
        <div className="dialog-actions"><button className="button button-secondary" onClick={onClose} type="button">取消</button><button className="button button-primary" disabled={submitting} type="submit">{submitting ? "正在保存…" : "保存并发布"}</button></div>
      </form>
    </DialogShell>
  );
}

export function TemplateDialog({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
}) {
  const [name, setName] = useState("");
  const [templateType, setTemplateType] = useState<"quote" | "proposal" | "email" | "prompt">("quote");
  const [contentText, setContentText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contentText.trim() && !file) {
      setError("请填写模板正文或选择模板文件");
      return;
    }
    if (
      templateType === "quote" &&
      file &&
      !file.name.toLowerCase().endsWith(".docx")
    ) {
      setError("正式报价模板必须是DOCX文件");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await createTemplate({ name, templateType, contentText, file });
      await onCompleted();
      setName("");
      setContentText("");
      setFile(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell description="模板文件和结构化正文会形成可追溯版本。" eyebrow="文档治理" onClose={onClose} open={open} title="上传文档模板">
      <form onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field"><span>模板名称 *</span><input value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label className="field"><span>模板类型</span><select value={templateType} onChange={(event) => setTemplateType(event.target.value as typeof templateType)}><option value="quote">报价方案</option><option value="proposal">技术方案</option><option value="email">邮件正文</option><option value="prompt">智能体提示词</option></select></label>
        <label className="field"><span>模板正文</span><textarea rows={5} value={contentText} onChange={(event) => setContentText(event.target.value)} placeholder="可填写固定条款、章节结构或提示词" /></label>
        <label className="upload-placeholder"><AppIcon name="template" /><div><strong>{file ? file.name : "选择模板文件（可选）"}</strong><span>{templateType === "quote" ? "DOCX需包含 {quoteNo}、{customerName}、{totalAmount}、{#lineItems} 占位符" : "Word、PDF、文本等"}</span></div><span className="button button-secondary">选择文件</span><input accept={templateType === "quote" ? ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" : undefined} hidden type="file" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
        <div className="dialog-actions"><button className="button button-secondary" onClick={onClose} type="button">取消</button><button className="button button-primary" disabled={submitting} type="submit">{submitting ? "正在保存…" : "保存模板"}</button></div>
      </form>
    </DialogShell>
  );
}

export function UserDialog({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRoleCode>("sales");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await createUser({ displayName, email, role, password });
      await onCompleted();
      setDisplayName("");
      setEmail("");
      setPassword("");
      setRole("sales");
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell description="创建后可立即使用企业账号登录。" eyebrow="组织权限" onClose={onClose} open={open} title="创建企业成员">
      <form onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field-row"><label className="field"><span>姓名 *</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label><label className="field"><span>企业邮箱 *</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label></div>
        <label className="field"><span>角色</span><select value={role} onChange={(event) => setRole(event.target.value as UserRoleCode)}><option value="sales">业务员</option><option value="technical_reviewer">技术审核人</option><option value="commercial_approver">商务审批人</option><option value="admin">系统管理员</option></select></label>
        <label className="field"><span>初始密码 *</span><input type="password" minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="至少12位，包含字母和数字" required /></label>
        <div className="dialog-actions"><button className="button button-secondary" onClick={onClose} type="button">取消</button><button className="button button-primary" disabled={submitting} type="submit">{submitting ? "正在创建…" : "创建成员"}</button></div>
      </form>
    </DialogShell>
  );
}

export function ChangePasswordDialog({
  open,
  userId,
  onClose,
  onCompleted,
}: {
  open: boolean;
  userId: string;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
}) {
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) firstFieldRef.current?.focus();
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmation) {
      setError("两次输入的新密码不一致");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await changeOwnPassword(userId, currentPassword, password);
      setCurrentPassword("");
      setPassword("");
      setConfirmation("");
      await onCompleted();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell
      open={open}
      title="修改登录密码"
      eyebrow="账号安全"
      description="修改成功后，当前账号的所有登录会话都会失效。"
      onClose={onClose}
    >
      <form className="dialog-form" onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field">
          <span>当前密码 *</span>
          <input
            autoComplete="current-password"
            ref={firstFieldRef}
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>新密码 *</span>
          <input
            autoComplete="new-password"
            minLength={12}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="至少12位，包含字母和数字"
            required
          />
        </label>
        <label className="field">
          <span>再次输入新密码 *</span>
          <input
            autoComplete="new-password"
            minLength={12}
            type="password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            required
          />
        </label>
        <div className="dialog-actions">
          <button className="button button-secondary" onClick={onClose} type="button">取消</button>
          <button className="button button-primary" disabled={submitting} type="submit">
            {submitting ? "正在更新…" : "更新密码"}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

export function SystemSetupScreen({
  onCompleted,
}: {
  onCompleted: (user: SessionUser) => void | Promise<void>;
}) {
  const [token, setToken] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const user = await bootstrapAdmin({ token, displayName, email, password });
      await onCompleted(user);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-story" aria-label="系统初始化说明">
        <div className="login-brand"><span className="brand-symbol">中</span><div><strong>中京智价</strong><span>首次初始化</span></div></div>
        <div className="login-story-copy"><span className="login-kicker">SECURE BOOTSTRAP</span><h1>先创建唯一的系统管理员。</h1><p>初始化令牌由服务器环境变量提供，只在首次开通时使用。完成后即可在管理后台创建业务、技术和商务账号。</p></div>
        <ol className="login-principles"><li><span>01</span><div><strong>令牌不入库</strong><p>初始化令牌只用于首次校验。</p></div></li><li><span>02</span><div><strong>密码加密</strong><p>密码使用随机盐和 scrypt 保存。</p></div></li><li><span>03</span><div><strong>动作留痕</strong><p>管理员创建会写入审计日志。</p></div></li></ol>
      </section>
      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <div className="login-form-heading"><span>系统开通</span><h2>创建管理员</h2><p>请填写部署时设置的初始化令牌。</p></div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <label className="field"><span>初始化令牌 *</span><input type="password" value={token} onChange={(event) => setToken(event.target.value)} minLength={32} required /></label>
          <label className="field"><span>管理员姓名 *</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label>
          <label className="field"><span>管理员邮箱 *</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label className="field"><span>管理员密码 *</span><input type="password" minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="至少12位，包含字母和数字" required /></label>
          <button className="button button-primary login-submit" disabled={submitting} type="submit">{submitting ? "正在初始化…" : "初始化并进入系统"}<AppIcon name="arrow-right" /></button>
        </form>
      </section>
    </main>
  );
}
