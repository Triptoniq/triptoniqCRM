"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { isRealDate } from "@/lib/bookings/direct";
import { siteUrl } from "@/lib/site-url";
import { istDate } from "../bookings/format";

export type ActionState = { error?: string; ok?: boolean; id?: string };

const EDITORS = ["super_admin", "admin", "ops", "sales"] as const;
const GENERIC_ERROR = "Something went wrong — the change was not saved.";
const STATUSES = ["planning", "confirmed", "completed", "cancelled"];

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Shared by create + edit; the DB CHECKs (042) stay the authority. */
function tripFields(f: FormData) {
  const name = text(f, "name");
  const kind = text(f, "kind") === "fixed" ? "fixed" : "custom";
  const start = text(f, "start_date") || null;
  const end = text(f, "end_date") || null;
  const capRaw = text(f, "capacity");
  const capacity = kind === "fixed" ? Number(capRaw) : null;
  if (!name) return { error: "Give the trip a name." } as const;
  if ((start && !isRealDate(start)) || (end && !isRealDate(end))) return { error: "Check the dates." } as const;
  if (start && end && end < start) return { error: "The trip ends before it starts." } as const;
  if (kind === "fixed" && !(Number.isInteger(capacity) && capacity! >= 1 && capacity! <= 999))
    return { error: "A fixed departure needs seats (1–999)." } as const;
  return {
    row: {
      name: name.slice(0, 160),
      destination: text(f, "destination") || null,
      kind,
      international: f.get("international") === "on",
      start_date: start,
      end_date: end,
      capacity,
      notes: text(f, "notes") || null,
    },
  } as const;
}

function friendly(message: string): string {
  if (message.includes("capacity can")) return "More travellers are already on this trip than that many seats.";
  if (message.includes("not permitted")) return "You can only link your own bookings.";
  if (message.includes("cancelled")) return "That booking or trip is cancelled.";
  if (message.includes("reopen it")) return "This trip is closed — an admin can reopen it from the Profit & loss panel.";
  return GENERIC_ERROR;
}

export async function createTrip(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const v = tripFields(f);
  if ("error" in v) return { error: v.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("trips").insert(v.row).select("id").single();
  if (error) return { error: friendly(error.message) };
  revalidatePath("/trips");
  return { ok: true, id: data.id };
}

export async function updateTrip(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const id = text(f, "id");
  const v = tripFields(f);
  if ("error" in v) return { error: v.error };
  const status = text(f, "status");
  if (!STATUSES.includes(status)) return { error: "Pick a status." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("trips").update({ ...v.row, status }).eq("id", id).select("id");
  if (error) return { error: friendly(error.message) };
  if (!data?.length) return { error: "You don't have permission to edit trips." };
  revalidatePath("/trips");
  revalidatePath(`/trips/${id}`);
  return { ok: true };
}

/** One click on the booking page: custom trip named and dated from the booking (042). */
export async function createTripFromBooking(bookingId: string): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_trip_from_booking", { p_booking_id: bookingId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/trips");
  return { ok: true, id: data as string };
}

/** tripId null = unlink. Sales only their own bookings (042). */
export async function linkBooking(bookingId: string, tripId: string | null): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("link_booking_to_trip", { p_booking_id: bookingId, p_trip_id: tripId });
  if (error) return { error: friendly(error.message) };
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/trips/[id]", "page");
  return { ok: true };
}

