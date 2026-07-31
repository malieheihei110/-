export type ApprovalStage = "technical" | "commercial";

export type ApprovalRole =
  | "sales"
  | "technical_reviewer"
  | "commercial_approver"
  | "admin";

export function canUserReviewApprovalStage(
  role: ApprovalRole,
  stage: ApprovalStage,
): boolean {
  return stage === "technical"
    ? role === "technical_reviewer"
    : role === "commercial_approver";
}

export function approvalSeparationReason(input: {
  actorUserId: string;
  ownerUserId: string;
  versionCreatedByUserId: string;
  technicalReviewerUserId: string | null;
  stage: ApprovalStage;
}): string | null {
  if (
    input.actorUserId === input.ownerUserId ||
    input.actorUserId === input.versionCreatedByUserId
  ) {
    return "报价创建人不能审核自己的报价";
  }

  if (input.stage === "commercial") {
    if (!input.technicalReviewerUserId) {
      return "缺少已通过的技术审核记录，不能进行商务审批";
    }
    if (input.actorUserId === input.technicalReviewerUserId) {
      return "技术审核人与商务审批人必须是不同账号";
    }
  }

  return null;
}
