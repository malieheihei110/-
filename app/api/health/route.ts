import { apiError, apiSuccess } from "@/lib/server/api";
import { getSqlite } from "@/lib/server/database";

export const runtime = "nodejs";

export async function GET() {
  try {
    const database = getSqlite();
    database.prepare("SELECT 1").get();
    const users = database
      .prepare("SELECT COUNT(*) AS count FROM users")
      .get() as { count: number };
    return apiSuccess({
      status: "healthy",
      database: "sqlite",
      initialized: users.count > 0,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return apiError(error);
  }
}
