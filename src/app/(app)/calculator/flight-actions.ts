"use server";

// Live fares TRIAL: calculator → flight-api (Duffel). Server side only, so
// FLIGHT_API_KEY never reaches the browser. Off unless FLIGHT_SEARCH_TRIAL=1,
// and only FLIGHT_TRIAL_ROLES may call it. Nothing is written to the DB.

import { requireRole } from "@/lib/api-guard";
import { todayIST } from "../bookings/format";
import {
  FLIGHT_TRIAL_ROLES,
  searchError,
  type FlightOption,
  type FlightPick,
  type FlightSearchInput,
} from "@/lib/flight-search";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const OFF = "Live fares are switched off.";
const DOWN = "The flight API isn't reachable. Is it running?";

async function guard(): Promise<string | null> {
  if (process.env.FLIGHT_SEARCH_TRIAL !== "1") return OFF;
  const g = await requireRole(FLIGHT_TRIAL_ROLES);
  if (!g.ok) return g.error;
  if (!process.env.FLIGHT_API_URL || !process.env.FLIGHT_API_KEY)
    return "FLIGHT_API_URL or FLIGHT_API_KEY is not set.";
  return null;
}

/** GET from flight-api. 400/404 messages are the API's own validation text and safe to show. */
async function callApi(path: string): Promise<Result<unknown>> {
  let res: Response;
  try {
    res = await fetch(process.env.FLIGHT_API_URL!.replace(/\/+$/, "") + path, {
      headers: { "X-API-Key": process.env.FLIGHT_API_KEY! },
      cache: "no-store",
      signal: AbortSignal.timeout(40_000), // Duffel supplier timeout is 20 s
    });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return { ok: false, error: timedOut ? "The flight search timed out. Try again." : DOWN };
  }
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: unknown } | null;
  if (res.ok && body?.ok) return { ok: true, data: body.data };
  if (res.status === 401) return { ok: false, error: "The flight API refused the key (check FLIGHT_API_KEY)." };
  if ((res.status === 400 || res.status === 404) && typeof body?.error === "string")
    return { ok: false, error: body.error.slice(0, 200) };
  console.error("flight-api", res.status, body?.error);
  return { ok: false, error: "The flight search failed. Try again." };
}

// Untrusted JSON → typed values.
type J = Record<string, unknown>;
const obj = (v: unknown): J => (v && typeof v === "object" ? (v as J) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export async function searchLiveFlights(input: FlightSearchInput): Promise<Result<FlightOption[]>> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  const p: FlightSearchInput = {
    origin: str(input?.origin).toUpperCase(),
    destination: str(input?.destination).toUpperCase(),
    departureDate: str(input?.departureDate),
    returnDate: str(input?.returnDate),
    adults: Number(input?.adults),
    cabinClass: input?.cabinClass,
  };
  const bad = searchError(p, todayIST());
  if (bad) return { ok: false, error: bad };

  const q = new URLSearchParams({
    origin: p.origin,
    destination: p.destination,
    departureDate: p.departureDate,
    adults: String(p.adults),
    cabinClass: p.cabinClass,
  });
  if (p.returnDate) q.set("returnDate", p.returnDate);
  const r = await callApi(`/flights/search?${q}`);
  if (!r.ok) return r;

  const flights = arr(obj(r.data).flights)
    .map(obj)
    .map((f): FlightOption => ({
      id: str(f.id),
      airline: str(f.airline) || str(f.airlineCode) || "Airline",
      price: num(f.price) ?? 0,
      currency: str(f.currency).toUpperCase(),
      departure: str(f.departure),
      arrival: str(f.arrival),
      durationMinutes: num(f.durationMinutes),
      stops: num(f.stops) ?? 0,
      returnTrip: f.returnTrip === true,
      expiresAt: str(f.expiresAt) || null,
    }))
    .filter((f) => /^off_\w+$/.test(f.id) && f.price > 0 && /^[A-Z]{3}$/.test(f.currency));
  return { ok: true, data: flights };
}

/** Today's ECB reference rate to INR (Frankfurter, no key). Cached 1 h. */
export async function getInrRate(currency: string): Promise<Result<{ rate: number; date: string }>> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  const cur = str(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur) || cur === "INR") return { ok: false, error: "No rate needed." };
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${cur}&symbols=INR`, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(8_000),
    });
    const j = obj(await res.json());
    const rate = num(obj(j.rates).INR);
    const date = str(j.date);
    if (res.ok && rate != null && rate > 0 && rate < 1000 && /^\d{4}-\d{2}-\d{2}$/.test(date))
      return { ok: true, data: { rate, date } };
  } catch {
    // fall through: the user types the rate by hand
  }
  return { ok: false, error: `Couldn't fetch today's ${cur} rate. Enter it by hand.` };
}

export async function getLiveFlight(flightId: string): Promise<Result<FlightPick>> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  if (typeof flightId !== "string" || !/^off_\w+$/.test(flightId))
    return { ok: false, error: "That flight id looks wrong." };

  const [d, f] = await Promise.all([callApi(`/flights/${flightId}`), callApi(`/flights/${flightId}/fare`)]);
  if (!d.ok) return d;
  if (!f.ok) return f;
  const det = obj(d.data);
  const fare = obj(f.data);

  const total = num(fare.total);
  const currency = str(fare.currency).toUpperCase();
  if (total == null || total <= 0 || !/^[A-Z]{3}$/.test(currency))
    return { ok: false, error: "The fare came back incomplete. Pick another flight." };

  return {
    ok: true,
    data: {
      slices: arr(det.slices).map(obj).map((s) => ({
        origin: str(s.origin),
        destination: str(s.destination),
        departure: str(s.departure),
        arrival: str(s.arrival),
        stops: num(s.stops) ?? 0,
        flightNumbers: arr(s.segments).map((g) => str(obj(g).flightNumber)).filter(Boolean),
      })),
      base: num(fare.base),
      tax: num(fare.tax),
      total,
      currency,
      baggage: arr(fare.baggage)
        .map(obj)
        .map((b) => ({ type: str(b.type), quantity: num(b.quantity) ?? 0 }))
        .filter((b) => b.type && b.quantity > 0),
      refundable: bool(obj(fare.refundable).allowed),
      changeable: bool(obj(fare.changeable).allowed),
      expiresAt: str(fare.expiresAt) || null,
    },
  };
}
