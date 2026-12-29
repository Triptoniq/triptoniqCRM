import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth";
import { mfaStep } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "../AuthShell";
import { TotpForm } from "../TotpForm";
import { verifyCode } from "../actions";

export const metadata: Metadata = { title: "Two-step verification — Travis" };

export default async function VerifyPage() {
  const session = await getSessionProfile();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const step = mfaStep(session.profile.role_key, aal?.currentLevel, aal?.nextLevel);
  if (step !== "verify") redirect(step ? `/login/${step}` : "/dashboard");

  return (
    <AuthShell>
      <div className="v2-login-card">
        <h2>Two-step verification</h2>
        <p className="sub">Enter the code from your authenticator app</p>
        <TotpForm action={verifyCode} submitLabel="Continue" />
      </div>
    </AuthShell>
  );
}
