import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_OPTIONS } from "./cookie-options";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: COOKIE_OPTIONS,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refresh the auth token — do not remove.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Public paths — no session required.
  // /p/proposal/[token] and /p/itinerary/[token] only — do NOT widen to a blanket /p/ prefix. The
  // route handler MUST validate the token itself; this allowlist only skips
  // the session redirect, it is not authorization.
  // /auth/confirm verifies the one-time link itself (it IS the sign-in);
  // /auth/continue is the button page in front of it (no data).
  // /login/set-password needs the session that /auth/confirm just created.
  // /api/meta/leads is Meta's webhook — the route checks the HMAC signature.
  // /privacy and /terms are static policy pages (no data).
  const isSetPassword = pathname === "/login/set-password";
  const isPublic =
    (pathname.startsWith("/login") && !isSetPassword) ||
    pathname === "/auth/confirm" ||
    pathname === "/auth/continue" ||
    pathname === "/api/meta/leads" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    /^\/p\/(proposal|itinerary)\/[^/]+$/.test(pathname);

  if (!user) {
    if (isPublic) return supabaseResponse;
    if (isSetPassword) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "?error=link";
      return NextResponse.redirect(url);
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Inactive-profile guard: RLS hides the row for inactive users, so a
  // missing row or active=false both mean "locked out" — sign out and bounce.
  const { data: profile } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "?error=inactive";
    const redirect = NextResponse.redirect(url);
    // Carry over the cookie mutations (cleared session) from signOut.
    supabaseResponse.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  // Authenticated users don't need the login page.
  if (pathname.startsWith("/login") && !isSetPassword) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
