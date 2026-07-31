import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { getSqlite } from "./database";
import { unauthorized } from "./errors";
import type { AuthenticatedUser, UserRole } from "./rbac";

const COOKIE_NAME =
  process.env.SESSION_COOKIE_NAME?.trim() || "zhongjing_session";
const DEFAULT_SESSION_HOURS = 8;

type SessionRow = {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
};

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function sessionDurationMs(): number {
  const configured = Number(process.env.SESSION_TTL_HOURS ?? "");
  const hours =
    Number.isFinite(configured) && configured >= 1 && configured <= 168
      ? configured
      : DEFAULT_SESSION_HOURS;
  return hours * 60 * 60 * 1000;
}

function secureSessionCookie(): boolean {
  const configured = process.env.SESSION_COOKIE_SECURE?.trim().toLowerCase();
  if (configured === "true") return true;
  if (configured === "false") return false;
  return process.env.NODE_ENV === "production";
}

function requestIp(request: Request): string | null {
  const candidate =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim();
  return candidate ? candidate.slice(0, 128) : null;
}

export function createSession(
  userId: string,
  request: Request,
): { token: string; expiresAt: number } {
  const database = getSqlite();
  const now = Date.now();
  const expiresAt = now + sessionDurationMs();
  const token = randomBytes(32).toString("base64url");

  database
    .prepare(
      `INSERT INTO sessions (
        token_hash, user_id, created_at, expires_at, last_seen_at,
        ip_address, user_agent
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      tokenHash(token),
      userId,
      now,
      expiresAt,
      now,
      requestIp(request),
      request.headers.get("user-agent")?.slice(0, 512) ?? null,
    );

  database
    .prepare(
      "DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL",
    )
    .run(now);

  return { token, expiresAt };
}

export function setSessionCookie(
  response: NextResponse,
  session: { token: string; expiresAt: number },
): void {
  response.cookies.set({
    name: COOKIE_NAME,
    value: session.token,
    httpOnly: true,
    secure: secureSessionCookie(),
    sameSite: "lax",
    path: "/",
    expires: new Date(session.expiresAt),
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: secureSessionCookie(),
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
  });
}

export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return;
  getSqlite()
    .prepare(
      "UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    )
    .run(Date.now(), tokenHash(token));
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token || token.length < 40 || token.length > 128) return null;

  const now = Date.now();
  const row = getSqlite()
    .prepare(
      `SELECT
        u.id,
        u.email,
        u.display_name,
        u.role
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
        AND s.revoked_at IS NULL
        AND s.expires_at > ?
        AND u.is_active = 1`,
    )
    .get(tokenHash(token), now) as SessionRow | undefined;

  if (!row) return null;

  getSqlite()
    .prepare(
      `UPDATE sessions
       SET last_seen_at = ?
       WHERE token_hash = ? AND last_seen_at < ?`,
    )
    .run(now, tokenHash(token), now - 5 * 60 * 1000);

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function requireUser(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) unauthorized();
  return user;
}
