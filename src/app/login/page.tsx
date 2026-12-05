import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { AuthShell, SetupRequired } from "./AuthShell";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in — Travis" };

const ERRORS: Record<string, string> = {
  inactive: "Your account has been deactivated. Contact an administrator.",
  link: "That link is invalid or has expired. Ask an admin for a new one, or use “Forgot password?”.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const { data: hasSuperAdmin, error: gateError } = await supabase.rpc("has_super_admin");

  // Fail closed: if we can't prove a Super Admin exists, show the gate.
  if (gateError || hasSuperAdmin !== true) {
    return (
      <AuthShell>
        <SetupRequired />
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <LoginForm initialError={(error && ERRORS[error]) || null} />
    </AuthShell>
  );
}
