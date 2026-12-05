"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/api-guard";
import { todayIST, type PaymentMethod } from "./format";
import {
  isRealDate,
  validateDirectBooking,
  type DirectBookingInput,
} from "@/lib/bookings/direct";
import { NUMERIC_12_2_MAX } from "@/lib/forms";

const GENERIC_ERROR = "Something went wrong — the payment was not recorded.";
const METHODS: PaymentMethod[] = ["upi", "bank", "cash", "cheque"];

/** Map raw DB/RLS errors to friendly copy; DB owns the overpayment invariant. */
function friendly(message: string): string {
  if (message.includes("would exceed booking total"))
    return "That would exceed the booking total — someone may have recorded another payment. Refresh and check the balance.";
  if (message.includes("booking not found"))
    return "This booking no longer exists — refresh the page.";
  if (message.includes("row-level security") || message.includes("not permitted"))
    return "You don't have permission to record payments.";
  return GENERIC_ERROR;
}

export type RecordPaymentResult = { ok: true } | { ok: false; error: string };

/**
 * Record a manual payment against a booking. RLS (008): insert allowed for
 * super_admin/admin/sales with recorded_by = caller (anti-spoof). The DB
 * trigger guard_payment_total enforces sum(payments) <= total_amount under a
 * row lock; the client-side balance check is only a mirror.
 */
export async function recordPayment(input: {
  bookingId: string;
  amount: number;
  method: string;
  reference: string;
  paidAt: string; // YYYY-MM-DD (IST)
  notes: string;
}): Promise<RecordPaymentResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;
  const session = guard.session;

  if (!input.bookingId) return { ok: false, error: GENERIC_ERROR };
  // Round FIRST so "0.001"-style inputs don't pass > 0 and then insert as 0.
  const amount = Math.round(input.amount * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0)
    return { ok: false, error: "Amount must be a positive number." };
  if (amount > NUMERIC_12_2_MAX)
    return { ok: false, error: "Amount is out of range." };
  if (!METHODS.includes(input.method as PaymentMethod))
    return { ok: false, error: "Pick a payment mode." };
  if (!isRealDate(input.paidAt))
    return { ok: false, error: "Pick a valid payment date." };
  if (input.paidAt > todayIST())
    return {
      ok: false,
      error: "The payment date can't be in the future — pick today or earlier.",
    };

  const supabase = await createClient();

  // Fetch the booking through the RLS-scoped client: zero rows means it
  // doesn't exist OR the caller can't see it (sales sees only own bookings).
  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select("id,status")
    .eq("id", input.bookingId)
    .maybeSingle();
  if (bookingError) return { ok: false, error: GENERIC_ERROR };
  if (!booking)
    return {
      ok: false,
      error: "Booking not found — it may belong to another salesperson.",
    };
  if (booking.status !== "active")
    return {
      ok: false,
      error: "Payments can't be recorded on a non-active booking.",
    };

  const { data, error } = await supabase
    .from("payments")
    .insert({
      booking_id: input.bookingId,
      amount,
      method: input.method,
      reference: input.reference.trim().slice(0, 200) || null,
      notes: input.notes.trim().slice(0, 500) || null,
      paid_at: input.paidAt,
      recorded_by: session.profile.id,
    })
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data || data.length === 0)
    return { ok: false, error: "You don't have permission to record payments." };

  revalidatePath("/bookings");
  revalidatePath(`/bookings/${input.bookingId}`);
  return { ok: true };
}

const MILESTONE_GENERIC_ERROR = "Something went wrong — the milestone was not saved.";

/**
 * Add an advance/balance/custom milestone. RLS (019): admins, or sales on
 * their own active booking. guard_milestone_total keeps the milestone sum
 * <= the booking total under the booking row lock.
 */
