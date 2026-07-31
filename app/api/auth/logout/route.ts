import { apiError, apiSuccess, assertSameOrigin, requestId } from "@/lib/server/api";
import {
  clearSessionCookie,
  getCurrentUser,
  revokeCurrentSession,
} from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await getCurrentUser();
    await revokeCurrentSession();
    if (user) {
      writeAudit({
        actorUserId: user.id,
        action: "auth.logout",
        entityType: "session",
        entityId: "current",
        requestId: requestId(request),
      });
    }

    const response = apiSuccess({ loggedOut: true });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
