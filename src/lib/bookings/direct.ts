/**
 * Pure validation for direct (no-proposal) flight/service bookings. Mirrors
 * the rules in `create_direct_booking()` (migrations 016–018) so the form can
 * show clear messages and a live total; the DB stays the authority and
 * recomputes GST and the total with the rate from tax_rules.
 * No Supabase / Next imports, so it is unit tested directly (`direct.test.ts`).
 */

// relative + .ts so `node --test` can resolve it (no "@/" alias there)
import { airportByCode } from "../airports.ts";
import { round2 } from "../invoices/preview.ts";
import { NUMERIC_12_2_MAX } from "../forms.ts";

export type DirectBookingType = "flight" | "service";

export type DirectBookingInput = {
  memberId: string;
  type: string;
  description: string; // service: required · flight: optional notes
  fromAirport: string | null; // flight only, IATA code
  toAirport: string | null; // flight only, IATA code
  fareAmount: number | null; // flight only
  markupAmount: number | null; // flight only
  serviceFee: number | null; // flight (optional) or service (the amount)
  travelStart: string | null; // YYYY-MM-DD
  travelEnd: string | null; // YYYY-MM-DD
  enquiryId: string | null;
};

export type DirectBooking = {
  memberId: string;
  type: DirectBookingType;
  description: string; // service: the description · flight: notes ("" if none)
  fromAirport: string | null;
  toAirport: string | null;
  fareAmount: number | null;
  markupAmount: number | null;
  serviceFee: number | null;
  travelStart: string | null;
  travelEnd: string | null;
  enquiryId: string | null;
};

export type ValidationResult =
  | { ok: true; value: DirectBooking }
  | { ok: false; error: string };

export const DESCRIPTION_MAX = 500;
/** Flight notes share the 500 chars with the "DEL → BOM · " prefix the DB adds. */
export const FLIGHT_NOTES_MAX = DESCRIPTION_MAX - 12;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** YYYY-MM-DD that is also a real calendar date (no 2026-02-31). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Round to paise; null/undefined stay null. NaN/Infinity come back as NaN. */
function money(n: number | null | undefined): number | null {
  if (n === null || n === undefined) return null;
  if (!Number.isFinite(n)) return Number.NaN;
  return round2(n);
}

/** Fallback GST percent while tax_rules has no gst_tour row (matches the DB). */
export const DEFAULT_GST_PERCENT = 5;

export type DirectBookingTotals = { subtotal: number; gst: number; total: number };

const paise = round2;

/**
 * Same formula as create_direct_booking() (017):
 *   flight  : GST on the fare only; total = fare + markup + fee + GST
 *   service : no GST;               total = amount
 */
export function directBookingTotals(
  type: DirectBookingType,
  fare: number | null,
  markup: number | null,
  fee: number | null,
  gstPercent: number = DEFAULT_GST_PERCENT,
): DirectBookingTotals {
  const subtotal = paise(
    type === "flight" ? (fare ?? 0) + (markup ?? 0) + (fee ?? 0) : (fee ?? 0),
  );
  const gst = type === "flight" ? paise(((fare ?? 0) * gstPercent) / 100) : 0;
  return { subtotal, gst, total: paise(subtotal + gst) };
}

export function validateDirectBooking(input: DirectBookingInput): ValidationResult {
  if (!input.memberId || !UUID_RE.test(input.memberId))
    return { ok: false, error: "Pick a customer." };
  if (input.type !== "flight" && input.type !== "service")
    return { ok: false, error: "Pick flight or service." };
  const type: DirectBookingType = input.type;

  const description = (input.description ?? "").trim();
  let fromAirport: string | null = null;
  let toAirport: string | null = null;
  if (type === "flight") {
    const from = airportByCode(input.fromAirport);
    const to = airportByCode(input.toAirport);
    if (!from) return { ok: false, error: "Pick the From airport." };
    if (!to) return { ok: false, error: "Pick the To airport." };
    if (from.code === to.code)
      return { ok: false, error: "From and To can't be the same airport." };
    fromAirport = from.code;
    toAirport = to.code;
    if (description.length > FLIGHT_NOTES_MAX)
      return { ok: false, error: `Notes are too long (max ${FLIGHT_NOTES_MAX} characters).` };
  } else {
    if (!description) return { ok: false, error: "Add a description." };
    if (description.length > DESCRIPTION_MAX)
      return { ok: false, error: `Description is too long (max ${DESCRIPTION_MAX} characters).` };
  }

  // Round FIRST so "0.001"-style inputs don't pass > 0 and then store as 0.
  const fare = money(input.fareAmount);
  const markup = money(input.markupAmount);
  const fee = money(input.serviceFee);
  for (const n of [fare, markup, fee]) {
    if (n !== null && Number.isNaN(n)) return { ok: false, error: "Amounts must be numbers." };
    if (n !== null && n < 0) return { ok: false, error: "Amounts can't be negative." };
  }

  if (type === "flight") {
    if (fare === null || fare <= 0)
      return { ok: false, error: "Enter the fare (more than ₹0)." };
  } else {
    if (fare !== null || markup !== null)
      return { ok: false, error: "A service booking takes a single amount only." };
    if (fee === null || fee <= 0)
      return { ok: false, error: "Enter the amount (more than ₹0)." };
  }

  const { total } = directBookingTotals(type, fare, markup, fee);
  if (total > NUMERIC_12_2_MAX) return { ok: false, error: "Amount is out of range." };

  const travelStart = input.travelStart || null;
  const travelEnd = input.travelEnd || null;
  if (travelStart && !isRealDate(travelStart))
    return { ok: false, error: "Pick a valid travel start date." };
  if (travelEnd && !isRealDate(travelEnd))
    return { ok: false, error: "Pick a valid travel end date." };
  if (travelStart && travelEnd && travelEnd < travelStart)
    return { ok: false, error: "The travel end date is before the start date." };

  const enquiryId = input.enquiryId || null;
  if (enquiryId && !UUID_RE.test(enquiryId))
    return { ok: false, error: "That enquiry isn't valid — pick it again." };

  return {
    ok: true,
    value: {
      memberId: input.memberId,
      type,
      description,
      fromAirport,
      toAirport,
      fareAmount: type === "flight" ? fare : null,
      markupAmount: type === "flight" ? markup : null,
      serviceFee: fee,
      travelStart,
      travelEnd,
      enquiryId,
    },
  };
}