export async function addMilestone(input: {
  bookingId: string;
  label: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD or ""
}): Promise<RecordPaymentResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;

  const label = input.label.trim().slice(0, 80);
  if (!label) return { ok: false, error: "Give the milestone a name, e.g. Advance." };
  const amount = Math.round(input.amount * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0)
    return { ok: false, error: "Amount must be a positive number." };
  if (amount > NUMERIC_12_2_MAX)
    return { ok: false, error: "Amount is out of range." };
  if (input.dueDate && !isRealDate(input.dueDate))
    return { ok: false, error: "Pick a valid due date." };

  const supabase = await createClient();
  const position = await nextPosition(supabase, "payment_milestones", input.bookingId, 1);

  const { data, error } = await supabase
    .from("payment_milestones")
    .insert({
      booking_id: input.bookingId,
      label,
      amount,
      due_date: input.dueDate || null,
      position,
    })
    .select("id");
  if (error) {
    if (error.message.includes("milestones would total"))
      return {
        ok: false,
        error: "Milestones can't add up to more than the booking total.",
      };
    if (error.message.includes("row-level security"))
      return {
        ok: false,
        error: "You can only add milestones to your own active bookings.",
      };
    return { ok: false, error: MILESTONE_GENERIC_ERROR };
  }
  if (!data || data.length === 0) return { ok: false, error: MILESTONE_GENERIC_ERROR };

  revalidatePath(`/bookings/${input.bookingId}`);
  return { ok: true };
}

/** Admin-only (RLS 019). Payments are untouched. */
export async function deleteMilestone(input: {
  bookingId: string;
  milestoneId: string;
}): Promise<RecordPaymentResult> {
  const guard = await requireRole(["super_admin", "admin"]);
  if (!guard.ok) return guard;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_milestones")
    .delete()
    .eq("id", input.milestoneId)
    .select("id");
  if (error || !data || data.length === 0)
    return { ok: false, error: "Could not delete the milestone — refresh and try again." };

  revalidatePath(`/bookings/${input.bookingId}`);
  return { ok: true };
}

/**
 * Cancel a booking. cancel_booking() (026, 053) owns the rules: admins or
 * the sales owner, reason required; an issued invoice is credited in full
 * first (admins only); money received → refund_due, audit row.
 */
export async function cancelBooking(input: {
  bookingId: string;
  reason: string;
}): Promise<RecordPaymentResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;
  if (!input.reason.trim()) return { ok: false, error: "Give a reason for the cancellation." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_booking", {
    p_booking_id: input.bookingId,
    p_reason: input.reason.slice(0, 500),
  });
  if (error) {
    const m = error.message;
    if (m.includes("issued invoice"))
      return { ok: false, error: "This booking has an issued invoice, so only an admin can cancel it." };
    if (m.includes("NOT SEEDED"))
      return { ok: false, error: "Credit-note numbering for this FY isn't set yet — a super admin must set it in Settings → Compliance." };
    if (m.includes("only active"))
      return { ok: false, error: "This booking is already cancelled or completed — refresh the page." };
    if (m.includes("not permitted"))
      return { ok: false, error: "You don't have permission to cancel this booking." };
    return { ok: false, error: "Something went wrong — the booking was not cancelled." };
  }

  revalidatePath(`/bookings/${input.bookingId}`);
  revalidatePath("/bookings");
  return { ok: true };
}

const BOOKING_GENERIC_ERROR = "Something went wrong — the booking was not created.";

/** Map raw DB errors from create_direct_booking() to friendly copy. */
function friendlyBooking(message: string): string {
  if (message.includes("not permitted") || message.includes("row-level security"))
    return "You don't have permission to create bookings.";
  if (message.includes("member not found"))
    return "That customer no longer exists — pick another one.";
  if (message.includes("airport"))
    return "Check the From and To airports.";
  if (message.includes("enquiry not found"))
    return "That enquiry doesn't belong to this customer.";
  if (message.includes("NOT SEEDED"))
    return "Booking numbers aren't set up yet — ask the super admin to seed them.";
  return BOOKING_GENERIC_ERROR;
}

