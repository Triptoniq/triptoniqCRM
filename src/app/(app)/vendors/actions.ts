"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { isRealDate } from "@/lib/bookings/direct";
import { VENDOR_CATEGORIES, type VendorCategory } from "./format";
import { RATE_UNITS } from "@/lib/rate-cards";
import { NUMERIC_12_2_MAX } from "@/lib/forms";

export type ActionState = { error?: string; ok?: boolean };

const GENERIC_ERROR = "Something went wrong — the change was not saved.";
const WRITERS = ["super_admin", "admin", "ops"] as const;

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const optional = (f: FormData, k: string) => text(f, k) || null;

/** Shared by add + edit; the DB CHECKs (040) stay the authority. */
function vendorFields(f: FormData):
  | { ok: true; row: { name: string; category: VendorCategory; city: string | null; phone: string | null; email: string | null; gstin: string | null; notes: string | null } }
  | { ok: false; error: string } {
  const name = text(f, "name");
  const category = text(f, "category") as VendorCategory;
  const gstin = text(f, "gstin").toUpperCase() || null;
  if (!name) return { ok: false, error: "Name is required." };
  if (name.length > 160) return { ok: false, error: "Name is too long." };
  if (!VENDOR_CATEGORIES.includes(category)) return { ok: false, error: "Pick a category." };
  if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin))
    return { ok: false, error: "GSTIN must be 15 characters, starting with the 2-digit state code." };
  return {
    ok: true,
    row: {
      name,
      category,
      city: optional(f, "city"),
      phone: optional(f, "phone"),
      email: optional(f, "email"),
      gstin,
      notes: optional(f, "notes"),
    },
  };
}

export async function addVendor(_prev: ActionState, f: FormData): Promise<ActionState & { id?: string }> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const v = vendorFields(f);
  if (!v.ok) return { error: v.error };

  const supabase = await createClient();
  const { data, error } = await supabase.from("vendors").insert(v.row).select("id").single();
  if (error) return { error: GENERIC_ERROR };
  revalidatePath("/vendors");
  return { ok: true, id: data.id };
}

export async function updateVendor(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const id = text(f, "id");
  const v = vendorFields(f);
  if (!v.ok) return { error: v.error };

  const supabase = await createClient();
  const { data, error } = await supabase.from("vendors").update(v.row).eq("id", id).select("id");
  if (error) return { error: GENERIC_ERROR };
  if (!data?.length) return { error: "You don't have permission to edit vendors." };
  revalidatePath("/vendors");
  revalidatePath(`/vendors/${id}`);
  return { ok: true };
}

/** Soft delete (040 has no DELETE grant); payments and contacts stay on record. */
export async function archiveVendor(id: string): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vendors")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");
  if (error || !data?.length) return { error: "Could not archive the vendor — refresh and try again." };
  revalidatePath("/vendors");
  return { ok: true };
}

export async function addContact(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const vendorId = text(f, "vendor_id");
  const name = text(f, "name");
  if (!name) return { error: "Contact name is required." };

  const supabase = await createClient();
  const { error } = await supabase.from("vendor_contacts").insert({
    vendor_id: vendorId,
    name,
    role: optional(f, "role"),
    phone: optional(f, "phone"),
    email: optional(f, "email"),
    is_primary: f.get("is_primary") === "on",
  });
  if (error)
    return {
      error: error.code === "23505" ? "This vendor already has a primary contact." : GENERIC_ERROR,
    };
  revalidatePath(`/vendors/${vendorId}`);
  return { ok: true };
}

export async function deleteContact(vendorId: string, contactId: string): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("vendor_contacts").delete().eq("id", contactId).select("id");
  if (error || !data?.length) return { error: "Could not remove the contact — refresh and try again." };
  revalidatePath(`/vendors/${vendorId}`);
  return { ok: true };
}

/** Money paid OUT to a vendor. recorded_by = caller (RLS 040 enforces it). */
export async function recordVendorPayment(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const vendorId = text(f, "vendor_id");
  const amount = Number(text(f, "amount").replace(/[,₹\s]/g, ""));
  const method = text(f, "method");
  const paidOn = text(f, "paid_on");
  if (!Number.isFinite(amount) || amount <= 0 || amount > NUMERIC_12_2_MAX)
    return { error: "Enter an amount above zero." };
  if (!["upi", "bank", "cash", "cheque"].includes(method)) return { error: "Pick a payment mode." };
  if (!isRealDate(paidOn)) return { error: "Pick the date it was paid." };

  const supabase = await createClient();
  const { error } = await supabase.from("vendor_payments").insert({
    vendor_id: vendorId,
    amount: Math.round(amount * 100) / 100,
    method,
    paid_at: paidOn, // plain date, same as customer payments
    reference: optional(f, "reference"),
    notes: optional(f, "notes"),
    recorded_by: guard.session.profile.id,
  });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/vendors/${vendorId}`);
  return { ok: true };
}

export async function addRateCard(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const vendorId = text(f, "vendor_id");
  const item = text(f, "item");
  const unit = text(f, "unit");
  const rate = Number(text(f, "rate").replace(/[,₹\s]/g, ""));
  const validFrom = text(f, "valid_from") || null;
  const validTo = text(f, "valid_to") || null;
  if (!item) return { error: "Describe the item, e.g. Deluxe room, breakfast." };
  if (!(RATE_UNITS as readonly string[]).includes(unit)) return { error: "Pick a unit." };
  if (!Number.isFinite(rate) || rate <= 0 || rate > NUMERIC_12_2_MAX) return { error: "Enter a rate above zero." };
  if ((validFrom && !isRealDate(validFrom)) || (validTo && !isRealDate(validTo)))
    return { error: "Check the season dates." };
  if (validFrom && validTo && validTo < validFrom) return { error: "The season ends before it starts." };

  const supabase = await createClient();
  const { error } = await supabase.from("vendor_rate_cards").insert({
    vendor_id: vendorId,
    item,
    unit,
    rate: Math.round(rate * 100) / 100,
    valid_from: validFrom,
    valid_to: validTo,
    notes: optional(f, "notes"),
  });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/vendors/${vendorId}`);
  revalidatePath("/calculator");
  return { ok: true };
}

export async function deleteRateCard(vendorId: string, id: string): Promise<ActionState> {
  const guard = await requireRole([...WRITERS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("vendor_rate_cards").delete().eq("id", id).select("id");
  if (error || !data?.length) return { error: "Could not remove the rate — refresh and try again." };
  revalidatePath(`/vendors/${vendorId}`);
  revalidatePath("/calculator");
  return { ok: true };
}
