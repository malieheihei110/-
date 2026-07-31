import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_QUOTE_DRAFT_SCHEMA,
  buildQuoteDraft,
  normalizeQuoteConversation,
  parseModelQuoteDraft,
  QuoteConversationValidationError,
  QuoteDraftValidationError,
} from "../lib/ai/quote-draft.ts";
import {
  parseCompanySearchPayload,
  publicCompanySourceUrl,
} from "../lib/ai/company-research.ts";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function validModelDraft() {
  return {
    customerName: "斯拓恩（广州）新能源有限公司",
    projectAddress: "广东省广州市",
    expertReviewMode: "conditional",
    workplaceSummary: "新能源材料生产场所，具体生产线与岗位待现场确认。",
    hazardFactors: ["粉尘", "噪声", "粉尘"],
    employeeCount: 120,
    scopeItems: [
      "开展职业卫生现场调查并确认评价边界",
      "完成危害因素采样检测、现状评价及整改建议",
    ],
    deliverables: [
      {
        name: "职业病危害现状评价报告",
        description: "含检测结果、评价结论和整改建议",
        quantity: "盖章纸质版3套及电子版1套",
        acceptanceCriteria: "内容完整、数据可追溯并完成技术审核",
      },
    ],
    schedule: [
      {
        stage: "现场调查与方案确认",
        duration: "5个工作日",
        milestone: "形成双方确认的检测方案",
        responsible: "项目负责人",
      },
    ],
    assumptions: ["甲方能够安排代表性生产状态并按时提供资料"],
    exclusions: ["不含职业健康体检和工程治理施工"],
    customerTargetAmountFen: 20_000_000,
    customerTargetAmountSourceIds: ["message:user:1"],
    confirmedFacts: [
      {
        statement: "客户明确提出项目目标金额为20万元",
        sourceIds: ["message:user:1"],
      },
    ],
    missingQuestions: ["请确认生产区域、岗位和班次。"],
    warnings: ["检测点位待确认"],
  };
}

test("AI schema drafts a complete project plan without letting AI define pricing", () => {
  const serialized = JSON.stringify(AI_QUOTE_DRAFT_SCHEMA);
  assert.match(serialized, /customerTargetAmountFen/);
  assert.match(serialized, /scopeItems/);
  assert.match(serialized, /deliverables/);
  assert.match(serialized, /schedule/);
  assert.match(serialized, /assumptions/);
  assert.match(serialized, /exclusions/);
  assert.doesNotMatch(serialized, /pricing|currency|tax|discount|lineItems/i);
  assert.equal(AI_QUOTE_DRAFT_SCHEMA.additionalProperties, false);
  assert.deepEqual(
    [...AI_QUOTE_DRAFT_SCHEMA.required].sort(),
    Object.keys(AI_QUOTE_DRAFT_SCHEMA.properties).sort(),
  );
});

test("model output is strictly validated and normalized", () => {
  const parsed = parseModelQuoteDraft(validModelDraft());
  assert.equal(parsed.customerName, "斯拓恩（广州）新能源有限公司");
  assert.deepEqual(parsed.hazardFactors, ["粉尘", "噪声"]);
  assert.equal(parsed.customerTargetAmountFen, 20_000_000);
  assert.equal(parsed.scopeItems.length, 2);
  assert.equal(parsed.deliverables[0].name, "职业病危害现状评价报告");
  assert.equal(parsed.schedule[0].duration, "5个工作日");
  assert.deepEqual(parsed.customerTargetAmountSourceIds, ["message:user:1"]);
  assert.deepEqual(parsed.missingQuestions, ["请确认生产区域、岗位和班次。"]);

  assert.throws(
    () =>
      parseModelQuoteDraft({
        ...validModelDraft(),
        totalAmountFen: 1,
      }),
    QuoteDraftValidationError,
  );
  assert.throws(
    () =>
      parseModelQuoteDraft({
        ...validModelDraft(),
        employeeCount: "120",
      }),
    QuoteDraftValidationError,
  );
  assert.throws(
    () =>
      parseModelQuoteDraft({
        ...validModelDraft(),
        customerTargetAmountFen: 20.5,
      }),
    QuoteDraftValidationError,
  );
});

