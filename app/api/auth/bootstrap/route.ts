import { createHash, timingSafeEqual } from "node:crypto";
import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { createSession, setSessionCookie } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { conflict, forbidden } from "@/lib/server/errors";
import { hashPassword, validatePasswordPolicy } from "@/lib/server/password";
import { requiredEmail, requiredString } from "@/lib/server/validation";

export const runtime = "nodejs";

function matchesBootstrapToken(provided: string, configured: string): boolean {
  const providedHash = createHash("sha256").update(provided).digest();
  const configuredHash = createHash("sha256").update(configured).digest();
  return timingSafeEqual(providedHash, configuredHash);
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const configuredToken = process.env.BOOTSTRAP_TOKEN;
    const providedToken = request.headers.get("x-bootstrap-token") ?? "";
    if (
      !configuredToken ||
      configuredToken.length < 32 ||
      !matchesBootstrapToken(providedToken, configuredToken)
    ) {
      forbidden("管理员初始化令牌无效");
    }

    const body = await readJsonObject(request, 32_768);
    const email = requiredEmail(body.email);
    const displayName = requiredString(body.displayName, "displayName", {
      max: 80,
    });
    const password = validatePasswordPolicy(body.password);
    const passwordHash = await hashPassword(password);
    const database = getSqlite();
    const userId = crypto.randomUUID();
    const now = Date.now();
    const operationRequestId = requestId(request);

    database.transaction(() => {
      const count = database
        .prepare("SELECT COUNT(*) AS count FROM users")
        .get() as { count: number };
      if (count.count !== 0) {
        conflict("系统已经完成管理员初始化", "ALREADY_BOOTSTRAPPED");
      }

      database
        .prepare(
          `INSERT INTO users (
            id, email, display_name, password_hash, role,
            is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)`,
        )
        .run(userId, email, displayName, passwordHash, now, now);

      writeAudit(
        {
          actorUserId: userId,
          action: "auth.bootstrap",
          entityType: "user",
          entityId: userId,
          after: { email, displayName, role: "admin" },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    const session = createSession(userId, request);
    const response = apiSuccess(
      {
        user: { id: userId, email, displayName, role: "admin" },
      },
      { status: 201 },
    );
    setSessionCookie(response, session);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
