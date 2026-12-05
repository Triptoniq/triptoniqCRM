import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Role = "super_admin" | "admin" | "sales" | "ops" | "hr";

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  sales: "Sales",
  ops: "Operations",
  hr: "HR",
};

export type SessionProfile = {
  user: { id: string; email: string | null };
  profile: {
    id: string;
    role_key: Role;
    name: string;
    email: string;
    active: boolean;
  };
};

/** Server-only. Returns the signed-in user + their active profile, or null.
 *  cache(): the layout, the page and the bell share one lookup per request
 *  (was two auth + profile round trips each). */
export const getSessionProfile = cache(async function getSessionProfile(): Promise<SessionProfile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, role_key, name, email, active")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.active) return null;

  return {
    user: { id: user.id, email: user.email ?? null },
    profile: profile as SessionProfile["profile"],
  };
});
