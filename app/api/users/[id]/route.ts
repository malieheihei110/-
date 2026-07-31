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
import { badRequest, conflict, forbidden, notFound } from "@/lib/server/errors";
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/server/password";
import { USER_ROLES, type UserRole } from "@/lib/server/rbac";
import {
  enumValue,
  optionalBoolean,
  requiredString,
} from "@/lib/server/validation";

export const runtime = "nodejs";

type UserRow = {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  is_active: number;
  created_at: number;
  updated_at: number;
};

function readUser(id: string): UserRow {
  const row = getSqlite()
    .prepare(
      `SELECT id, email, display_name, password_hash, role, is_active,
              created_at, updated_at
       FROM users WHERE id = ?`,
    )
    .get(id) as UserRow | undefined;
  if (!row) notFound("用户不存在");
  return row;
}

function publicUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    if (actor.role !== "admin" && actor.id !== id) forbidden();
    return apiSuccess(publicUser(readUser(id)));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    const { id } = await context.params;
    if (actor.role !== "admin" && actor.id !== id) forbidden();

    const body = await readJsonObject(request, 32_768);
    const database = getSqlite();
    const before = readUser(id);

    const nextDisplayName =
      body.displayName === undefined
        ? before.display_name
        : requiredString(body.displayName, "displayName", { max: 80 });
    let nextRole = before.role;
    let nextIsActive = before.is_active === 1;

    if (body.role !== undefined || body.isActive !== undefined) {
      if (actor.role !== "admin") forbidden();
      if (body.role !== undefined) {
        nextRole = enumValue(body.role, "role", USER_ROLES);
      }
      const requestedActive = optionalBoolean(body.isActive, "isActive");
      if (requestedActive !== null) nextIsActive = requestedActive;
    }

    let nextPasswordHash = before.password_hash;
    const passwordChanged = body.password !== undefined;
    if (passwordChanged) {
      const password = validatePasswordPolicy(body.password);
      if (actor.id === id) {
        const currentPassword = requiredString(
          body.currentPassword,
          "currentPassword",
          { min: 1, max: 256 },
        );
        if (!(await verifyPassword(currentPassword, before.password_hash))) {
          forbidden("当前密码错误");
        }
      }
      nextPasswordHash = await hashPassword(password);
    }

    if (
      nextDisplayName === before.display_name &&
      nextRole === before.role &&
      nextIsActive === (before.is_active === 1) &&
      !passwordChanged
    ) {
      badRequest("没有需要更新的字段");
    }

    const removesActiveAdmin =
      before.role === "admin" &&
      before.is_active === 1 &&
      (nextRole !== "admin" || !nextIsActive);
    if (removesActiveAdmin) {
      const activeAdmins = database
        .prepare(
          "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1",
        )
        .get() as { count: number };
      if (activeAdmins.count <= 1) {
        conflict("不能停用或降级最后一个有效管理员", "LAST_ADMIN");
      }
    }

    const now = Date.now();
    const operationRequestId = requestId(request);
    database.transaction(() => {
      database
        .prepare(
          `UPDATE users
           SET display_name = ?, password_hash = ?, role = ?,
               is_active = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextDisplayName,
          nextPasswordHash,
          nextRole,
          nextIsActive ? 1 : 0,
          now,
          id,
        );

      if (!nextIsActive || passwordChanged) {
        database
          .prepare(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
          )
          .run(now, id);
      }

      writeAudit(
        {
          actorUserId: actor.id,
          action: "user.update",
          entityType: "user",
          entityId: id,
          before: publicUser(before),
          after: {
            id,
            email: before.email,
            displayName: nextDisplayName,
            role: nextRole,
            isActive: nextIsActive,
            passwordChanged,
          },
          requestId: operationRequestId,
        },
        database,
      );
    })();

    return apiSuccess(publicUser(readUser(id)));
  } catch (error) {
    return apiError(error);
  }
}
