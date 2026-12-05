// Scenario payload — what a saved calc scenario stores in `inputs` jsonb:
// the pure engine inputs plus display-only trip meta (route, travellers,
// dates, cabin). Pure module (no I/O) so both the client form and the server
// action share one shape. The server NEVER trusts client outputs — it
// sanitizes this payload and recomputes with the engine before insert.

import type { CalcV2Inputs, CostBasis, CostLineV2 } from "./engine";

export type TripKind = "round" | "oneway" | "multi";
export const CABINS = ["Economy", "Premium Economy", "Business", "First"] as const;
export type Cabin = (typeof CABINS)[number];

export type ScenarioMeta = {
  tripKind: TripKind;
  adults: number;
  children: number;
  infants: number; // non-paying, display only
  cabin: Cabin;
  startDate: string; // ISO yyyy-mm-dd or ""
  endDate: string;
  origin: string;
  destination: string;
  legs: Leg[]; // multi-city flights, in order (empty otherwise)
  daysManual: boolean; // trip days typed (overrides date derivation)
};

export type Leg = { from: string; to: string; date: string };

export type ScenarioPayload = { engine: CalcV2Inputs; meta: ScenarioMeta };

// ---- validation limits ----
const MAX_LINES = 30;
const MAX_LABEL = 120;
const MAX_TEXT = 200;
export const MAX_LEGS = 6;
export const MONEY_MAX = 99_999_999;
export const PAX_MAX = 999;
export const DAYS_MAX = 365;

function num(v: unknown, lo: number, hi: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return Math.min(hi, Math.max(lo, n));
}
function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function pick<T extends string>(v: unknown, allowed: readonly T[], dflt: T): T {
  return allowed.includes(v as T) ? (v as T) : dflt;
}

/** Whitelist + clamp an untrusted payload. Returns null only when the shape
 *  is not even an object-with-engine — everything else is coerced safely. */
export function sanitizePayload(raw: unknown): ScenarioPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { engine, meta } = raw as { engine?: unknown; meta?: unknown };
  if (typeof engine !== "object" || engine === null) return null;
  const e = engine as Record<string, unknown>;
  const m = (typeof meta === "object" && meta !== null ? meta : {}) as Record<
    string,
    unknown
  >;

  const rawLines = Array.isArray(e.costLines) ? e.costLines : [];
  const costLines: CostLineV2[] = rawLines.slice(0, MAX_LINES).map((l) => {
    const o = (typeof l === "object" && l !== null ? l : {}) as Record<
      string,
      unknown
    >;
    return {
      id: str(o.id, MAX_LABEL) || "custom",
      label: str(o.label, MAX_LABEL),
      amount: num(o.amount, 0, MONEY_MAX),
      basis: pick<CostBasis>(o.basis, ["head", "group"], "head"),
      intlOnly: o.intlOnly === true,
      isSystem: o.isSystem === true,
    };
  });

  const sanitized: CalcV2Inputs = {
    mode: pick(e.mode, ["fit", "git", "flights-only"], "fit"),
    tripType: pick(e.tripType, ["domestic", "international"], "domestic"),
    pax: Math.round(num(e.pax, 1, PAX_MAX)),
    tripDays: num(e.tripDays, 1, DAYS_MAX),
    costLines,
    tmCount: num(e.tmCount, 0, 99),
    tmDailyRate: num(e.tmDailyRate, 0, MONEY_MAX),
    foc: e.foc === true,
    overhead: num(e.overhead, 0, MONEY_MAX),
    includeGST: e.includeGST === true,
    includeTCS: e.includeTCS === true,
    serviceFee: num(e.serviceFee, 0, MONEY_MAX),
    direction: pick(e.direction, ["cost-first", "price-first"], "cost-first"),
    targetMarginPct: num(e.targetMarginPct, 0, 90),
    sellingPricePerHead: num(e.sellingPricePerHead, 0, MONEY_MAX),
  };

  const origin = str(m.origin, MAX_TEXT);
  const destination = str(m.destination, MAX_TEXT);
  const startDate = str(m.startDate, 10);
  let legs: Leg[] = (Array.isArray(m.legs) ? m.legs : []).slice(0, MAX_LEGS).map((l) => {
    const o = (typeof l === "object" && l !== null ? l : {}) as Record<string, unknown>;
    const date = str(o.date, 10);
    return { from: str(o.from, MAX_TEXT), to: str(o.to, MAX_TEXT), date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "" };
  });
  // Legacy saves stored multi-city as connection cities (vias): rebuild them as legs.
  if (m.tripKind === "multi" && !Array.isArray(m.legs) && Array.isArray(m.vias)) {
    const stops = [origin, ...m.vias.map((v) => str(v, MAX_TEXT)).filter(Boolean), destination];
    legs = stops.slice(1, MAX_LEGS + 1).map((to, i) => ({ from: stops[i], to, date: i === 0 ? startDate : "" }));
  }

  return {
    engine: sanitized,
    meta: {
      tripKind: pick(m.tripKind, ["round", "oneway", "multi"], "round"),
      adults: num(m.adults, 1, PAX_MAX),
      children: num(m.children, 0, PAX_MAX),
      infants: num(m.infants, 0, PAX_MAX),
      cabin: pick(m.cabin, CABINS, "Economy"),
      startDate,
      endDate: str(m.endDate, 10),
      origin,
      destination,
      legs,
      daysManual: m.daysManual === true,
    },
  };
}

/** "DEL — Delhi (Indira Gandhi Intl)" → "DEL" (saved-row sub-line). */
export function airportCode(s: string): string {
  const m = /^[A-Za-z]{2,4}/.exec(s.trim());
  return m ? m[0].toUpperCase() : "";
}
