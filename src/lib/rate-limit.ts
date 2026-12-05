import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Durable fixed-window rate limit backed by `hit_rate_limit()` (migration
 * 014). SERVER ONLY — uses the service-role client.
 *
 * Fails OPEN on a DB error: these limits protect against floods, while the
 * endpoints themselves stay safe without them (signature check on the
 * webhook, nonce + RLS on proposals). Losing a real lead or a customer's
 * accept because the limiter hiccuped is the worse outcome.
 */
export async function hitRateLimit(
  key: string,
  windowSeconds: number,
  max: number,
): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("hit_rate_limit", {
      p_key: key,
      p_window_seconds: windowSeconds,
      p_max: max,
    });
    if (error) {
      console.error("[rate-limit] rpc failed, allowing:", error.message);
      return true;
    }
    return data !== false;
  } catch (e) {
    console.error("[rate-limit] error, allowing:", e);
    return true;
  }
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for");
  const first = fwd?.split(",")[0]?.trim();
  return first || headers.get("x-real-ip")?.trim() || "unknown";
}