/** "Add booking" on the trip page: find by number (RLS-scoped), then link. */
export async function linkBookingByNo(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id");
  const no = text(f, "booking_no").toUpperCase();
  if (!no) return { error: "Enter a booking number, e.g. TTB-25000004." };
  const supabase = await createClient();
  const { data: b } = await supabase.from("bookings").select("id, trip_id").eq("booking_no", no).maybeSingle();
  if (!b) return { error: `No booking ${no} that you can see.` };
  if (b.trip_id === tripId) return { error: `${no} is already on this trip.` };
  const r = await linkBooking(b.id, tripId);
  if (!r.ok) return r;
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

const ITEM_KINDS = ["stay", "transport", "activity", "meal", "other"];

export async function addItineraryItem(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id");
  const day = Number(text(f, "day_no"));
  const kind = text(f, "kind");
  const title = text(f, "title");
  if (!Number.isInteger(day) || day < 1 || day > 90) return { error: "Pick a day." };
  if (!ITEM_KINDS.includes(kind)) return { error: "Pick a type." };
  if (!title) return { error: "Give the item a title, e.g. Check-in at Taj Exotica." };

  const supabase = await createClient();
  // append at the end of the day
  const { data: last } = await supabase
    .from("itinerary_items")
    .select("position")
    .eq("trip_id", tripId)
    .eq("day_no", day)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await supabase.from("itinerary_items").insert({
    trip_id: tripId,
    day_no: day,
    position: (last?.position ?? -1) + 1,
    kind,
    time_text: text(f, "time_text").slice(0, 40) || null,
    title: title.slice(0, 200),
    details: text(f, "details") || null,
    vendor_id: text(f, "vendor_id") || null,
  });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

export async function deleteItineraryItem(tripId: string, id: string): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("itinerary_items").delete().eq("id", id).select("id");
  if (error || !data?.length) return { error: "Could not remove the item — refresh and try again." };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

/** Move one place up/down within its day. Renumbers the day 0..n-1 in display
 *  order (position, created_at), so tied positions can't block a move. */
export async function moveItineraryItem(tripId: string, id: string, dir: "up" | "down"): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data: item } = await supabase.from("itinerary_items").select("day_no").eq("id", id).maybeSingle();
  if (!item) return { error: "That item no longer exists — refresh the page." };
  const { data: day, error: dayErr } = await supabase
    .from("itinerary_items")
    .select("id, position")
    .eq("trip_id", tripId)
    .eq("day_no", item.day_no)
    .order("position")
    .order("created_at");
  if (dayErr || !day) return { error: GENERIC_ERROR };
  const i = day.findIndex((d) => d.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= day.length) return { ok: true }; // already first / last
  [day[i], day[j]] = [day[j]!, day[i]!];
  // ponytail: one update per changed row, not atomic; a partial failure is reported and a retry renumbers again
  const changed = day.map((d, k) => ({ id: d.id, k })).filter(({ k }) => day[k]!.position !== k);
  const results = await Promise.all(
    changed.map(({ id: rowId, k }) => supabase.from("itinerary_items").update({ position: k }).eq("id", rowId).select("id")),
  );
  revalidatePath(`/trips/${tripId}`);
  if (results.some((r) => r.error || !r.data?.length)) return { error: "Couldn't move it — refresh and try again." };
  return { ok: true };
}

export async function addTraveller(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id");
  const name = text(f, "full_name");
  if (!name) return { error: "Enter the traveller's name as on their ID." };
  const supabase = await createClient();
  const { error } = await supabase.from("trip_travellers").insert({
    trip_id: tripId,
    full_name: name.slice(0, 160),
    phone: text(f, "phone") || null,
    booking_id: text(f, "booking_id") || null,
  });
  if (error)
    return { error: error.message.includes("trip is full") ? "This departure is full — no seats left." : GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}

/** Also deletes their passport details (042: on delete cascade). */
export async function removeTraveller(tripId: string, id: string): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("trip_travellers").delete().eq("id", id).select("id");
  if (error || !data?.length) return { error: "Could not remove the traveller — refresh and try again." };
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}

/** DOB + passport, admin/ops only (RLS 042 refuses everyone else). */
export async function saveTravellerDocs(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin", "ops"]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id");
  const dob = text(f, "date_of_birth") || null;
  const expiry = text(f, "passport_expiry") || null;
  const passport = text(f, "passport_no").toUpperCase().replace(/\s+/g, "") || null;
  if ((dob && !isRealDate(dob)) || (expiry && !isRealDate(expiry))) return { error: "Check the dates." };
  if (passport && !/^[A-Z0-9]{6,12}$/.test(passport)) return { error: "Passport number: 6–12 letters and digits." };
  const supabase = await createClient();
  const { error } = await supabase.from("trip_traveller_documents").upsert({
    traveller_id: text(f, "traveller_id"),
    date_of_birth: dob,
    passport_no: passport,
    passport_expiry: expiry,
  });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

