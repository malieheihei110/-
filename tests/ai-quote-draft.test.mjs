import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_QUOTE_DRAFT_SCHEMA,
  buildQuoteDraft,
  parseModelQuoteDraft,
  QuoteDraftValidationError,
} from "../lib/ai/quote-draft.ts";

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
    warnings: ["检测点位待确认"],
  };
}

test("AI structured-output schema cannot contain price fields", () => {
  const serialized = JSON.stringify(AI_QUOTE_DRAFT_SCHEMA);
  assert.doesNotMatch(
    serialized,
    /price|pricing|amount|currency|tax|discount|lineItems/i,
  );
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
});

test("assembled draft stays unconfirmed and preserves the human request", () => {
  const requirements =
    "甲方为新能源企业，需要开展职业卫生现状评价，专家评审要求尚未确认。";
  const result = buildQuoteDraft(
    requirements,
    ["knowledge-1"],
    parseModelQuoteDraft(validModelDraft()),
  );
  assert.equal(result.draft.facts.requirements, requirements);
  assert.deepEqual(result.draft.facts.sourceKnowledgeItemIds, ["knowledge-1"]);
  assert.deepEqual(result.draft.scope, { confirmed: false });
  assert.match(result.warnings.join("\n"), /系统规则计算/);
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
  assert.match(route, /requestQuoteDraftFromAi/);
  assert.match(route, /calculateOccupationalHealthQuote/);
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
