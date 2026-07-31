import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  approvalSeparationReason,
  canUserReviewApprovalStage,
} from "../lib/quote/approval-separation.ts";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("administrators cannot approve business quotes", () => {
  assert.equal(canUserReviewApprovalStage("admin", "technical"), false);
  assert.equal(canUserReviewApprovalStage("admin", "commercial"), false);
});

test("the quote creator cannot review either approval stage", () => {
  const base = {
    actorUserId: "creator",
    ownerUserId: "creator",
    versionCreatedByUserId: "creator",
    technicalReviewerUserId: null,
  };

  assert.match(
    approvalSeparationReason({ ...base, stage: "technical" }) ?? "",
    /创建人/,
  );
  assert.match(
    approvalSeparationReason({ ...base, stage: "commercial" }) ?? "",
    /创建人/,
  );
});

test("technical and commercial approvals require different users", () => {
  assert.match(
    approvalSeparationReason({
      actorUserId: "reviewer-1",
      ownerUserId: "sales-1",
      versionCreatedByUserId: "sales-1",
      technicalReviewerUserId: "reviewer-1",
      stage: "commercial",
    }) ?? "",
    /技术审核人与商务审批人必须是不同账号/,
  );
  assert.equal(
    approvalSeparationReason({
      actorUserId: "commercial-1",
      ownerUserId: "sales-1",
      versionCreatedByUserId: "sales-1",
      technicalReviewerUserId: "technical-1",
      stage: "commercial",
    }),
    null,
  );
});

test("server routes enforce separation instead of trusting the UI", () => {
  const roleHelpers = source("lib/server/rbac.ts");
  const decisionRoute = source("app/api/approvals/[id]/route.ts");
  const quoteRoute = source("app/api/quotes/route.ts");

  assert.match(roleHelpers, /canUserReviewApprovalStage/);
  assert.doesNotMatch(roleHelpers, /user\.role === "admin"\) return true/);
  assert.match(decisionRoute, /approvalSeparationReason/);
  assert.match(decisionRoute, /owner_user_id/);
  assert.match(decisionRoute, /version_created_by/);
  assert.match(decisionRoute, /technical_reviewer_user_id/);
  assert.match(decisionRoute, /APPROVAL_SEPARATION_REQUIRED/);
  assert.match(quoteRoute, /requireRole\(actor,\s*"sales"\)/);
  assert.doesNotMatch(quoteRoute, /requireRole\(actor,\s*"sales",\s*"admin"\)/);
});