/** New public itinerary link (043); revokes the previous one. Raw token shown once. */
export async function shareItinerary(tripId: string): Promise<ActionState & { url?: string }> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_itinerary_link", { p_trip_id: tripId, p_days: 60 });
  if (error || !data) return { error: friendly(error?.message ?? "") };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true, url: `${await siteUrl()}/p/itinerary/${data as string}` };
}

export async function stopSharingItinerary(tripId: string): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_itinerary_links", { p_trip_id: tripId });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

// ---- Pre-trip checklist (047) ---------------------------------------------

const TASK_STATUSES = ["open", "done", "skipped"] as const;

/** Adds the active templates that fit this trip; safe to run again. */
export async function generateChecklist(tripId: string): Promise<ActionState & { added?: number }> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("generate_trip_checklist", { p_trip_id: tripId });
  if (error) {
    if (error.message.includes("start date")) return { error: "Set the trip's start date first — due dates count back from it." };
    if (error.message.includes("trip is")) return { error: "This trip is closed — no new tasks." };
    return { error: GENERIC_ERROR };
  }
  revalidatePath(`/trips/${tripId}`);
  return { ok: true, added: Number(data ?? 0) };
}

export type TaskChange = { id: string; status?: (typeof TASK_STATUSES)[number]; assignee_id?: string | null };

/** Saves a batch of status / assignee edits (Tasks board + trip checklist "Save").
 *  One UPDATE per distinct value; RLS decides which rows each role may touch.
 *  ponytail: not one transaction — a failure midway leaves earlier groups saved;
 *  re-saving is idempotent. Move to an RPC if partial saves become a problem. */
export async function saveTasks(changes: TaskChange[]): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 500) return { error: GENERIC_ERROR };
  const groups = new Map<string, { patch: Record<string, string | null>; ids: string[] }>();
  const add = (key: string, patch: Record<string, string | null>, id: string) => {
    const g = groups.get(key) ?? { patch, ids: [] };
    g.ids.push(id);
    groups.set(key, g);
  };
  for (const c of changes) {
    if (typeof c?.id !== "string") return { error: GENERIC_ERROR };
    if (c.status !== undefined) {
      if (!TASK_STATUSES.includes(c.status)) return { error: GENERIC_ERROR };
      add(`s:${c.status}`, { status: c.status }, c.id);
    }
    if (c.assignee_id !== undefined) {
      if (c.assignee_id !== null && typeof c.assignee_id !== "string") return { error: GENERIC_ERROR };
      add(`a:${c.assignee_id}`, { assignee_id: c.assignee_id || null }, c.id);
    }
  }
  const supabase = await createClient();
  const paths = new Set<string>();
  let failed = false;
  for (const { patch, ids } of groups.values()) {
    const { data, error } = await supabase.from("pre_trip_tasks").update(patch).in("id", ids).select("trip_id, enquiry_id");
    if (error || (data ?? []).length !== ids.length) failed = true;
    for (const r of data ?? []) {
      if (r.trip_id) paths.add(`/trips/${r.trip_id}`);
      if (r.enquiry_id) paths.add(`/leads/${r.enquiry_id}`);
    }
  }
  for (const p of paths) revalidatePath(p);
  revalidatePath("/tasks");
  revalidatePath("/calendar");
  return failed ? { error: "Some changes were not saved — refresh and check." } : { ok: true };
}

/** A one-off task (no template): on a trip, on a lead, or neither (a to-do, 065). */
export async function addTask(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id") || null;
  const enquiryId = text(f, "enquiry_id") || null;
  const title = text(f, "title");
  const due = text(f, "due_date") || null;
  if (!title) return { error: "What needs doing?" };
  if (due && !isRealDate(due)) return { error: "Check the due date." };
  const supabase = await createClient();
  const { error } = await supabase.from("pre_trip_tasks").insert({
    trip_id: tripId,
    enquiry_id: enquiryId,
    title: title.slice(0, 160),
    due_date: due,
    assignee_id: text(f, "assignee_id") || null,
  });
  if (error) return { error: GENERIC_ERROR };
  if (tripId) revalidatePath(`/trips/${tripId}`);
  if (enquiryId) revalidatePath(`/leads/${enquiryId}`);
  revalidatePath("/tasks");
  revalidatePath("/calendar");
  return { ok: true };
}

