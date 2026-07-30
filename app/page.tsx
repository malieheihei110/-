"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  calculateQuoteTotalFen,
  demoPricingItems,
  formatYuan,
} from "../lib/quote/pricing";

type QuoteStatus = "起草中" | "技术复核" | "商务审批" | "已批准";
type Message = {
  id: number;
  role: "assistant" | "user";
  content: string;
  meta?: string;
};

const quoteRecords = [
  {
    id: "Q-20260730-001",
    company: "斯拓恩（广州）新能源有限公司",
    project: "职业卫生现状评价",
    amount: "¥95,000",
    status: "起草中",
    active: true,
  },
  {
    id: "Q-20260729-006",
    company: "华南新材科技有限公司",
    project: "职业病危害定期检测",
    amount: "¥48,600",
    status: "技术复核",
  },
  {
    id: "Q-20260728-003",
    company: "岭南精密制造有限公司",
    project: "职业卫生预评价",
    amount: "¥72,000",
    status: "商务审批",
  },
  {
    id: "Q-20260725-008",
    company: "湾区生物工程有限公司",
    project: "控制效果评价",
    amount: "¥126,000",
    status: "已批准",
  },
];

const initialMessages: Message[] = [
  {
    id: 1,
    role: "assistant",
    meta: "报价智能体 · 刚刚",
    content:
      "资料已读取。我识别到本次项目为职业卫生现状评价，服务对象是斯拓恩（广州）新能源有限公司。已按总报价 95,000 元生成第一版工作范围。",
  },
  {
    id: 2,
    role: "user",
    meta: "你 · 1分钟前",
    content: "包含现场调查、检测采样、评价报告和最终交付，先按常规周期编排。",
  },
  {
    id: 3,
    role: "assistant",
    meta: "报价智能体 · 刚刚",
    content:
      "已完成初步拆分。现在有 3 项会影响最终服务边界：实际检测点位、专家评审费用，以及报价含税口径仍需确认。全部确认后才能提交技术复核。",
  },
];

const statusSteps: QuoteStatus[] = ["起草中", "技术复核", "商务审批", "已批准"];

