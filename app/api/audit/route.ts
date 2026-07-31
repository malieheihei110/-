import { apiError, apiSuccess } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { getSqlite } from "@/lib/server/database";
import { requireRole } from "@/lib/server/rbac";
import { pagination } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    requireRole(actor, "admin");
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);
    const quoteId = url.searchParams.get("quoteId")?.trim() || null;
    const entityType = url.searchParams.get("entityType")?.trim() || null;
    const actorUserId = url.searchParams.get("actorUserId")?.trim() || null;

    const conditions: string[] = [];
    const parameters: unknown[] = [];
    if (quoteId) {
      conditions.push("quote_id = ?");
      parameters.push(quoteId);
    }
    if (entityType) {
      conditions.push("entity_type = ?");
      parameters.push(entityType);
    }
    if (actorUserId) {
      conditions.push("actor_user_id = ?");
      parameters.push(actorUserId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const database = getSqlite();
    const items = database
      .prepare(
        `SELECT
          id,
          quote_id AS quoteId,
          actor_user_id AS actorUserId,
          action,
          entity_type AS entityType,
          entity_id AS entityId,
          before_json AS beforeJson,
          after_json AS afterJson,
          request_id AS requestId,
          created_at AS createdAt
        FROM audit_logs
        ${where}
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset)
      .map((row) => {
        const item = row as {
          beforeJson: string | null;
          afterJson: string | null;
          [key: string]: unknown;
        };
        return {
          ...item,
          before: item.beforeJson ? JSON.parse(item.beforeJson) : null,
          after: item.afterJson ? JSON.parse(item.afterJson) : null,
          beforeJson: undefined,
          afterJson: undefined,
        };
      });
    const total = database
      .prepare(`SELECT COUNT(*) AS count FROM audit_logs ${where}`)
      .get(...parameters) as { count: number };

    return apiSuccess({ items, total: total.count, limit, offset });
  } catch (error) {
    return apiError(error);
  }
}
