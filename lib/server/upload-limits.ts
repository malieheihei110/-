import "server-only";

import type { SqliteDatabase } from "./database";
import { conflict, tooManyRequests } from "./errors";

const DAY_MS = 24 * 60 * 60 * 1_000;

function configuredPositiveInteger(
  name: string,
  fallback: number,
  max: number,
): number {
  const configured = Number(process.env[name] ?? "");
  return Number.isSafeInteger(configured) && configured > 0 && configured <= max
    ? configured
    : fallback;
}

export function assertUploadLimits(
  database: SqliteDatabase,
  userId: string,
  incomingBytes: number,
  now = Date.now(),
): void {
  const dailyLimit = configuredPositiveInteger(
    "UPLOAD_DAILY_FILE_LIMIT",
    50,
    10_000,
  );
  const userCapacity = configuredPositiveInteger(
    "UPLOAD_USER_CAPACITY_BYTES",
    512 * 1024 * 1024,
    Number.MAX_SAFE_INTEGER,
  );
  const globalCapacity = configuredPositiveInteger(
    "UPLOAD_GLOBAL_CAPACITY_BYTES",
    10 * 1024 * 1024 * 1024,
    Number.MAX_SAFE_INTEGER,
  );
  const dayStart = now - DAY_MS;
  const daily = database
    .prepare(
      `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
       FROM uploads
       WHERE created_by = ? AND created_at >= ?`,
    )
    .get(userId, dayStart) as { count: number; oldest: number | null };
  if (daily.count >= dailyLimit) {
    const retryAfter = daily.oldest
      ? Math.max(1, Math.ceil((daily.oldest + DAY_MS - now) / 1_000))
      : Math.ceil(DAY_MS / 1_000);
    tooManyRequests(
      "已达到24小时上传次数上限，请稍后重试",
      retryAfter,
      "UPLOAD_DAILY_LIMIT",
    );
  }

  const userUsage = database
    .prepare(
      "SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM uploads WHERE created_by = ?",
    )
    .get(userId) as { bytes: number };
  if (userUsage.bytes + incomingBytes > userCapacity) {
    conflict("已达到当前账号上传容量上限", "UPLOAD_USER_CAPACITY_EXCEEDED");
  }

  const globalUsage = database
    .prepare("SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM uploads")
    .get() as { bytes: number };
  if (globalUsage.bytes + incomingBytes > globalCapacity) {
    conflict("系统上传容量不足，请联系管理员", "UPLOAD_GLOBAL_CAPACITY_EXCEEDED");
  }
}