export default function Home() {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<QuoteStatus>("起草中");
  const [activePanel, setActivePanel] = useState<"报价" | "方案" | "审批">(
    "报价",
  );
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [isCompact, setIsCompact] = useState(false);
  const [resolvedAssumptions, setResolvedAssumptions] = useState({
    points: false,
    expert: false,
    tax: false,
  });
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const quoteTriggerRef = useRef<HTMLButtonElement>(null);
  const leftCloseRef = useRef<HTMLButtonElement>(null);
  const rightCloseRef = useRef<HTMLButtonElement>(null);

  const currentStep = statusSteps.indexOf(status);
  const pendingCount = Object.values(resolvedAssumptions).filter(
    (value) => !value,
  ).length;
  const totalFen = useMemo(
    () => calculateQuoteTotalFen(demoPricingItems),
    [],
  );

  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const syncViewport = () => setIsCompact(media.matches);
    syncViewport();
    media.addEventListener("change", syncViewport);
    return () => media.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    if (leftOpen) leftCloseRef.current?.focus();
    if (rightOpen) rightCloseRef.current?.focus();

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (leftOpen) {
        setLeftOpen(false);
        menuTriggerRef.current?.focus();
      }
      if (rightOpen) {
        setRightOpen(false);
        quoteTriggerRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [leftOpen, rightOpen]);

  function addUserMessage(text: string) {
    const cleanText = text.trim();
    if (!cleanText) return;

    setResolvedAssumptions((current) => ({
      points:
        current.points ||
        cleanText.includes("检测点位") ||
        cleanText.includes("点位按常规"),
      expert:
        current.expert ||
        cleanText.includes("专家评审") ||
        cleanText.includes("评审费"),
      tax:
        current.tax ||
        cleanText.includes("含税") ||
        cleanText.includes("税费") ||
        cleanText.includes("税务"),
    }));
    setMessages((current) => [
      ...current,
      {
        id: Date.now(),
        role: "user",
        meta: "你 · 刚刚",
        content: cleanText,
      },
      {
        id: Date.now() + 1,
        role: "assistant",
        meta: "报价智能体 · 刚刚",
        content:
          "收到。我已把这项信息加入报价依据，并同步检查费用边界。当前总价仍为 95,000 元；正式出具前需要技术负责人确认检测点位。",
      },
    ]);
    setInput("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    addUserMessage(input);
  }

  function handlePrimaryAction() {
    if (status === "起草中") {
      if (pendingCount > 0) {
        setNotice(`还有 ${pendingCount} 项关键边界未确认，暂不能提交`);
        window.setTimeout(() => setNotice(""), 2600);
        return;
      }
      setStatus("技术复核");
      setNotice("已提交技术负责人复核");
    } else if (status === "技术复核") {
      setStatus("商务审批");
      setNotice("技术范围已确认，已转商务审批");
    } else if (status === "商务审批") {
      setStatus("已批准");
      setNotice("报价已批准，可以生成正式文件");
    } else {
      window.print();
      setNotice("已打开打印窗口，可另存为 PDF");
    }
    window.setTimeout(() => setNotice(""), 2600);
  }

  const primaryActionLabel =
    status === "起草中"
      ? pendingCount > 0
        ? `还需确认 ${pendingCount} 项`
        : "提交技术复核"
      : status === "技术复核"
        ? "确认技术范围"
        : status === "商务审批"
          ? "批准报价"
          : "打印 / 导出 PDF";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <button
            className="mobile-menu-button"
            aria-label="打开项目列表"
            ref={menuTriggerRef}
            onClick={() => setLeftOpen(true)}
          >
            ≡
          </button>
          <span className="brand-mark" aria-hidden="true">
            <span />
          </span>
          <div>
            <div className="brand-name">中京智价</div>
            <div className="brand-subtitle">企业报价工作台</div>
          </div>
        </div>

        <div className="system-state" aria-label="报价规则状态">
          <span className="state-dot" />
          报价规则 V1.8
          <span className="state-divider" />
          7月30日已同步
        </div>

        <div className="topbar-actions">
          <button className="ghost-icon" aria-label="搜索报价">
            ⌕
          </button>
          <button className="ghost-icon notification" aria-label="查看通知">
            ◦
          </button>
          <button className="profile-button" aria-label="打开个人菜单">
            <span>梁</span>
            <span className="profile-copy">
              <strong>梁经理</strong>
              <small>商务负责人</small>
            </span>
          </button>
          <button
            className="mobile-quote-button"
            ref={quoteTriggerRef}
            onClick={() => setRightOpen(true)}
          >
            查看报价
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside
          aria-hidden={isCompact && !leftOpen}
          className={`left-rail ${leftOpen ? "is-open" : ""}`}
          inert={isCompact && !leftOpen ? true : undefined}
        >
          <div className="mobile-drawer-heading">
            <strong>报价项目</strong>
            <button
              aria-label="关闭项目列表"
              onClick={() => {
                setLeftOpen(false);
                menuTriggerRef.current?.focus();
              }}
              ref={leftCloseRef}
            >
              ×
            </button>
          </div>

          <button className="new-quote-button">
            <span aria-hidden="true">＋</span>
            新建报价
            <kbd>N</kbd>
          </button>

          <nav className="quote-nav" aria-label="报价分类">
            <p className="eyebrow">项目空间</p>
            <button className="nav-item active">
              <span>全部报价</span>
              <b>12</b>
            </button>
            <button className="nav-item">
              <span>待我处理</span>
              <b className="accent-count">3</b>
            </button>
            <button className="nav-item">
              <span>已批准</span>
              <b>7</b>
            </button>
          </nav>

          <section className="recent-section">
            <div className="section-heading">
              <p className="eyebrow">最近报价</p>
              <button aria-label="筛选最近报价">筛选</button>
            </div>
            <div className="quote-list">
              {quoteRecords.map((quote) => (
                <button
                  className={`quote-list-item ${quote.active ? "active" : ""}`}
                  key={quote.id}
                >
                  <span className="quote-company">{quote.company}</span>
                  <span className="quote-project">{quote.project}</span>
                  <span className="quote-row">
                    <strong>{quote.amount}</strong>
                    <small className={`status-label status-${quote.status}`}>
                      {quote.status}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="monthly-card">
            <div>
              <span className="eyebrow">本月报价</span>
              <strong>¥76.8万</strong>
            </div>
            <div className="monthly-metric">
              <span>转化率</span>
              <strong>58%</strong>
            </div>
            <div className="sparkline" aria-label="本月报价趋势">
              <i style={{ height: "28%" }} />
              <i style={{ height: "45%" }} />
              <i style={{ height: "39%" }} />
              <i style={{ height: "67%" }} />
              <i style={{ height: "58%" }} />
              <i style={{ height: "86%" }} />
              <i style={{ height: "72%" }} />
            </div>
          </section>
        </aside>

        <section
          className="conversation-panel"
          inert={isCompact && (leftOpen || rightOpen) ? true : undefined}
        >
          <div className="conversation-heading">
            <div>
              <div className="quote-id-row">
                <span>{quoteRecords[0].id}</span>
                <span className={`workflow-badge step-${currentStep}`}>
                  {status}
                </span>
              </div>
              <h1>斯拓恩（广州）新能源有限公司</h1>
              <p>职业卫生现状评价 · 负责人：梁经理</p>
            </div>
            <div className="conversation-actions">
              <button aria-label="添加协作者">＋ 协作</button>
              <button aria-label="更多操作">•••</button>
            </div>
          </div>

          <div className="conversation-scroll" aria-live="polite">
            <div className="date-divider">
              <span>今天</span>
            </div>

            <section className="agent-intro-card">
              <div className="agent-avatar">AI</div>
              <div>
                <p className="eyebrow">本轮任务</p>
                <h2>完成范围确认并形成可审批报价</h2>
                <p>
                  我会从资料中提取项目边界，用企业规则计算费用，并标记所有需要人工确认的事项。
                </p>
              </div>
              <div className="confidence-score">
                <span>资料完整度</span>
                <strong>82%</strong>
              </div>
            </section>

            <div className="message-thread">
              {messages.map((message, index) => (
                <div
                  className={`message-row ${message.role}`}
                  key={`${message.id}-${index}`}
                >
                  {message.role === "assistant" && (
                    <div className="message-avatar">中</div>
                  )}
                  <div className="message-content">
                    <span className="message-meta">{message.meta}</span>
                    <div className="message-bubble">{message.content}</div>
                  </div>
                </div>
              ))}
            </div>

            <section className="scope-card">
              <div className="scope-card-heading">
                <div>
                  <span className="eyebrow">AI 提取结果</span>
                  <h3>项目范围确认卡</h3>
                </div>
                <span className="draft-chip">待确认</span>
              </div>
              <div className="scope-grid">
                <div>
                  <span>项目类型</span>
                  <strong>职业卫生现状评价</strong>
                </div>
                <div>
                  <span>服务企业</span>
                  <strong>斯拓恩（广州）新能源有限公司</strong>
                </div>
                <div>
                  <span>计划周期</span>
                  <strong>35个工作日</strong>
                </div>
                <div>
                  <span>报价口径</span>
                  <strong>
                    总价包干 · {resolvedAssumptions.tax ? "含税" : "待税务确认"}
                  </strong>
                </div>
              </div>
              <div className="scope-alerts">
                <span>
                  {pendingCount > 0 ? `${pendingCount}项待确认` : "关键边界已确认"}
                </span>
                <p>
                  {pendingCount > 0
                    ? [
                        !resolvedAssumptions.points && "检测点位",
                        !resolvedAssumptions.expert && "专家评审费用",
                        !resolvedAssumptions.tax && "含税口径",
                      ]
                        .filter(Boolean)
                        .join("、")
                    : "可以提交技术负责人复核"}
                </p>
              </div>
            </section>

            <div className="suggestion-row">
              {[
                "检测点位按常规规模估算",
                "专家评审费包含在总价内",
                "报价为含税总价",
              ].map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => addUserMessage(suggestion)}
                  disabled={
                    (suggestion.startsWith("检测") &&
                      resolvedAssumptions.points) ||
                    (suggestion.startsWith("专家") &&
                      resolvedAssumptions.expert) ||
                    (suggestion.startsWith("报价") && resolvedAssumptions.tax)
                  }
                >
                  {((suggestion.startsWith("检测") &&
                    resolvedAssumptions.points) ||
                  (suggestion.startsWith("专家") &&
                    resolvedAssumptions.expert) ||
                  (suggestion.startsWith("报价") && resolvedAssumptions.tax))
                    ? `✓ ${suggestion}`
                    : suggestion}
                </button>
              ))}
            </div>
          </div>

          <form className="composer" onSubmit={handleSubmit}>
            <div className="composer-box">
              <button
                type="button"
                className="attach-button"
                aria-label="上传项目资料"
              >
                ＋
              </button>
              <textarea
                aria-label="给报价智能体发送消息"
                onChange={(event) => setInput(event.target.value)}
                placeholder="补充项目资料，或直接告诉智能体要调整什么…"
                rows={1}
                value={input}
              />
              <button
                className="send-button"
                type="submit"
                aria-label="发送消息"
                disabled={!input.trim()}
              >
                ↑
              </button>
            </div>
            <div className="composer-footnote">
              <span>支持 PDF、Word、Excel 与图片</span>
              <span>AI内容必须经人工复核后对外使用</span>
            </div>
          </form>
        </section>

        <aside
          aria-hidden={isCompact && !rightOpen}
          className={`quote-panel ${rightOpen ? "is-open" : ""}`}
          inert={isCompact && !rightOpen ? true : undefined}
        >
          <div className="quote-panel-heading">
            <div>
              <span className="eyebrow">实时工作底稿</span>
              <h2>报价与方案</h2>
            </div>
            <div>
              <span className="version-label">V03</span>
              <button
                className="mobile-panel-close"
                aria-label="关闭报价面板"
                onClick={() => {
                  setRightOpen(false);
                  quoteTriggerRef.current?.focus();
                }}
                ref={rightCloseRef}
              >
                ×
              </button>
            </div>
          </div>

          <div className="panel-tabs" role="tablist" aria-label="报价信息">
            {(["报价", "方案", "审批"] as const).map((tabName) => (
              <button
                aria-selected={activePanel === tabName}
                className={activePanel === tabName ? "active" : ""}
                key={tabName}
                onClick={() => setActivePanel(tabName)}
                role="tab"
              >
                {tabName}
              </button>
            ))}
          </div>

          <div className="quote-panel-scroll">
            {activePanel === "报价" && (
              <>
                <section className="total-card">
                  <div className="total-card-topline">
                    <span>当前总报价</span>
                    <span className="price-health">
                      <i />
                      未触及底价
                    </span>
                  </div>
                  <strong>
                    <small>¥</small>
                    {formatYuan(totalFen)}
                  </strong>
                  <div className="total-meta">
                    <span>演示拆分 · 待技术确认</span>
                    <span>较建议价 0%</span>
                  </div>
                </section>

                <section className="panel-section">
                  <div className="panel-section-heading">
                    <h3>费用构成</h3>
                    <button>调整</button>
                  </div>
                  <div className="pricing-list">
                    {demoPricingItems.map((item) => (
                      <div className="pricing-item" key={item.code}>
                        <div>
                          <strong>{item.name}</strong>
                          <span>{item.note}</span>
                        </div>
                        <b>¥{formatYuan(item.amountFen)}</b>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="panel-section">
                  <div className="panel-section-heading">
                    <h3>关键假设</h3>
                    <span className="warning-count">
                      {pendingCount > 0
                        ? `${pendingCount}项待确认`
                        : "已全部确认"}
                    </span>
                  </div>
                  <div className="assumption-list">
                    <div className={resolvedAssumptions.points ? "resolved" : ""}>
                      <span>{resolvedAssumptions.points ? "✓" : "01"}</span>
                      <p>
                        检测点位按常规规模估算
                        <small>
                          {resolvedAssumptions.points
                            ? "已由业务员确认"
                            : "超出后需重新核价"}
                        </small>
                      </p>
                    </div>
                    <div className={resolvedAssumptions.expert ? "resolved" : ""}>
                      <span>{resolvedAssumptions.expert ? "✓" : "02"}</span>
                      <p>
                        专家评审费暂计入技术交付
                        <small>
                          {resolvedAssumptions.expert
                            ? "已由业务员确认"
                            : "需确认是否发生"}
                        </small>
                      </p>
                    </div>
                    <div className={resolvedAssumptions.tax ? "resolved" : ""}>
                      <span>{resolvedAssumptions.tax ? "✓" : "03"}</span>
                      <p>
                        95,000元按含税总价出具
                        <small>
                          {resolvedAssumptions.tax
                            ? "已由业务员确认"
                            : "需确认税务口径"}
                        </small>
                      </p>
                    </div>
                  </div>
                </section>
              </>
            )}

            {activePanel === "方案" && (
              <section className="plan-outline">
                <div className="plan-intro">
                  <span>01</span>
                  <div>
                    <h3>现场调查与资料收集</h3>
                    <p>核实生产工艺、岗位分布、防护设施及职业卫生管理现状。</p>
                  </div>
                </div>
                <div className="plan-intro">
                  <span>02</span>
                  <div>
                    <h3>危害因素识别与检测</h3>
                    <p>形成检测方案，完成现场采样、实验分析和结果判定。</p>
                  </div>
                </div>
                <div className="plan-intro">
                  <span>03</span>
                  <div>
                    <h3>评价报告编制</h3>
                    <p>按照法规标准形成评价结论、整改建议及正式成果。</p>
                  </div>
                </div>
                <div className="plan-intro">
                  <span>04</span>
                  <div>
                    <h3>复核与成果交付</h3>
                    <p>完成内部三级审核、客户意见修改和纸质文件交付。</p>
                  </div>
                </div>
              </section>
            )}

            {activePanel === "审批" && (
              <section className="approval-timeline">
                {statusSteps.map((step, index) => (
                  <div
                    className={
                      index < currentStep
                        ? "complete"
                        : index === currentStep
                          ? "current"
                          : ""
                    }
                    key={step}
                  >
                    <span>{index < currentStep ? "✓" : index + 1}</span>
                    <div>
                      <strong>{step}</strong>
                      <p>
                        {index < currentStep
                          ? "已完成"
                          : index === currentStep
                            ? "当前环节"
                            : "等待前序完成"}
                      </p>
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>

          <div className="panel-footer">
            <button className="secondary-action" onClick={() => setNotice("草稿已保存")}>
              保存草稿
            </button>
            <button
              className="primary-action"
              disabled={status === "起草中" && pendingCount > 0}
              onClick={handlePrimaryAction}
            >
              {primaryActionLabel}
              <span>→</span>
            </button>
          </div>
        </aside>
      </div>

      {(leftOpen || rightOpen) && (
        <button
          className="drawer-backdrop"
          aria-label="关闭侧栏"
          onClick={() => {
            const wasLeftOpen = leftOpen;
            setLeftOpen(false);
            setRightOpen(false);
            if (wasLeftOpen) menuTriggerRef.current?.focus();
            else quoteTriggerRef.current?.focus();
          }}
        />
      )}

      {notice && <div className="toast-message">{notice}</div>}
    </main>
  );
}
