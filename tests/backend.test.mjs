import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("SQLite migration creates constrained core tables", () => {
  const migrationSource = source("db/migrations.ts");
  const migrations = [
    ...migrationSource.matchAll(
      /version:\s*(\d+),\s*sql:\s*`([\s\S]*?)`,\s*\n\s*},/g,
    ),
  ].sort((left, right) => Number(left[1]) - Number(right[1]));
  assert.ok(migrations.length >= 2, "all SQLite migrations must be extractable");

  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON;");
  for (const migration of migrations) database.exec(migration[2]);

  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);
  for (const table of [
    "users",
    "sessions",
    "uploads",
    "knowledge_items",
    "document_templates",
    "quotes",
    "quote_versions",
    "quote_line_items",
    "approval_requests",
    "audit_logs",
    "generated_documents",
    "login_rate_limits",
  ]) {
    assert.ok(tables.includes(table), `missing table ${table}`);
  }

  const now = Date.now();
  database
    .prepare(
      "INSERT INTO users (id,email,display_name,password_hash,role,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
    )
    .run("u1", "admin@example.com", "管理员", "hash", "admin", 1, now, now);
  assert.throws(() =>
    database
      .prepare(
        "INSERT INTO users (id,email,display_name,password_hash,role,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run("u2", "ADMIN@example.com", "重复", "hash", "sales", 1, now, now),
  );
  assert.throws(() =>
    database
      .prepare(
        "INSERT INTO users (id,email,display_name,password_hash,role,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run("u3", "bad@example.com", "错误角色", "hash", "owner", 1, now, now),
  );
  assert.throws(() =>
    database
      .prepare(
        "INSERT INTO sessions (token_hash,user_id,created_at,expires_at,last_seen_at) VALUES (?,?,?,?,?)",
      )
      .run("token", "missing-user", now, now + 1_000, now),
  );
  database
    .prepare(
      "INSERT INTO login_rate_limits (email_hash,ip_hash,failure_count,window_started_at,blocked_until,updated_at) VALUES (?,?,?,?,?,?)",
    )
    .run("email-hash", "ip-hash", 5, now, now + 60_000, now);
  assert.throws(() =>
    database
      .prepare(
        "INSERT INTO login_rate_limits (email_hash,ip_hash,failure_count,window_started_at,updated_at) VALUES (?,?,?,?,?)",
      )
      .run("email-hash", "ip-hash", 1, now, now),
  );
  database.close();
});

test("occupational-health quote pricing accepts only an audited target total", () => {
  const route = source("app/api/quotes/route.ts");
  const versionRoute = source("app/api/quotes/[id]/versions/route.ts");
  const quoteHelpers = source("lib/server/quotes.ts");
  assert.match(route, /calculateOccupationalHealthQuote/);
  assert.match(route, /serviceType\s*!==\s*"职业卫生现状评价"/);
  assert.doesNotMatch(route, /parseLineItems\(body\.lineItems\)/);
  assert.match(route, /readActiveQuoteTemplate/);
  assert.match(route, /targetTotalAmountFen/);
  assert.match(route, /pricingAdjustmentReason/);
  assert.match(route, /ruleBaseTotalAmountFen/);
  assert.match(versionRoute, /calculateOccupationalHealthQuote/);
  assert.doesNotMatch(versionRoute, /parseLineItems\(body\.lineItems\)/);
  assert.match(versionRoute, /Object\.hasOwn\(body,\s*"lineItems"\)/);
  assert.match(versionRoute, /previousFacts\.targetTotalAmountFen/);
  assert.match(versionRoute, /previousFacts\.pricingAdjustmentReason/);
  assert.match(versionRoute, /ruleBaseTotalAmountFen/);
  assert.match(quoteHelpers, /ruleBaseTotalAmountFen/);
  assert.match(quoteHelpers, /pricingAdjustmentReason/);
});

