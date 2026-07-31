import { apiError, apiSuccess } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { readAiStatus } from "@/lib/server/openai-responses";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requireUser();
    return apiSuccess(readAiStatus());
  } catch (error) {
    return apiError(error);
  }
}
