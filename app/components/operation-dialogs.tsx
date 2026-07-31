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
  type SessionUser,
  type UserRoleCode,
} from "./system-client";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请稍后重试";
}

function DialogShell({
  open,
  title,
  eyebrow,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  eyebrow: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="dialog-backdrop" role="presentation">
      <section aria-labelledby={`${eyebrow}-title`} aria-modal="true" className="dialog" role="dialog">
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
}: {
  open: boolean;
  onClose: () => void;
  onCompleted: (quoteId: string) => void | Promise<void>;
}) {
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [projectAddress, setProjectAddress] = useState("");
  const [requirements, setRequirements] = useState("");
  const [expertReviewMode, setExpertReviewMode] = useState<"required" | "conditional" | "not_required">("conditional");
  const [scopeConfirmed, setScopeConfirmed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) firstFieldRef.current?.focus();
  }, [open]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scopeConfirmed) {
      setError("请先确认项目范围、检测矩阵和交付口径已完成初步核对");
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
        scopeConfirmed,
        file,
      });
      await onCompleted(quote.id);
      setCustomerName("");
      setProjectAddress("");
      setRequirements("");
      setExpertReviewMode("conditional");
      setScopeConfirmed(false);
      setFile(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell
      description="金额由服务端规则计算；专家评审按实际发生口径选择。"
      eyebrow="快速创建"
      onClose={onClose}
      open={open}
      title="新建职业卫生报价"
    >
      <form onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field">
          <span>客户名称 *</span>
          <input ref={firstFieldRef} value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="请输入企业全称" required />
        </label>
        <div className="field-row">
          <label className="field">
            <span>项目地址 *</span>
            <input value={projectAddress} onChange={(event) => setProjectAddress(event.target.value)} placeholder="例如：广东省广州市" required />
          </label>
          <label className="field">
            <span>专家评审</span>
            <select value={expertReviewMode} onChange={(event) => setExpertReviewMode(event.target.value as typeof expertReviewMode)}>
              <option value="conditional">按实际发生结算（报价 ¥95,000）</option>
              <option value="required">确定需要（报价 ¥95,000）</option>
              <option value="not_required">确定不需要（报价 ¥89,000）</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span>已知需求</span>
          <textarea value={requirements} onChange={(event) => setRequirements(event.target.value)} placeholder="可粘贴客户要求、生产情况和交付说明" rows={4} />
        </label>
        <label className="upload-placeholder">
          <AppIcon name="file" />
          <div>
            <strong>{file ? file.name : "上传客户资料（可选）"}</strong>
            <span>支持 PDF、Word、Excel、图片；单文件不超过 25MB</span>
          </div>
          <span className="button button-secondary">选择文件</span>
          <input hidden type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.txt,.md,.csv" onChange={(event) => setFile(event.target.files?.[0] || null)} />
        </label>
        <label className="check-field">
          <input type="checkbox" checked={scopeConfirmed} onChange={(event) => setScopeConfirmed(event.target.checked)} />
          <span>我已初步核对评价范围、岗位班次、检测矩阵、成果份数及付款口径</span>
        </label>
        <div className="dialog-actions">
          <button className="button button-secondary" onClick={onClose} type="button">取消</button>
          <button className="button button-primary" disabled={submitting} type="submit">
            {submitting ? "正在创建…" : "创建报价草稿"}
            <AppIcon name="arrow-right" />
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

export function KnowledgeDialog({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean;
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
    <DialogShell description="上传的原始文件会保留哈希、上传人和版本记录。" eyebrow="知识治理" onClose={onClose} open={open} title="添加企业知识">
      <form onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field"><span>标题 *</span><input value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
        <label className="field"><span>分类</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option>服务标准</option><option>技术知识</option><option>商务口径</option><option>交付规范</option></select></label>
        <label className="field"><span>知识摘要</span><textarea rows={5} value={content} onChange={(event) => setContent(event.target.value)} placeholder="说明适用范围、关键口径和复核要求" /></label>
        <label className="upload-placeholder"><AppIcon name="file" /><div><strong>{file ? file.name : "选择原始文件（可选）"}</strong><span>PDF、Word、Excel、图片、文本</span></div><span className="button button-secondary">选择文件</span><input hidden type="file" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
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