export type CreateDirectBookingResult =
  | { ok: true; id: string; bookingNo: string }
  | { ok: false; error: string };

/**
 * Create a flight or service booking without a proposal (tours still come
 * only from proposal accept). create_direct_booking() (016) owns the rules:
 * owner = caller, total recomputed in the DB, audit row written. Validation
 * here mirrors it only to give clear form errors.
 */
export async function createDirectBooking(
  input: DirectBookingInput,
): Promise<CreateDirectBookingResult> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return guard;

  const checked = validateDirectBooking(input);
  if (!checked.ok) return checked;
  const v = checked.value;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_direct_booking", {
    p_member_id: v.memberId,
    p_type: v.type,
    p_description: v.description,
    p_fare_amount: v.fareAmount,
    p_markup_amount: v.markupAmount,
    p_service_fee: v.serviceFee,
    p_travel_start: v.travelStart,
    p_travel_end: v.travelEnd,
    p_enquiry_id: v.enquiryId,
    p_from_airport: v.fromAirport,
    p_to_airport: v.toAirport,
  });
  if (error) return { ok: false, error: friendlyBooking(error.message) };

  const row = data as { id?: string; booking_no?: string } | null;
  if (!row?.id || !row.booking_no) return { ok: false, error: BOOKING_GENERIC_ERROR };

  revalidatePath("/bookings");
  return { ok: true, id: row.id, bookingNo: row.booking_no };
}

export type MemberOption = {
  id: string;
  member_no: string;
  name: string;
  phone: string | null;
  email: string | null;
};

/** Customer picker for the New booking modal — same safe ilike as /customers. */
export async function searchMembers(q: string): Promise<MemberOption[]> {
  const guard = await requireRole(["super_admin", "admin", "sales"]);
  if (!guard.ok) return [];

  // strip PostgREST or() syntax chars, escape LIKE wildcards (% and _)
  const safe = q
    .slice(0, 100)
    .replace(/[,()]/g, " ")
    .replace(/[\\%_]/g, (m) => `\\${m}`)
    .trim();
  if (safe.length < 2) return [];

  const supabase = await createClient();
  const { data } = await supabase
    .from("members")
    .select("id, member_no, name, phone, email")
    .is("deleted_at", null)
    .or(`name.ilike.%${safe}%,phone.ilike.%${safe}%,email.ilike.%${safe}%,member_no.ilike.%${safe}%`)
    .order("name")
    .limit(8);
  return (data ?? []) as MemberOption[];
}

// ---- 044: reminders, flight sectors, passengers ----------------------------
// RLS (app.can_trip_booking): admin/ops, or the sales owner of the booking.
const BOOKING_WORKERS = ["super_admin", "admin", "ops", "sales"] as const;
type Simple = { ok: true } | { ok: false; error: string };

/** Logged when staff open the WhatsApp reminder; sent_by = caller (RLS). */
export async function logReminder(input: {
  bookingId: string;
  milestoneId: string;
  amount: number;
}): Promise<Simple> {
  const guard = await requireRole([...BOOKING_WORKERS]);
  if (!guard.ok) return guard;
  const supabase = await createClient();
  const { error } = await supabase.from("payment_reminders").insert({
    booking_id: input.bookingId,
    milestone_id: input.milestoneId,
    amount: input.amount,
    sent_by: guard.session.profile.id,
  });
  if (error) return { ok: false, error: "The reminder opened but couldn't be logged." };
  revalidatePath(`/bookings/${input.bookingId}`);
  return { ok: true };
}

const up = (f: FormData, k: string) => String(f.get(k) ?? "").trim().toUpperCase();
const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

