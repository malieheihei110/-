import { apiError, apiSuccess } from "@/lib/server/api";
import { getCurrentUser } from "@/lib/server/auth";

export const runtime = "nodejs";

export async function GET() {
  try {
    const user = await getCurrentUser();
    return apiSuccess({ authenticated: Boolean(user), user });
  } catch (error) {
    return apiError(error);
  }
}
