import {
  apiError,
  apiSuccess,
  assertSameOrigin,
  readJsonObject,
  requestId,
} from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { researchCompanyPublicInfo } from "@/lib/server/company-research";
import { requireRole } from "@/lib/server/rbac";
import { requiredString } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    requireRole(actor, "sales", "admin");
    const body = await readJsonObject(request);
    const companyName = requiredString(body.companyName, "companyName", {
      min: 2,
      max: 200,
    });
    const operationRequestId = requestId(request);
    const result = await researchCompanyPublicInfo(companyName);

    writeAudit({
      actorUserId: actor.id,
      action: "ai.company_research",
      entityType: "company_research",
      entityId: operationRequestId,
      after: {
        status: result.status,
        provider: result.provider,
        queryLength: result.query.length,
        sourceCount: result.sources.length,
        requiresHumanConfirmation: true,
      },
      requestId: operationRequestId,
    });

    return apiSuccess({
      ...result,
      requiresHumanConfirmation: true,
    });
  } catch (error) {
    return apiError(error);
  }
}