test("conversation accepts legacy requirements and bounded multi-turn messages", () => {
  const legacy = normalizeQuoteConversation({
    requirements:
      "甲方为新能源企业，需要开展职业卫生现状评价，目标金额为20万元。",
  });
  assert.equal(legacy.messages.length, 1);
  assert.equal(legacy.messages[0].sourceId, "message:user:1");

  const multiTurn = normalizeQuoteConversation({
    messages: [
      { role: "user", content: "我们需要做职业卫生现状评价，客户是甲公司。" },
      { role: "assistant", content: "请问项目地址和目标金额是多少？" },
      { role: "user", content: "地址在广州，目标金额20万元。" },
    ],
  });
  assert.equal(multiTurn.messages.length, 3);
  assert.equal(multiTurn.messages[2].sourceId, "message:user:2");
  assert.match(multiTurn.requirements, /目标金额20万元/);

  const shortFollowUp = normalizeQuoteConversation({
    messages: [{ role: "user", content: "预算20万元" }],
  });
  assert.equal(shortFollowUp.requirements, "预算20万元");

  assert.throws(
    () =>
      normalizeQuoteConversation({
        messages: [{ role: "assistant", content: "这是模型自己的猜测。" }],
      }),
    QuoteConversationValidationError,
  );
});

test("assembled draft keeps only user-backed confirmed facts and stays unconfirmed", () => {
  const requirements =
    "甲方为新能源企业，需要开展职业卫生现状评价，目标金额20万元。";
  const result = buildQuoteDraft(
    requirements,
    ["knowledge-1"],
    parseModelQuoteDraft(validModelDraft()),
    {
      sourceUploadIds: ["upload-1"],
      sources: [
        {
          id: "message:user:1",
          type: "customer_message",
          title: "客户消息 1",
          status: "user_provided",
          requiresHumanConfirmation: true,
        },
        {
          id: "knowledge:knowledge-1",
          type: "knowledge",
          title: "职业卫生资料",
          status: "published_reference",
          requiresHumanConfirmation: true,
        },
        {
          id: "upload:upload-1",
          type: "upload",
          title: "客户上传资料.docx",
          status: "uploaded_reference",
          requiresHumanConfirmation: true,
        },
      ],
    },
  );
  assert.equal(result.draft.facts.requirements, requirements);
  assert.deepEqual(result.draft.facts.sourceKnowledgeItemIds, ["knowledge-1"]);
  assert.deepEqual(result.draft.facts.sourceUploadIds, ["upload-1"]);
  assert.equal(result.draft.facts.customerTargetAmountFen, 20_000_000);
  assert.deepEqual(result.draft.facts.scopeItems, validModelDraft().scopeItems);
  assert.deepEqual(result.draft.facts.deliverables, validModelDraft().deliverables);
  assert.deepEqual(result.draft.facts.schedule, validModelDraft().schedule);
  assert.deepEqual(result.draft.facts.customerTargetAmountSourceIds, [
    "message:user:1",
  ]);
  assert.equal(result.draft.facts.confirmedFacts.length, 1);
  assert.equal(result.draft.facts.sources.length, 3);
  assert.deepEqual(result.draft.scope, { confirmed: false });
  assert.match(result.warnings.join("\n"), /目标金额.*项目报价草案/);
});