test("scope and approval gates are enforced server-side", () => {
  const createRoute = source("app/api/quotes/route.ts");
  const versionRoute = source("app/api/quotes/[id]/versions/route.ts");
  const quoteRoute = source("app/api/quotes/[id]/route.ts");
  const quoteHelpers = source("lib/server/quotes.ts");
  const roleHelpers = source("lib/server/rbac.ts");
  const approvalRoute = source("app/api/approvals/route.ts");
  const decisionRoute = source("app/api/approvals/[id]/route.ts");
  assert.match(quoteRoute, /SCOPE_NOT_CONFIRMED/);
  assert.match(quoteRoute, /isConfirmedOccupationalHealthScope/);
  assert.match(quoteHelpers, /scope\.confirmedItems/);
  assert.doesNotMatch(quoteHelpers, /OCCUPATIONAL_HEALTH_SCOPE_ITEMS/);
  assert.match(quoteHelpers, /confirmedBy/);
  assert.match(quoteHelpers, /confirmedAt/);
  assert.match(quoteHelpers, /assertCompleteOccupationalHealthPlan/);
  assert.match(createRoute, /assertCompleteOccupationalHealthPlan\(facts\)/);
  assert.match(
    createRoute,
    /requiredString\(\s*body\.projectAddress,\s*"projectAddress"/s,
  );
  assert.match(versionRoute, /assertCompleteOccupationalHealthPlan\(facts\)/);
  assert.match(versionRoute, /\.\.\.previousFacts,\s*\.\.\.factsPatch/s);
  assert.match(
    versionRoute,
    /confirmed:\s*false,\s*confirmedItems:\s*facts\.scopeItems/s,
  );
  assert.match(quoteHelpers, /仍有未回答的报价问题/);
  assert.match(quoteHelpers, /facts\.deliverables/);
  assert.match(quoteHelpers, /facts\.schedule/);
  assert.match(quoteHelpers, /facts\.assumptions/);
  assert.match(quoteHelpers, /facts\.exclusions/);
  assert.match(quoteHelpers, /确认的服务范围与AI方案不一致/);
  assert.match(approvalRoute, /只有完成范围确认的报价才能提交技术复核/);
  assert.match(approvalRoute, /只有技术复核通过的报价才能提交商务审批/);
  assert.match(decisionRoute, /canReviewStage/);
  assert.match(decisionRoute, /REVISION_CONFLICT/);
  assert.match(
    roleHelpers,
    /user\.role === "sales" && ownerUserId === user\.id/,
  );
});

test("state-changing authentication routes require same-origin requests", () => {
  for (const path of [
    "app/api/auth/bootstrap/route.ts",
    "app/api/auth/login/route.ts",
    "app/api/auth/logout/route.ts",
  ]) {
    const route = source(path);
    assert.match(route, /assertSameOrigin\(request\)/, path);
  }
});

test("formal issue creates a real immutable DOCX artifact before download", () => {
  const issueRoute = source("app/api/quotes/[id]/issue/route.ts");
  const exportRoute = source("app/api/quotes/[id]/export/route.ts");
  const documentGenerator = source("lib/server/quote-document.ts");
  assert.match(issueRoute, /generateQuoteDocx/);
  assert.match(issueRoute, /generated_documents/);
  assert.match(issueRoute, /quote\.issue/);
  assert.match(issueRoute, /sha256/);
  assert.match(exportRoute, /quote\.status !== "issued"/);
  assert.match(exportRoute, /quote\.document\.download/);
  assert.match(
    documentGenerator,
    /application\/vnd\.openxmlformats|Packer\.toBuffer/,
  );
  assert.match(documentGenerator, /Docxtemplater/);
});

test("quote preview is rendered inline while formal DOCX keeps safe download headers", () => {
  const exportRoute = source("app/api/quotes/[id]/export/route.ts");
  const page = source("app/page.tsx");
  const nginx = source("deploy/tencent/nginx-beta.conf");

  assert.match(
    exportRoute,
    /"Content-Disposition":\s*"inline"/,
    "preview HTML must be displayed instead of downloaded as active content",
  );
  assert.match(exportRoute, /"Content-Security-Policy":\s*PREVIEW_CSP/);
  assert.match(exportRoute, /"Referrer-Policy":\s*"no-referrer"/);
  assert.match(
    exportRoute,
    /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/,
  );
  assert.match(
    exportRoute,
    /attachment; filename="quote\.docx"; filename\*=UTF-8''\$\{encodedName\}/,
  );
  assert.match(exportRoute, /"X-Content-Type-Options":\s*"nosniff"/);
  assert.match(page, /在线预览/);
  assert.doesNotMatch(page, /下载预览版/);
  assert.match(nginx, /return 301 https:\/\/\$host\$request_uri/);
  assert.match(
    nginx,
    /add_header Strict-Transport-Security "max-age=31536000" always;/,
  );
});

test("login abuse is persistently rate-limited and audited without raw identity", () => {
  const route = source("app/api/auth/login/route.ts");
  const limiter = source("lib/server/login-rate-limit.ts");
  const nginx = source("deploy/tencent/nginx-beta.conf");
  assert.match(route, /DUMMY_PASSWORD_HASH/);
  assert.match(route, /assertLoginAllowed/);
  assert.match(route, /recordLoginFailure/);
  assert.match(route, /tooManyRequests/);
  assert.match(limiter, /login_rate_limits/);
  assert.match(limiter, /createHmac/);
  assert.match(limiter, /auth\.login\.failed/);
  assert.match(limiter, /auth\.login\.blocked/);
  assert.match(limiter, /emailHash: identity\.emailHash\.slice/);
  assert.doesNotMatch(limiter, /after:\s*{[^}]*(email|ip):/s);
  assert.match(nginx, /limit_req zone=zhongjing_login/);
});

test("upload quotas count deleted rows and referenced files cannot be deleted", () => {
  const fileRoute = source("app/api/uploads/file/route.ts");
  const metadataRoute = source("app/api/uploads/route.ts");
  const deleteRoute = source("app/api/uploads/[id]/route.ts");
  const limits = source("lib/server/upload-limits.ts");
  const nginx = source("deploy/tencent/nginx-beta.conf");
  assert.match(fileRoute, /assertUploadLimits/);
  assert.match(metadataRoute, /assertUploadLimits/);
  assert.match(limits, /UPLOAD_DAILY_FILE_LIMIT/);
  assert.match(limits, /UPLOAD_USER_CAPACITY_BYTES/);
  assert.match(limits, /UPLOAD_GLOBAL_CAPACITY_BYTES/);
  assert.match(limits, /SUM\(size_bytes\).*FROM uploads WHERE created_by/s);
  assert.doesNotMatch(limits, /SUM\(size_bytes\).*status/s);
  assert.match(deleteRoute, /UPLOAD_IN_USE/);
  assert.match(deleteRoute, /json_each\(v\.facts_json/);
  assert.match(deleteRoute, /rmSync\(target/);
  assert.match(nginx, /limit_req zone=zhongjing_upload/);
});

test("Tencent systemd service uses the validated Node 22 binary", () => {
  const service = source("deploy/tencent/zhongjing-quote.service");
  const deploy = source("deploy/tencent/deploy.sh");
  assert.match(service, /ExecStart=\/usr\/local\/bin\/node22 server\.js/);
  assert.match(deploy, /\[\[ -x \/usr\/local\/bin\/node22 \]\]/);
  assert.match(deploy, /service_node_major < 22/);
});
