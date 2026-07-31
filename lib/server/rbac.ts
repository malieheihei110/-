import "server-only";

import { canUserReviewApprovalStage } from "@/lib/quote/approval-separation";
import { forbidden } from "./errors";

export const USER_ROLES = [
  "sales",
  "technical_reviewer",
  "commercial_approver",
  "admin",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export type AuthenticatedUser = {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
};

export function requireRole(
  user: AuthenticatedUser,
  ...roles: UserRole[]
): void {
  if (!roles.includes(user.role)) {
    forbidden();
  }
}

export function canReadQuote(
  user: AuthenticatedUser,
  ownerUserId: string,
): boolean {
  return user.role !== "sales" || ownerUserId === user.id;
}

export function canEditQuote(
  user: AuthenticatedUser,
  ownerUserId: string,
): boolean {
  return user.role === "sales" && ownerUserId === user.id;
}

export function canReviewStage(
  user: AuthenticatedUser,
  stage: "technical" | "commercial",
): boolean {
  return canUserReviewApprovalStage(user.role, stage);
}