export async function addFlightSegment(_prev: { error?: string; ok?: boolean }, f: FormData) {
  const guard = await requireRole([...BOOKING_WORKERS]);
  if (!guard.ok) return { error: guard.error };
  const bookingId = String(f.get("booking_id") ?? "");
  const from = up(f, "from_airport");
  const to = up(f, "to_airport");
  const flightNo = up(f, "flight_no") || null;
  const pnr = up(f, "pnr") || null;
  const dep = txt(f, "depart_time");
  const arr = txt(f, "arrive_time");
  const date = txt(f, "depart_date");
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return { error: "From and To are 3-letter airport codes, e.g. DEL, DXB." };
  if (flightNo && !/^[A-Z0-9]{2}[ -]?[0-9]{1,4}[A-Z]?$/.test(flightNo)) return { error: "Flight no. looks like 6E 1407." };
  if (pnr && !/^[A-Z0-9]{5,8}$/.test(pnr)) return { error: "PNR is 5–8 letters/digits." };
  if (date && !isRealDate(date)) return { error: "Check the date." };
  const time = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  if ((dep && !time.test(dep)) || (arr && !time.test(arr))) return { error: "Times are 24-hour, e.g. 04:35." };

  const supabase = await createClient();
  const position = await nextPosition(supabase, "booking_flight_segments", bookingId, 0);
  const { error } = await supabase.from("booking_flight_segments").insert({
    booking_id: bookingId,
    position,
    airline: txt(f, "airline"),
    flight_no: flightNo,
    from_airport: from,
    to_airport: to,
    depart_date: date,
    depart_time: dep,
    arrive_time: arr,
    pnr,
    baggage: txt(f, "baggage"),
  });
  if (error) return { error: "Couldn't save the sector — check the fields and try again." };
  revalidatePath(`/bookings/${bookingId}`);
  return { ok: true };
}

export async function addPassenger(_prev: { error?: string; ok?: boolean }, f: FormData) {
  const guard = await requireRole([...BOOKING_WORKERS]);
  if (!guard.ok) return { error: guard.error };
  const bookingId = String(f.get("booking_id") ?? "");
  const name = String(f.get("full_name") ?? "").trim();
  if (!name) return { error: "Enter the passenger's name as on their ID." };
  const supabase = await createClient();
  const { error } = await supabase.from("booking_passengers").insert({
    booking_id: bookingId,
    full_name: name.slice(0, 160),
    ticket_no: txt(f, "ticket_no"),
    seat: up(f, "seat") || null,
  });
  if (error) return { error: "Couldn't save the passenger — try again." };
  revalidatePath(`/bookings/${bookingId}`);
  return { ok: true };
}

/** One after the highest position on the booking (not a count: after a delete,
 *  count + 1 can repeat an existing position). `first` when there are none.
 *  ponytail: two simultaneous adds can still tie; ordering falls back to created_at. */
async function nextPosition(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "payment_milestones" | "booking_flight_segments",
  bookingId: string,
  first: number,
): Promise<number> {
  const { data } = await supabase
    .from(table)
    .select("position")
    .eq("booking_id", bookingId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? Number(data.position) + 1 : first;
}

const FLIGHT_ROW_TABLES = ["booking_flight_segments", "booking_passengers"] as const;

/** Removes a sector or passenger row (not financial; hard delete is fine). */
export async function removeFlightRow(
  bookingId: string,
  table: (typeof FLIGHT_ROW_TABLES)[number],
  id: string,
): Promise<Simple> {
  const guard = await requireRole([...BOOKING_WORKERS]);
  if (!guard.ok) return guard;
  // Server action args aren't type-checked at runtime: never let the client pick another table.
  if (!FLIGHT_ROW_TABLES.includes(table)) return { ok: false, error: "Couldn't remove it — refresh and try again." };
  const supabase = await createClient();
  const { data, error } = await supabase.from(table).delete().eq("id", id).eq("booking_id", bookingId).select("id");
  if (error || !data?.length) return { ok: false, error: "Couldn't remove it — refresh and try again." };
  revalidatePath(`/bookings/${bookingId}`);
  return { ok: true };
}
