/**
 * Live fares TRIAL (calculator → flight-api → Duffel). Pure helpers, no I/O,
 * unit tested in `flight-search.test.ts`. The network call lives in
 * `app/(app)/calculator/flight-actions.ts` (server only, key never in the
 * browser). Off unless FLIGHT_SEARCH_TRIAL=1.
 */

import { AIRPORTS, searchAirports } from "./airports.ts";
import type { Role } from "./auth.ts";

/** Who sees the trial. Widen to sales/ops when it goes live. */
export const FLIGHT_TRIAL_ROLES: readonly Role[] = ["super_admin", "admin"];

export const CABIN_TO_API = {
  Economy: "economy",
  "Premium Economy": "premium_economy",
  Business: "business",
  First: "first",
} as const;

export type ApiCabin = (typeof CABIN_TO_API)[keyof typeof CABIN_TO_API];

export type FlightSearchInput = {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string; // "" = one way
  adults: number;
  cabinClass: ApiCabin;
};

/** Summary row in the results list. */
export type FlightOption = {
  id: string;
  airline: string;
  price: number;
  currency: string;
  departure: string;
  arrival: string;
  durationMinutes: number | null;
  stops: number;
  returnTrip: boolean;
  expiresAt: string | null;
};

/** One leg of the picked flight plus its fare rules. */
export type FlightPick = {
  slices: { origin: string; destination: string; departure: string; arrival: string; stops: number; flightNumbers: string[] }[];
  base: number | null;
  tax: number | null;
  total: number;
  currency: string;
  baggage: { type: string; quantity: number }[];
  refundable: boolean | null;
  changeable: boolean | null;
  expiresAt: string | null;
};

const VALID_CODES = new Set(AIRPORTS.map((a) => a.code));

/** Calculator From/To is free text ("Delhi", "DEL", "DEL — Delhi"). Best IATA guess, or "". */
export function guessIata(text: string): string {
  const t = text.trim();
  const lead = /^([A-Za-z]{3})(?![A-Za-z])/.exec(t)?.[1].toUpperCase();
  if (lead && (VALID_CODES.has(lead) || t.length === 3)) return lead;
  return t ? (searchAirports(t, 1)[0]?.code ?? "") : "";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Same rules as flight-api's parseSearch, checked before the call. Returns an error or null. */
export function searchError(p: FlightSearchInput, today: string): string | null {
  if (!/^[A-Z]{3}$/.test(p.origin)) return "From must be a 3-letter airport code.";
  if (!/^[A-Z]{3}$/.test(p.destination)) return "To must be a 3-letter airport code.";
  if (p.origin === p.destination) return "From and To must differ.";
  if (!DATE.test(p.departureDate)) return "Pick a departure date.";
  if (p.departureDate < today) return "Departure date is in the past.";
  if (p.returnDate && !DATE.test(p.returnDate)) return "Return date is not valid.";
  if (p.returnDate && p.returnDate < p.departureDate) return "Return is before departure.";
  if (!Number.isInteger(p.adults) || p.adults < 1 || p.adults > 9) return "Adults must be 1 to 9.";
  if (!Object.values(CABIN_TO_API).includes(p.cabinClass)) return "Pick a cabin.";
  return null;
}

/**
 * Whole rupees per adult for the calculator's Flights line (per head).
 * `total` is the fare for all adults in `currency`; `inrRate` is ₹ per 1 unit
 * (ignored for INR). Rounded UP so a converted fare never under-quotes.
 * Returns null when the rate is missing or silly.
 */
export function perHeadInr(total: number, adults: number, currency: string, inrRate: number): number | null {
  const rate = currency === "INR" ? 1 : inrRate;
  if (!(total > 0) || !Number.isInteger(adults) || adults < 1) return null;
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) return null;
  return Math.ceil(Number(((total * rate) / adults).toFixed(6)));
}

/** "2h 05m" */
export function fmtDuration(min: number | null): string {
  if (min == null) return "";
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}
