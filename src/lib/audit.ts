import { after } from "next/server";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

/** DPDP audit (050/051): record that the signed-in user opened a sensitive
 *  record, after the response is sent so the page isn't slowed. log_read()
 *  stamps the caller and skips repeats within 10 minutes (re-renders).
 *  Takes an existing client: request APIs (cookies) aren't available inside
 *  after() in Server Components. */
export function logRead(
  supabase: Client,
  actorId: string | undefined,
  table: string,
  entityId: string,
  action = `read:${table}`,
) {
  if (!actorId) return;
  after(async () => {
    const { error } = await supabase.rpc("log_read", { p_entity_table: table, p_entity_id: entityId, p_action: action });
    if (error) console.error("[audit] read not logged:", action, entityId, error.message);
  });
}
