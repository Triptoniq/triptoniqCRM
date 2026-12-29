import type { Role } from "@/lib/auth";

/** Roles that must sign in with a second factor (authenticator app). */
export const MFA_ROLES: readonly Role[] = ["super_admin", "admin"];

export type MfaStep = "enroll" | "verify" | null;

/**
 * Pure routing rule, shared by the proxy and the login pages.
 * - non-admin, or admin already at aal2 → null (nothing to do)
 * - admin with a verified factor but an aal1 session → "verify"
 * - admin with no verified factor → "enroll"
 */
export function mfaStep(
  role: Role,
  currentLevel: string | null | undefined,
  nextLevel: string | null | undefined,
): MfaStep {
  if (!MFA_ROLES.includes(role)) return null;
  if (currentLevel === "aal2") return null;
  return nextLevel === "aal2" ? "verify" : "enroll";
}
