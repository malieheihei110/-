import "server-only";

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
  return (
    user.role === "admin" ||
    (user.role === "sales" && ownerUserId === user.id)
  );
}

export function canReviewStage(
  user: AuthenticatedUser,
  stage: "technical" | "commercial",
): boolean {
  if (user.role === "admin") return true;
  if (stage === "technical") return user.role === "technical_reviewer";
  return user.role === "commercial_approver";
}
