import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { approvalSeparationReason } from "@/lib/quote/approval-separation";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { conflict, notFound } from "@/lib/server/errors";
import { canReviewStage } from "@/lib/server/rbac";
import {
  enumValue,
  optionalString,
  requiredInteger,
} from "@/lib/server/validation";

export const runtime = "nodejs";

type ApprovalRow = {
  id: string;
  quote_version_id: string;
  stage: "technical" | "commercial";
  status: "pending" | "approved" | "rejected" | "cancelled";
  requested_by: string;
  quote_id: string;
  owner_user_id: string;
  version_created_by: string;
  technical_reviewer_user_id: string | null;
  quote_status: string;
  quote_revision: number;
  quote_version: number;
};

function readApproval(id: string): ApprovalRow {
  const row = getSqlite()
    .prepare(
      `SELECT
        a.id,
        a.quote_version_id,
        a.stage,
        a.status,
        a.requested_by,
        q.id AS quote_id,
        q.owner_user_id,
        v.created_by AS version_created_by,
        (
          SELECT technical.decided_by
          FROM approval_requests technical
          WHERE technical.quote_version_id = a.quote_version_id
            AND technical.stage = 'technical'
            AND technical.status = 'approved'
          ORDER BY technical.decided_at DESC
          LIMIT 1
        ) AS technical_reviewer_user_id,
        q.status AS quote_status,
        q.revision AS quote_revision,
        v.version_no AS quote_version
      FROM approval_requests a
      JOIN quote_versions v ON v.id = a.quote_version_id
      JOIN quotes q ON q.id = v.quote_id
      WHERE a.id = ?`,
    )
    .get(id) as ApprovalRow | undefined;
  if (!row) notFound("审批请求不存在");
  return row;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    const body = await readJsonObject(request, 32_768);
    const decision = enumValue(body.decision, "decision", [
      "approved",
      "rejected",
    ] as const);
    const decisionNote = optionalString(
      body.decisionNote,
      "decisionNote",
      1_000,
    );
    const expectedRevision = requiredInteger(
      body.expectedRevision,
      "expectedRevision",
      { min: 1 },
    );
    if (decision === "rejected" && !decisionNote) {
      conflict("驳回审批时必须填写原因", "DECISION_NOTE_REQUIRED");
    }

    const approval = readApproval(id);
    if (!canReviewStage(actor, approval.stage)) {
      conflict("当前角色不能处理该审批阶段", "REVIEW_ROLE_MISMATCH");
    }
    const separationReason = approvalSeparationReason({
      actorUserId: actor.id,
      ownerUserId: approval.owner_user_id,
      versionCreatedByUserId: approval.version_created_by,
      technicalReviewerUserId: approval.technical_reviewer_user_id,
      stage: approval.stage,
    });
    if (separationReason) {
      conflict(separationReason, "APPROVAL_SEPARATION_REQUIRED");
    }
    if (approval.status !== "pending") {
      conflict("该审批已经处理", "APPROVAL_ALREADY_DECIDED");
    }
    if (approval.quote_revision !== expectedRevision) {
      conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
    }
    if (
      approval.stage === "technical" &&
      approval.quote_status !== "technical_review"
    ) {
      conflict("报价已不处于技术复核状态", "QUOTE_STATE_CHANGED");
    }
    if (
      approval.stage === "commercial" &&
      approval.quote_status !== "commercial_approval"
    ) {
      conflict("报价已不处于商务审批状态", "QUOTE_STATE_CHANGED");
    }

    const nextQuoteStatus =
      decision === "rejected"
        ? "rejected"
        : approval.stage === "technical"
          ? "commercial_approval"
          : "approved";
    const now = Date.now();
    const operationRequestId = requestId(request);
    const database = getSqlite();
    database.transaction(() => {
      const approvalUpdated = database
        .prepare(
          `UPDATE approval_requests
           SET status = ?, decided_by = ?, decision_note = ?, decided_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(decision, actor.id, decisionNote, now, id);
      if (approvalUpdated.changes !== 1) {
        conflict("该审批已经由其他人处理", "APPROVAL_ALREADY_DECIDED");
      }
      const quoteUpdated = database
        .prepare(
          `UPDATE quotes
           SET status = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .run(nextQuoteStatus, now, approval.quote_id, expectedRevision);
      if (quoteUpdated.changes !== 1) {
        conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
      }
      writeAudit(
        {
          quoteId: approval.quote_id,
          actorUserId: actor.id,
          action: "approval.decide",
          entityType: "approval",
          entityId: id,
          before: {
            stage: approval.stage,
            status: approval.status,
            quoteStatus: approval.quote_status,
            revision: approval.quote_revision,
          },
          after: {
            stage: approval.stage,
            status: decision,
            decisionNote,
            quoteStatus: nextQuoteStatus,
            revision: expectedRevision + 1,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess({
      id,
      quoteId: approval.quote_id,
      quoteVersion: approval.quote_version,
      stage: approval.stage,
      status: decision,
      decisionNote,
      quoteStatus: nextQuoteStatus,
      quoteRevision: expectedRevision + 1,
    });
  } catch (error) {
    return apiError(error);
  }
}
