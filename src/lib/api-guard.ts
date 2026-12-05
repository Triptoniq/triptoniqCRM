import type { Role, SessionProfile } from "@/lib/auth";

export type GuardResult =
  | { ok: true; session: SessionProfile }
  | { ok: false; error: string };

/** How the guard finds the caller. Injectable so this module can be unit
 *  tested without the Supabase / next-headers chain. */
export type SessionLookup = () => Promise<SessionProfile | null>;

/**
 * Default lookup. Imported lazily — a static import would pull
 * `@/lib/supabase/server` (and `next/headers`) into every consumer of this
 * module, including the test runner.
 */
const defaultLookup: SessionLookup = async () => {
  const { getSessionProfile } = await import("@/lib/auth");
  return getSessionProfile();
};

/**
 * Fail-closed role check for server actions. No session, inactive profile,
 * or a role outside `roles` → denied. RLS stays the authority for anything
 * done with the user client; this guard is REQUIRED before any service-role
 * (RLS-bypassing) call.
 *
 * Roles are matched exactly — `super_admin` is NOT implicitly allowed, so
 * every action names every role that may run it.
 */
export async function requireRole(
  roles: readonly Role[],
  lookup: SessionLookup = defaultLookup,
): Promise<GuardResult> {
  const session = await lookup();
  if (!session) return { ok: false, error: "Not signed in." };
  // getSessionProfile() already drops inactive profiles; re-checking here
  // keeps the guard fail-closed on its own terms whatever the lookup returns.
  if (!session.profile.active)
    return { ok: false, error: "Your account is no longer active." };
  if (!roles.includes(session.profile.role_key))
    return { ok: false, error: "You don't have permission to do that." };
  return { ok: true, session };
}
