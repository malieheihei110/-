import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { conflict } from "@/lib/server/errors";
import {
  assertCanEditQuote,
  assertCanReadQuote,
  readQuote,
} from "@/lib/server/quotes";
import {
  enumValue,
  pagination,
  requiredInteger,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

const APPROVAL_STAGES = ["technical", "commercial"] as const;
const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
] as const;

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const stage = url.searchParams.get("stage")
      ? enumValue(url.searchParams.get("stage"), "stage", APPROVAL_STAGES)
      : null;
    const status = url.searchParams.get("status")
      ? enumValue(url.searchParams.get("status"), "status", APPROVAL_STATUSES)
      : null;
    const quoteId = url.searchParams.get("quoteId")?.trim() || null;

    const conditions: string[] = [];
    const parameters: unknown[] = [];
    if (actor.role === "sales") {
      conditions.push("q.owner_user_id = ?");
      parameters.push(actor.id);
    } else if (actor.role === "technical_reviewer") {
      conditions.push("a.stage = 'technical'");
    } else if (actor.role === "commercial_approver") {
      conditions.push("a.stage = 'commercial'");
    }
    if (stage) {
      conditions.push("a.stage = ?");
      parameters.push(stage);
    }
    if (status) {
      conditions.push("a.status = ?");
      parameters.push(status);
    }
    if (quoteId) {
      conditions.push("q.id = ?");
      parameters.push(quoteId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          a.id,
          a.stage,
          a.status,
          a.requested_by AS requestedBy,
          a.decided_by AS decidedBy,
          a.decision_note AS decisionNote,
          a.created_at AS createdAt,
          a.decided_at AS decidedAt,
          v.id AS quoteVersionId,
          v.version_no AS quoteVersion,
          v.total_amount_fen AS totalAmountFen,
          q.id AS quoteId,
          q.quote_no AS quoteNo,
          q.customer_name AS customerName,
          q.owner_user_id AS ownerUserId,
          v.created_by AS versionCreatedByUserId,
          (
            SELECT technical.decided_by
            FROM approval_requests technical
            WHERE technical.quote_version_id = a.quote_version_id
              AND technical.stage = 'technical'
              AND technical.status = 'approved'
            ORDER BY technical.decided_at DESC
            LIMIT 1
          ) AS technicalReviewerUserId,
          q.revision AS quoteRevision
        FROM approval_requests a
        JOIN quote_versions v ON v.id = a.quote_version_id
        JOIN quotes q ON q.id = v.quote_id
        ${where}
        ORDER BY a.created_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM approval_requests a
         JOIN quote_versions v ON v.id = a.quote_version_id
         JOIN quotes q ON q.id = v.quote_id
         ${where}`,
      )
      .get(...parameters) as { count: number };

    return apiSuccess({ items, total: total.count, limit, offset });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const body = await readJsonObject(request, 32_768);
    const quoteId = requiredString(body.quoteId, "quoteId", { max: 64 });
    const stage = enumValue(body.stage, "stage", APPROVAL_STAGES);
    const expectedRevision = requiredInteger(
      body.expectedRevision,
      "expectedRevision",
      { min: 1 },
    );
    const quote = readQuote(quoteId);
    assertCanReadQuote(actor, quote);
    assertCanEditQuote(actor, quote);

    if (stage === "technical" && quote.status !== "scope_confirmed") {
      conflict(
        "只有完成范围确认的报价才能提交技术复核",
        "INVALID_APPROVAL_STAGE",
      );
    }
    if (stage === "commercial" && quote.status !== "commercial_approval") {
      conflict(
        "只有技术复核通过的报价才能提交商务审批",
        "INVALID_APPROVAL_STAGE",
      );
    }

    const database = getSqlite();
    const version = database
      .prepare(
        "SELECT id FROM quote_versions WHERE quote_id = ? AND version_no = ?",
      )
      .get(quoteId, quote.current_version) as { id: string } | undefined;
    if (!version) conflict("报价当前版本不存在", "VERSION_MISSING");

    const pending = database
      .prepare(
        `SELECT 1 FROM approval_requests
         WHERE quote_version_id = ? AND stage = ? AND status = 'pending'`,
      )
      .get(version.id, stage);
    if (pending) conflict("该审批阶段已经有待处理请求", "APPROVAL_PENDING");

    const approvalId = crypto.randomUUID();
    const now = Date.now();
    const nextQuoteStatus =
      stage === "technical" ? "technical_review" : "commercial_approval";
    const operationRequestId = requestId(request);
    database.transaction(() => {
      const updated = database
        .prepare(
          `UPDATE quotes
           SET status = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .run(nextQuoteStatus, now, quoteId, expectedRevision);
      if (updated.changes !== 1) {
        conflict("报价已被其他人修改，请刷新后重试", "REVISION_CONFLICT");
      }
      database
        .prepare(
          `INSERT INTO approval_requests (
            id, quote_version_id, stage, status, requested_by, created_at
          ) VALUES (?, ?, ?, 'pending', ?, ?)`,
        )
        .run(approvalId, version.id, stage, actor.id, now);
      writeAudit(
        {
          quoteId,
          actorUserId: actor.id,
          action: "approval.request",
          entityType: "approval",
          entityId: approvalId,
          before: {
            quoteStatus: quote.status,
            revision: quote.revision,
          },
          after: {
            stage,
            status: "pending",
            quoteStatus: nextQuoteStatus,
            revision: expectedRevision + 1,
            quoteVersion: quote.current_version,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      {
        id: approvalId,
        quoteId,
        quoteVersion: quote.current_version,
        stage,
        status: "pending",
        quoteStatus: nextQuoteStatus,
        quoteRevision: expectedRevision + 1,
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
