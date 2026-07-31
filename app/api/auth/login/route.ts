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
import { badRequest, tooManyRequests, unauthorized } from "@/lib/server/errors";
import {
  assertLoginAllowed,
  clearLoginFailures,
  loginRateIdentity,
  recordLoginFailure,
} from "@/lib/server/login-rate-limit";
import { verifyPassword } from "@/lib/server/password";
import type { UserRole } from "@/lib/server/rbac";
import { requiredEmail } from "@/lib/server/validation";

export const runtime = "nodejs";

const DUMMY_PASSWORD_HASH =
  "scrypt$16384$8$1$iLTuSQlzR4dQFm83lxAMkg$5AsC5HT7EFs-7HUIVyAWNarcjURwll7qPXKZRQ9Du-r5yFEXqYXLTQqTFdTm-XUKIBkvC6-eNtOj8KWDuLm7Wg";

type LoginRow = {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  is_active: number;
};

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJsonObject(request, 32_768);
    const email = requiredEmail(body.email);
    if (
      typeof body.password !== "string" ||
      body.password.length < 1 ||
      body.password.length > 256
    ) {
      badRequest("password长度必须在1到256个字符之间");
    }
    const password = body.password;

    const operationRequestId = requestId(request);
    const database = getSqlite();
    const rateIdentity = loginRateIdentity(request, email);
    assertLoginAllowed(database, rateIdentity, operationRequestId);

    const user = database
      .prepare(
        `SELECT id, email, display_name, password_hash, role, is_active
         FROM users WHERE email = ?`,
      )
      .get(email) as LoginRow | undefined;

    const validPassword = await verifyPassword(
      password,
      user?.password_hash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || user.is_active !== 1 || !validPassword) {
      const failure = recordLoginFailure(
        database,
        rateIdentity,
        operationRequestId,
      );
      if (failure.blocked) {
        tooManyRequests(
          "登录尝试过于频繁，请稍后重试",
          failure.retryAfterSeconds,
          "LOGIN_RATE_LIMITED",
        );
      }
      unauthorized("邮箱或密码错误");
    }

    clearLoginFailures(database, rateIdentity);
    const session = createSession(user.id, request);
    writeAudit({
      actorUserId: user.id,
      action: "auth.login",
      entityType: "session",
      entityId: "current",
      requestId: operationRequestId,
    });

    const response = apiSuccess({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        role: user.role,
      },
    });
    setSessionCookie(response, session);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