/** One-off tasks only (047 RLS); template tasks are skipped instead. */
export async function removeTask(tripId: string, id: string): Promise<ActionState> {
  const guard = await requireRole([...EDITORS]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("pre_trip_tasks").delete().eq("id", id).eq("trip_id", tripId).select("id");
  if (error || !data?.length) return { error: "Only tasks you added by hand can be removed — skip the others." };
  revalidatePath(`/trips/${tripId}`);
  return { ok: true };
}

// ---- Trip P&L (049) — admin + ops only -------------------------------------

const FINANCE = ["super_admin", "admin", "ops"] as const;
const EXPENSE_CATEGORIES = ["hotel", "transport", "activity", "flights", "visa", "guide", "other"];
const CLOSED_MSG = "This trip is closed — reopen it to change expenses.";

/** An expense typed in, or copied from an M8 vendor payment (vendor + amount
 *  + date read from the payment, so it's counted once and matches). */
export async function addExpense(_prev: ActionState, f: FormData): Promise<ActionState> {
  const guard = await requireRole([...FINANCE]);
  if (!guard.ok) return { error: guard.error };
  const tripId = text(f, "trip_id");
  const category = text(f, "category");
  const paymentId = text(f, "vendor_payment_id");
  if (!EXPENSE_CATEGORIES.includes(category)) return { error: "Pick a category." };
  const supabase = await createClient();

  let row: { vendor_id: string | null; amount: number; spent_on?: string; vendor_payment_id?: string };
  if (paymentId) {
    const { data: pay } = await supabase.from("vendor_payments").select("vendor_id, amount, paid_at").eq("id", paymentId).maybeSingle();
    if (!pay) return { error: "That vendor payment wasn't found — refresh and try again." };
    row = { vendor_id: pay.vendor_id, amount: Number(pay.amount), spent_on: istDate(pay.paid_at), vendor_payment_id: paymentId };
  } else {
    const amount = Math.round(Number(text(f, "amount")) * 100) / 100;
    const spent = text(f, "spent_on");
    if (!(amount > 0) || amount > 9_999_999_999.99) return { error: "Enter the amount spent." };
    if (spent && !isRealDate(spent)) return { error: "Check the date." };
    row = { vendor_id: text(f, "vendor_id") || null, amount, ...(spent ? { spent_on: spent } : {}) };
  }
  const { error } = await supabase.from("trip_expenses").insert({
    trip_id: tripId,
    category,
    note: text(f, "note").slice(0, 500) || null,
    recorded_by: guard.session.profile.id,
    ...row,
  });
  if (error) {
    if (error.message.includes("reopen it")) return { error: CLOSED_MSG };
    if (error.code === "23505") return { error: "That vendor payment is already on this P&L." };
    return { error: GENERIC_ERROR };
  }
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}

export async function removeExpense(tripId: string, id: string): Promise<ActionState> {
  const guard = await requireRole([...FINANCE]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { data, error } = await supabase.from("trip_expenses").delete().eq("id", id).eq("trip_id", tripId).select("id");
  if (error) return { error: error.message.includes("reopen it") ? CLOSED_MSG : GENERIC_ERROR };
  if (!data?.length) return { error: GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}

/** Freeze the P&L, mark the trip completed, lock expenses. */
export async function closeTripPnl(tripId: string): Promise<ActionState> {
  const guard = await requireRole([...FINANCE]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_trip_pnl", { p_trip_id: tripId });
  if (error) {
    if (error.message.includes("already closed")) return { error: "This trip is already closed." };
    if (error.message.includes("cancelled")) return { error: "A cancelled trip can't be closed." };
    return { error: GENERIC_ERROR };
  }
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}

/** Admins only (049): unlocks expenses and drops the frozen snapshot. */
export async function reopenTripPnl(tripId: string): Promise<ActionState> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return { error: guard.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reopen_trip_pnl", { p_trip_id: tripId });
  if (error) return { error: GENERIC_ERROR };
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  return { ok: true };
}
