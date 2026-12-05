"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";

const EVERYONE = ["super_admin", "admin", "sales", "ops", "hr"] as const;

/** Mark one read and go to its link. The link is read back from the row (RLS:
 *  own rows only), never taken from the form. */
export async function openNotification(f: FormData) {
  const guard = await requireRole(EVERYONE);
  if (!guard.ok) redirect("/login");
  const id = String(f.get("id") ?? "");
  const supabase = await createClient();
  const { data } = await supabase.from("notifications").select("href").eq("id", id).maybeSingle();
  await supabase.rpc("mark_notifications_read", { p_ids: [id] });
  revalidatePath("/", "layout");
  const href = data?.href;
  redirect(href?.startsWith("/") && !href.startsWith("//") ? href : "/dashboard");
}

export async function markAllNotificationsRead() {
  const guard = await requireRole(EVERYONE);
  if (!guard.ok) return;
  const supabase = await createClient();
  await supabase.rpc("mark_notifications_read", { p_ids: null });
  revalidatePath("/", "layout");
}
