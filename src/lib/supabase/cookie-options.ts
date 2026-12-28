import type { CookieOptions } from "@supabase/ssr";

/**
 * Session cookies are only ever read on the server (there is no browser
 * Supabase client in this app), so lock them away from page scripts.
 * `secure` stays off in dev so http://localhost and 127.0.0.1 keep working.
 */
export const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
};
