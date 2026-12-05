import { redirect } from "next/navigation";
import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";
import { UnsavedGuard } from "@/components/shell/UnsavedGuard";
import { AuthShell, SetupRequired } from "@/app/login/AuthShell";
import { getSessionProfile, ROLE_LABELS } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // First-admin setup gate runs alongside the session lookup (one round trip, not two).
  const supabase = await createClient();
  const [session, { data: hasSuperAdmin, error }] = await Promise.all([
    getSessionProfile(),
    supabase.rpc("has_super_admin"),
  ]);
  if (!session) redirect("/login");
  const { profile } = session;

  // fail closed if no active Super Admin exists
  if (error || hasSuperAdmin !== true) {
    return (
      <AuthShell>
        <SetupRequired />
      </AuthShell>
    );
  }

  return (
    <div className="flex h-dvh">
      {/* mobile nav drawer: the ☰ label in the Topbar toggles this; the
          Sidebar and backdrop read it via peer-checked */}
      <input id="nav-toggle" type="checkbox" className="peer sr-only" aria-label="Menu" />
      <Sidebar name={profile.name} roleLabel={ROLE_LABELS[profile.role_key]} />
      <label
        htmlFor="nav-toggle"
        aria-hidden="true"
        className="fixed inset-0 z-30 hidden bg-black/40 peer-checked:block md:peer-checked:hidden"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <div data-guard-root className="flex-1 overflow-y-auto px-4 py-4 md:px-6 md:py-[22px]">
          {children}
        </div>
      </div>
      <UnsavedGuard />
    </div>
  );
}
