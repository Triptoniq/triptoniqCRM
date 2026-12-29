"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";

const TOO_MANY = "Too many attempts — wait a few minutes and try again.";

export type LoginState = { error: string | null };

export async function signIn(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Incorrect email or password." };
  }

  // Brute-force guard: per IP (an office NAT shares one) and per account.
  const ip = clientIp(await headers());
  const [ipOk, emailOk] = await Promise.all([
    hitRateLimit(`login-ip:${ip}`, 300, 30),
    hitRateLimit(`login-email:${email.toLowerCase()}`, 900, 10),
  ]);
  if (!ipOk || !emailOk) return { error: TOO_MANY };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    return { error: "Incorrect email or password." };
  }

  // Inactive-profile guard (mirrors middleware's ?error=inactive path): RLS
  // hides the row for inactive users, so a missing row or active=false both
  // mean "locked out" — sign out and show the generic inactive message.
  const { data: profile } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    return {
      error: "Your account has been deactivated. Contact an administrator.",
    };
  }

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// ============================================================
// Forgot password (self-serve) + set password (invite / recovery)
// ============================================================

export type ForgotState = { sent: boolean; error: string | null };

export async function requestPasswordReset(
  _prev: ForgotState,
  formData: FormData,
): Promise<ForgotState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { sent: false, error: "Enter a valid email address." };

  // Mail-bombing guard: a few per address per hour, a few more per IP.
  const ip = clientIp(await headers());
  const [ipOk, emailOk] = await Promise.all([
    hitRateLimit(`reset-ip:${ip}`, 3600, 10),
    hitRateLimit(`reset-email:${email}`, 3600, 3),
  ]);
  if (!ipOk || !emailOk) return { sent: false, error: TOO_MANY };

  const supabase = await createClient();
  // PKCE: the code verifier cookie is set here, so the emailed link must be
  // opened in this same browser. Result is ignored on purpose — the reply is
  // identical whether or not the account exists (no account enumeration).
  await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await siteUrl()}/auth/confirm?next=/login/set-password`,
  });
  return { sent: true, error: null };
}

export type SetPasswordState = { error: string | null };

export async function setNewPassword(
  _prev: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 12)
    return { error: "Use at least 12 characters." };
  if (password !== confirm) return { error: "The two passwords don't match." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Your link has expired — ask for a new one." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error)
    return {
      error: /different from the old|same_password/i.test(error.message)
        ? "Choose a password different from your current one."
        : /weak|pwned|leaked/i.test(error.message)
          ? "That password is too weak or has appeared in a data breach — choose another."
          : "Couldn't update your password — try again.",
    };
  redirect("/dashboard");
}

// ============================================================
// Two-step login (authenticator app) for admins — see src/lib/mfa.ts
// ============================================================

export type TotpState = { error: string | null };

/** Shared by enrol and verify: one TOTP code against one factor. */
async function verifyTotp(factorId: string, rawCode: string): Promise<string | null> {
  const code = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return "Enter the 6-digit code from your authenticator app.";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "Your session has expired — sign in again.";

  // Codes are only 6 digits: 10 tries per user per 5 minutes.
  if (!(await hitRateLimit(`mfa:${user.id}`, 300, 10))) return TOO_MANY;

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return "That code didn't work — check the time on your phone and try again.";
  return null;
}

/** /login/enroll: confirm the freshly scanned factor. */
export async function confirmEnroll(
  _prev: TotpState,
  formData: FormData,
): Promise<TotpState> {
  const factorId = String(formData.get("factorId") ?? "");
  if (!factorId) return { error: "Reload the page and scan the code again." };
  const error = await verifyTotp(factorId, String(formData.get("code") ?? ""));
  if (error) return { error };
  redirect("/dashboard");
}

/** /login/verify: second step of every admin sign-in. */
export async function verifyCode(
  _prev: TotpState,
  formData: FormData,
): Promise<TotpState> {
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factorId = factors?.totp[0]?.id;
  if (!factorId) redirect("/login/enroll");
  const error = await verifyTotp(factorId, String(formData.get("code") ?? ""));
  if (error) return { error };
  redirect("/dashboard");
}
