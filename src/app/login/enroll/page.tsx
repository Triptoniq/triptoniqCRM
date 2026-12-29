import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth";
import { mfaStep } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "../AuthShell";
import { TotpForm } from "../TotpForm";
import { confirmEnroll } from "../actions";

export const metadata: Metadata = { title: "Set up two-step login — Travis" };

export default async function EnrollPage() {
  const session = await getSessionProfile();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const step = mfaStep(session.profile.role_key, aal?.currentLevel, aal?.nextLevel);
  if (step !== "enroll") redirect(step ? `/login/${step}` : "/dashboard");

  // A reload leaves an unverified factor behind; drop those before making a new one.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data: factor, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "Travis CRM",
    friendlyName: "Authenticator app",
  });

  return (
    <AuthShell>
      <div className="v2-login-card">
        <h2>Set up two-step login</h2>
        <p className="sub">Admin accounts need an authenticator app</p>
        {!factor || error ? (
          <div className="form-error">
            Two-step login isn&apos;t enabled on the server yet. Ask the super admin to turn on
            TOTP under Authentication → Multi-Factor in Supabase, then reload.
          </div>
        ) : (
          <>
            <div className="auth-note">
              <ol>
                <li>Open Google Authenticator, Authy or 1Password on your phone.</li>
                <li>Scan this code, or type the key below it.</li>
                <li>Enter the 6-digit code the app shows.</li>
              </ol>
            </div>
            <div style={{ textAlign: "center", margin: "16px 0" }}>
              <Image src={factor.totp.qr_code} alt="QR code for the authenticator app" width={180} height={180} unoptimized />
              <p className="auth-note" style={{ marginTop: 8 }}>
                <code>{factor.totp.secret}</code>
              </p>
            </div>
            <TotpForm action={confirmEnroll} factorId={factor.id} submitLabel="Turn on two-step login" />
          </>
        )}
      </div>
    </AuthShell>
  );
}