test("API route protects access, auto-selects knowledge and prices server-side", () => {
  const route = source("app/api/ai/quote-draft/route.ts");
  const statusRoute = source("app/api/ai/status/route.ts");
  const provider = source("lib/server/openai-responses.ts");

  assert.match(route, /assertSameOrigin\(request\)/);
  assert.match(route, /requireUser\(\)/);
  assert.match(route, /requireRole\(actor,\s*"sales",\s*"admin"\)/);
  assert.match(route, /WHERE status = 'published'/);
  assert.match(route, /AUTO_KNOWLEDGE_LIMIT = 6/);
  assert.match(route, /MAX_KNOWLEDGE_CONTEXT_CHARS = 24_000/);
  assert.match(route, /sourceUploadIds/);
  assert.match(route, /extraction_status = 'succeeded'/);
  assert.match(route, /normalizeQuoteConversation/);
  assert.match(route, /requestQuoteDraftFromAi/);
  assert.match(route, /calculateOccupationalHealthQuote/);
  assert.match(route, /targetTotalAmountFen:\s*customerTargetAmountFen/);
  assert.match(route, /ruleBaseTotalAmountFen/);
  assert.match(route, /provider:\s*generated\.provider/);
  assert.match(route, /ai\.quote_draft\.failed/);
  assert.doesNotMatch(route, /lineItems\s*:\s*body\./);

  assert.match(statusRoute, /requireUser\(\)/);
  assert.match(provider, /process\.env\.AI_PROVIDER/);
  assert.match(provider, /process\.env\.OPENAI_API_KEY/);
  assert.match(provider, /process\.env\.OPENAI_MODEL/);
  assert.match(provider, /process\.env\.OPENAI_BASE_URL/);
  assert.match(provider, /process\.env\.DEEPSEEK_API_KEY/);
  assert.match(provider, /process\.env\.DEEPSEEK_MODEL/);
  assert.match(provider, /process\.env\.DEEPSEEK_BASE_URL/);
  assert.match(provider, /https:\/\/api\.deepseek\.com/);
  assert.match(provider, /endpointPath:\s*"chat\/completions"/);
  assert.match(provider, /base\.protocol === "http:"/);
  assert.match(provider, /"localhost", "127\.0\.0\.1", "::1", "\[::1\]"/);
  assert.match(provider, /base\.protocol !== "https:" && !loopbackHttp/);
  assert.match(provider, /type:\s*"json_schema"/);
  assert.match(provider, /strict:\s*true/);
  assert.match(provider, /store:\s*false/);
  assert.match(provider, /response_format:\s*\{\s*type:\s*"json_object"\s*\}/);
  assert.match(provider, /DEEPSEEK_JSON_EXAMPLE/);
  assert.match(provider, /JSON 字段结构示例/);
  assert.match(provider, /messages:\s*\[/);
  assert.match(provider, /finish_reason !== "stop"/);
  assert.match(provider, /parseModelQuoteDraft\(JSON\.parse\(text\)\)/);
  assert.match(provider, /"AI_NOT_CONFIGURED"/);
  assert.doesNotMatch(statusRoute, /API_KEY|apiKey|BASE_URL|endpoint/);
});

test("company search returns only public unverified sources", () => {
  const parsed = parseCompanySearchPayload(
    {
      results: [
        {
          url: "https://example.com/company",
          title: "甲公司官网",
          snippet: "公开经营信息，仍需人工核验。",
        },
        {
          url: "http://127.0.0.1/private",
          title: "内部地址",
          snippet: "不得返回。",
        },
      ],
    },
    5,
  );
  assert.deepEqual(parsed, [
    {
      url: "https://example.com/company",
      title: "甲公司官网",
      snippet: "公开经营信息，仍需人工核验。",
      status: "unverified",
    },
  ]);
  assert.equal(publicCompanySourceUrl("https://example.com"), true);
  assert.equal(publicCompanySourceUrl("http://192.168.1.1"), false);
});

test("company research endpoint is optional and never confirms search results", () => {
  const route = source("app/api/ai/company-research/route.ts");
  const provider = source("lib/server/company-research.ts");
  const parser = source("lib/ai/company-research.ts");

  assert.match(route, /assertSameOrigin\(request\)/);
  assert.match(route, /requireUser\(\)/);
  assert.match(route, /requireRole\(actor,\s*"sales",\s*"admin"\)/);
  assert.match(route, /requiresHumanConfirmation:\s*true/);
  assert.match(route, /ai\.company_research/);
  assert.doesNotMatch(route, /confirmedFacts|UPDATE quotes|INSERT INTO quotes/);

  assert.match(provider, /COMPANY_SEARCH_PROVIDER/);
  assert.match(provider, /COMPANY_SEARCH_API_KEY/);
  assert.match(provider, /COMPANY_SEARCH_BASE_URL/);
  assert.match(provider, /status:\s*"unavailable"/);
  assert.match(parser, /status:\s*"unverified"/);
});
