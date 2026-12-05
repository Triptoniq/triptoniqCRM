import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNext, siteUrl } from "@/lib/site-url";

const OTP_TYPES: EmailOtpType[] = ["invite", "recovery"];

/**
 * Lands one-time auth links and turns them into a session cookie:
 *  - GET  ?token_hash=&type=invite|recovery → links minted in Settings → Team
 *         and the reset email. Only forwards to /auth/continue: link
 *         previewers GET every URL, so a GET must never spend the token.
 *  - POST token_hash, type, next            → the Continue button; verifies.
 *  - GET  ?code=                            → PKCE code from a self-serve
 *         "Forgot password?" email (useless without this browser's verifier
 *         cookie, so a previewer can't spend it)
 * Then forwards to `next` (same-site paths only).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");

  // siteUrl(), not request.nextUrl.origin: behind a proxy (Tailscale Serve,
  // Vercel) the route sees its internal origin (https://localhost:3001), so
  // the redirect sent people to their own machine.
  if (searchParams.get("token_hash"))
    return NextResponse.redirect(new URL(`/auth/continue?${searchParams}`, await siteUrl()));

  let ok = false;
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  }
  return land(ok, safeNext(searchParams.get("next"), "/login/set-password"));
}

export async function POST(request: NextRequest) {
  const f = await request.formData();
  const tokenHash = String(f.get("token_hash") ?? "");
  const type = String(f.get("type") ?? "") as EmailOtpType;

  let ok = false;
  if (tokenHash && OTP_TYPES.includes(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    ok = !error;
  }
  return land(ok, safeNext(String(f.get("next") ?? ""), "/login/set-password"));
}

async function land(ok: boolean, next: string) {
  const url = new URL(ok ? next : "/login", await siteUrl());
  if (!ok) url.searchParams.set("error", "link");
  // 303: the browser follows a POST's redirect with a GET.
  return NextResponse.redirect(url, 303);
}
