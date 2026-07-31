import "server-only";

import { getSqlite, type SqliteDatabase } from "./database";

type AuditEvent = {
  quoteId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  requestId: string;
};

function auditJson(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const encoded = JSON.stringify(value);
  return encoded.length <= 100_000
    ? encoded
    : JSON.stringify({ truncated: true });
}

export function writeAudit(
  event: AuditEvent,
  database: SqliteDatabase = getSqlite(),
): void {
  database
    .prepare(
      `INSERT INTO audit_logs (
        id, quote_id, actor_user_id, action, entity_type, entity_id,
        before_json, after_json, request_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      crypto.randomUUID(),
      event.quoteId ?? null,
      event.actorUserId ?? null,
      event.action,
      event.entityType,
      event.entityId,
      auditJson(event.before),
      auditJson(event.after),
      event.requestId,
      Date.now(),
    );
}
