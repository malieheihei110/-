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
import { hashPassword, validatePasswordPolicy } from "@/lib/server/password";
import { requireRole, USER_ROLES } from "@/lib/server/rbac";
import {
  enumValue,
  pagination,
  requiredEmail,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    requireRole(actor, "admin");
    const url = new URL(request.url);
    const { limit, offset } = pagination(url.searchParams);

    const database = getSqlite();
    const users = database
      .prepare(
        `SELECT
          id,
          email,
          display_name AS displayName,
          role,
          is_active AS isActive,
          created_at AS createdAt,
          updated_at AS updatedAt
        FROM users
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?`,
      )
      .all(limit, offset);
    const total = database
      .prepare("SELECT COUNT(*) AS count FROM users")
      .get() as { count: number };

    return apiSuccess({ items: users, total: total.count, limit, offset });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    requireRole(actor, "admin");
    const body = await readJsonObject(request, 32_768);
    const email = requiredEmail(body.email);
    const displayName = requiredString(body.displayName, "displayName", {
      max: 80,
    });
    const role = enumValue(body.role, "role", USER_ROLES);
    const password = validatePasswordPolicy(body.password);
    const passwordHash = await hashPassword(password);

    const database = getSqlite();
    if (
      database.prepare("SELECT 1 FROM users WHERE email = ?").get(email) !==
      undefined
    ) {
      conflict("该邮箱已存在", "EMAIL_EXISTS");
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const operationRequestId = requestId(request);
    database.transaction(() => {
      database
        .prepare(
          `INSERT INTO users (
            id, email, display_name, password_hash, role,
            is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(id, email, displayName, passwordHash, role, now, now);

      writeAudit(
        {
          actorUserId: actor.id,
          action: "user.create",
          entityType: "user",
          entityId: id,
          after: { email, displayName, role, isActive: true },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(
      { id, email, displayName, role, isActive: true },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
