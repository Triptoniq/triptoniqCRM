import { createClient } from "@supabase/supabase-js";

/**
 * Tokenless anon client for PUBLIC pages (no cookies, no session).
 * Used only for anon-callable RPCs — public pages never query tables.
 */
export function createPublicClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
