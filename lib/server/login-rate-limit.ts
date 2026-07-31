import "server-only";

import { createHmac } from "node:crypto";
import { writeAudit } from "./audit";
import type { SqliteDatabase } from "./database";
import { tooManyRequests } from "./errors";

const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_WINDOW_MINUTES = 15;
const DEFAULT_BLOCK_MINUTES = 15;

type LoginRateIdentity = {
  emailHash: string;
  ipHash: string;
};

type LoginRateRow = {
  failure_count: number;
  window_started_at: number;
  blocked_until: number | null;
};

function positiveInteger(name: string, fallback: number, max: number): number {
  const configured = Number(process.env[name] ?? "");
  return Number.isSafeInteger(configured) && configured > 0 && configured <= max
    ? configured
    : fallback;
}

function hashSecret(): string {
  const configured = process.env.RATE_LIMIT_HASH_SECRET?.trim();
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("RATE_LIMIT_HASH_SECRET must contain at least 32 characters");
  }
  return "development-only-rate-limit-secret";
}

function digest(label: string, value: string): string {
  return createHmac("sha256", hashSecret())
    .update(label)
    .update("\0")
    .update(value)
    .digest("hex");
}

function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  ).slice(0, 128);
}

function retryAfterSeconds(blockedUntil: number, now: number): number {
  return Math.max(1, Math.ceil((blockedUntil - now) / 1_000));
}

function auditIdentity(identity: LoginRateIdentity): string {
  return `${identity.emailHash.slice(0, 16)}:${identity.ipHash.slice(0, 16)}`;
}

export function loginRateIdentity(
  request: Request,
  normalizedEmail: string,
): LoginRateIdentity {
  return {
    emailHash: digest("email", normalizedEmail),
    ipHash: digest("ip", clientIp(request)),
  };
}

export function assertLoginAllowed(
  database: SqliteDatabase,
  identity: LoginRateIdentity,
  operationRequestId: string,
  now = Date.now(),
): void {
  const row = database
    .prepare(
      `SELECT failure_count, window_started_at, blocked_until
       FROM login_rate_limits
       WHERE email_hash = ? AND ip_hash = ?`,
    )
    .get(identity.emailHash, identity.ipHash) as LoginRateRow | undefined;
  if (!row?.blocked_until || row.blocked_until <= now) return;

  writeAudit(
    {
      action: "auth.login.blocked",
      entityType: "auth_guard",
      entityId: auditIdentity(identity),
      after: {
        emailHash: identity.emailHash.slice(0, 16),
        ipHash: identity.ipHash.slice(0, 16),
        failureCount: row.failure_count,
      },
      requestId: operationRequestId,
    },
    database,
  );
  tooManyRequests(
    "登录尝试过于频繁，请稍后重试",
    retryAfterSeconds(row.blocked_until, now),
    "LOGIN_RATE_LIMITED",
  );
}

export function recordLoginFailure(
  database: SqliteDatabase,
  identity: LoginRateIdentity,
  operationRequestId: string,
  now = Date.now(),
): { blocked: boolean; retryAfterSeconds: number } {
  const maxFailures = positiveInteger(
    "LOGIN_MAX_FAILURES",
    DEFAULT_MAX_FAILURES,
    100,
  );
  const windowMs =
    positiveInteger("LOGIN_WINDOW_MINUTES", DEFAULT_WINDOW_MINUTES, 1_440) *
    60_000;
  const blockMs =
    positiveInteger("LOGIN_BLOCK_MINUTES", DEFAULT_BLOCK_MINUTES, 10_080) *
    60_000;

  return database.transaction(() => {
    const previous = database
      .prepare(
        `SELECT failure_count, window_started_at, blocked_until
         FROM login_rate_limits
         WHERE email_hash = ? AND ip_hash = ?`,
      )
      .get(identity.emailHash, identity.ipHash) as LoginRateRow | undefined;
    const sameWindow =
      previous !== undefined && now - previous.window_started_at < windowMs;
    const failureCount = sameWindow ? previous.failure_count + 1 : 1;
    const windowStartedAt = sameWindow ? previous.window_started_at : now;
    const blockedUntil =
      failureCount >= maxFailures ? Math.max(previous?.blocked_until ?? 0, now + blockMs) : null;

    database
      .prepare(
        `INSERT INTO login_rate_limits (
          email_hash, ip_hash, failure_count, window_started_at,
          blocked_until, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(email_hash, ip_hash) DO UPDATE SET
          failure_count = excluded.failure_count,
          window_started_at = excluded.window_started_at,
          blocked_until = excluded.blocked_until,
          updated_at = excluded.updated_at`,
      )
      .run(
        identity.emailHash,
        identity.ipHash,
        failureCount,
        windowStartedAt,
        blockedUntil,
        now,
      );
    database
      .prepare("DELETE FROM login_rate_limits WHERE updated_at < ?")
      .run(now - 30 * 24 * 60 * 60 * 1_000);

    writeAudit(
      {
        action: blockedUntil ? "auth.login.blocked" : "auth.login.failed",
        entityType: "auth_guard",
        entityId: auditIdentity(identity),
        after: {
          emailHash: identity.emailHash.slice(0, 16),
          ipHash: identity.ipHash.slice(0, 16),
          failureCount,
        },
        requestId: operationRequestId,
      },
      database,
    );
    return {
      blocked: blockedUntil !== null,
      retryAfterSeconds: blockedUntil
        ? retryAfterSeconds(blockedUntil, now)
        : 0,
    };
  })();
}

export function clearLoginFailures(
  database: SqliteDatabase,
  identity: LoginRateIdentity,
): void {
  database
    .prepare(
      "DELETE FROM login_rate_limits WHERE email_hash = ? AND ip_hash = ?",
    )
    .run(identity.emailHash, identity.ipHash);
}
