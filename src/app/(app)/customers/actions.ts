"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";

export type ActionState = { error?: string; ok?: boolean };

const GENERIC_ERROR = "Something went wrong — the change was not saved.";
const NO_ROWS_ERROR =
  "You don't have permission to edit this customer — ask an admin.";

/** Add member — phone normalized to E.164 via DB normalize_phone_e164 (mirrors the members.phone CHECK). */
export async function addMember(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return { error: guard.error };

  const name = String(formData.get("name") ?? "").trim();
  const phoneRaw = String(formData.get("phone") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim() || null;
  if (!name) return { error: "Name is required." };
  if (!phoneRaw) return { error: "Phone is required." };

  const supabase = await createClient();
  const { data: phone, error: normError } = await supabase.rpc(
    "normalize_phone_e164",
    { p_raw: phoneRaw },
  );
  if (normError) return { error: GENERIC_ERROR };
  if (!phone)
    return {
      error:
        "Phone could not be parsed — use a 10-digit Indian mobile or full E.164 (+91XXXXXXXXXX).",
    };

  const { error } = await supabase.from("members").insert({ name, phone, email });
  if (error) {
    if (error.code === "23505")
      return { error: "A customer with this phone already exists." };
    if (error.message.includes("row-level security"))
      return { error: "You don't have permission to add customers." };
    return { error: GENERIC_ERROR };
  }
  revalidatePath("/customers");
  return { ok: true };
}

/** Save billing particulars (address · state code · GSTIN) — validated by DB CHECKs. */
export async function saveBilling(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return { error: guard.error };

  const id = String(formData.get("id") ?? "");
  const billing_address =
    String(formData.get("billing_address") ?? "").trim() || null;
  const state_code = String(formData.get("state_code") ?? "").trim() || null;
  const gstin =
    String(formData.get("gstin") ?? "").trim().toUpperCase() || null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .update({ billing_address, state_code, gstin })
    .eq("id", id)
    .select("id");
  if (error) {
    if (error.code === "23514")
      return {
        error:
          "GSTIN must be 15 characters: 2-digit state code + PAN + entity + Z + checksum.",
      };
    return { error: GENERIC_ERROR };
  }
  if (!data || data.length === 0) return { error: NO_ROWS_ERROR };
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
  revalidatePath("/bookings/[id]", "page"); // billing prompt on the booking page
  return { ok: true };
}

/** Save the member's shared team note. */
export async function saveNotes(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin", "sales", "ops"]);
  if (!guard.ok) return { error: guard.error };

  const id = String(formData.get("id") ?? "");
  const notes = String(formData.get("notes") ?? "").trim() || null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .update({ notes })
    .eq("id", id)
    .select("id");
  if (error) return { error: GENERIC_ERROR };
  if (!data || data.length === 0) return { error: NO_ROWS_ERROR };
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
  return { ok: true };
}

/** DPDP (050): the customer withdrew consent (phone, email, DSR). Admins only;
 *  appends a record — history is kept. */
export async function recordConsentWithdrawal(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return { error: guard.error };
  const memberId = String(f.get("member_id") ?? "");
  const note = String(f.get("note") ?? "").trim();
  if (!note) return { error: "Note how and when the customer asked (e.g. phone call, 7 Oct)." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_consent_withdrawal", { p_member_id: memberId, p_note: note.slice(0, 500) });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/customers/${memberId}`);
  revalidatePath("/customers");
  return { ok: true };
}
