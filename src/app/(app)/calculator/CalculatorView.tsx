"use client";

// Profitability Calculator — /calculator (design/calculator.html, CALC-NOTES §12).
// Fully live: every input change re-runs the pure calcV2 engine client-side
// (no Calculate button). Saving recomputes SERVER-side — client outputs are
// display-only. Tax rates are injected from tax_rules (or engine defaults
// while the table is empty — note chip shown).

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  calcV2,
  DEFAULT_COST_LINES,
  TM_PAX_RATIO,
  type CalcV2Inputs,
  type CalcV2Mode,
  type CostBasis,
  type TaxRates,
} from "@/lib/calc/engine";
import {
  airportCode,
  CABINS,
  MAX_LEGS,
  sanitizePayload,
  type Cabin,
  type Leg,
  type ScenarioPayload,
  type TripKind,
} from "@/lib/calc/scenario";
import { Button } from "@/components/ui/Button";
import { markClean } from "@/components/shell/UnsavedGuard";
import type { RateCard } from "@/lib/rate-cards";
import { todayIST } from "../bookings/format";
import { RateCardPicker } from "./RateCardPicker";
import { AirportPicker } from "../bookings/AirportPicker";
import { LiveFarePicker } from "./LiveFarePicker";
import { guessIata } from "@/lib/flight-search";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  deleteScenario,
  saveScenario,
  type SavedScenario,
} from "./actions";

// ---------------------------------------------------------------- helpers

/** ₹ + Indian grouping, no decimals; minus sign before the ₹ (mockup style). */
function fmtINR(n: number): string {
  const r = Math.round(n);
  const s = Math.abs(r).toLocaleString("en-IN");
  return `${r < 0 ? "−₹" : "₹"}${s}`;
}
/** Tax rows show 2 decimals per the brief's rounding rules. */
function fmtINR2(n: number): string {
  const s = Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${n < 0 ? "−₹" : "₹"}${s}`;
}
/** Customer price: exact to the paisa, as saved (6562.5 → "₹6,562.50", 6563 → "₹6,563"). */
function fmtQuote(n: number): string {
  return Math.round(n * 100) % 100 === 0 ? fmtINR(n) : fmtINR2(n);
}
/** Rate fraction → display percent ("5", "2", "12.5"). */
function fmtPct(fraction: number): string {
  const p = fraction * 100;
  return Number.isInteger(p) ? String(p) : String(Math.round(p * 100) / 100);
}
/** digits-only string → Indian-grouped display ("180000" → "1,80,000"). */
function groupINR(digits: string): string {
  if (!digits) return "";
  return Number(digits).toLocaleString("en-IN");
}
function parseMoney(s: string): number {
  return Number(s.replace(/[^\d]/g, "")) || 0;
}
function cleanDigits(s: string, max = 8): string {
  const d = s.replace(/[^\d]/g, "").slice(0, max);
  return d.replace(/^0+(?=\d)/, "");
}
function fmtChipDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

type Row = {
  key: string;
  id: string;
  label: string;
  amount: string; // digits-only
  basis: CostBasis;
  intlOnly?: boolean;
  isSystem?: boolean;
};

function defaultRows(): Row[] {
  return DEFAULT_COST_LINES.map((l) => ({
    key: l.id,
    id: l.id,
    label: l.label,
    amount: "",
    basis: l.basis,
    intlOnly: l.intlOnly,
    isSystem: l.isSystem,
  }));
}

type Toast = { id: number; message: string; tone: "ok" | "warn" | "err" };

// ---------------------------------------------------------------- small UI

const inputCls =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

function Seg<T extends string>({
  value,
  options,
  onChange,
  grow,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  grow?: boolean;
}) {
  return (
    <div
      className={`${grow ? "flex w-full" : "inline-flex"} gap-[2px] rounded-[10px] bg-[#F4F0E6] p-[3px]`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`${grow ? "flex-1 sm:whitespace-nowrap" : "whitespace-nowrap"} cursor-pointer rounded-tt-sm border-none px-3 py-1.5 font-ui text-tt-sm font-bold ${
            o.value === value
              ? "bg-white text-tt-navy shadow-[0_1px_4px_rgba(27,43,75,.15)]"
              : "bg-transparent text-tt-muted"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function MoneyInput({
  value,
  onChange,
  placeholder,
  width = "w-24",
  ariaLabel,
}: {
  value: string;
  onChange: (digits: string) => void;
  placeholder?: string;
  width?: string;
  ariaLabel: string;
}) {
  return (
    <span className="inline-flex items-center rounded-tt-sm border border-tt-line bg-white px-2.5 transition-shadow focus-within:border-tt-gold focus-within:shadow-[0_0_0_3px_rgba(184,150,62,.12)]">
      <span className="mr-[5px] text-tt-md font-bold text-tt-gold">₹</span>
      <input
        aria-label={ariaLabel}
        inputMode="numeric"
        className={`${width} border-none bg-transparent py-2 font-ui text-tt-md font-bold text-tt-ink tabular-nums outline-none placeholder:font-semibold placeholder:text-tt-muted`}
        value={groupINR(value)}
        placeholder={placeholder}
        onChange={(e) => onChange(cleanDigits(e.target.value))}
      />
    </span>
  );
}

function Stepper({
  value,
  min,
  onChange,
  label,
}: {
  value: number;
  min: number;
  onChange: (v: number) => void;
  label: string;
}) {
  const btn =
    "grid h-7 w-7 cursor-pointer place-items-center rounded-full border-[1.5px] border-tt-navy bg-white text-[15px] leading-none font-bold text-tt-navy disabled:cursor-not-allowed disabled:opacity-30";
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={btn}
        disabled={value <= min}
        aria-label={`Decrease ${label}`}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <input
        aria-label={label}
        className="w-11 rounded-tt-sm border border-tt-line px-0.5 py-[5px] text-center font-ui text-tt-md font-semibold tabular-nums"
        value={value}
        onChange={(e) =>
          onChange(Math.max(min, Number(cleanDigits(e.target.value, 3)) || min))
        }
      />
      <button
        type="button"
        className={btn}
        aria-label={`Increase ${label}`}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

/** Gold-track switch (basis toggle / taxes-incl). Knob slides left↔right. */
function GoldTrack({ on, wide }: { on: boolean; wide?: boolean }) {
  const w = wide ? "w-[34px]" : "w-[30px]";
  const left = on ? (wide ? "left-[18px]" : "left-[14px]") : "left-[2px]";
  return (
    <span className={`relative ${w} h-[18px] shrink-0 rounded-full bg-tt-gold`}>
      <span
        className={`absolute top-[2px] ${left} h-3.5 w-3.5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,.25)] transition-all`}
      />
    </span>
  );
}

function BasisToggle({
  basis,
  onChange,
}: {
  basis: CostBasis;
  onChange: (b: CostBasis) => void;
}) {
  const side = (on: boolean) =>
    `inline-flex items-center gap-[3px] ${on ? "font-bold text-tt-ink" : "font-medium text-tt-muted"}`;
  return (
    <button
      type="button"
      onClick={() => onChange(basis === "head" ? "group" : "head")}
      className="inline-flex cursor-pointer items-center gap-[5px] border-none bg-transparent p-0.5 font-ui text-[11.5px] whitespace-nowrap"
      aria-label={`Cost basis: per ${basis}`}
    >
      <span className={side(basis === "head")}>head</span>
      <GoldTrack on={basis === "group"} />
      <span className={side(basis === "group")}>group</span>
    </button>
  );
}

function GoldSwitch({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className="inline-flex cursor-pointer items-center gap-1.5 border-none bg-transparent font-ui text-tt-sm font-semibold text-tt-ink"
      aria-pressed={on}
    >
      <GoldTrack on={on} wide />
      {label}
    </button>
  );
}

/** Pill chip with popover (Trip Planner chip row). */
function Chip({
  id,
  openChip,
  setOpenChip,
  icon,
  label,
  minW,
  children,
}: {
  id: string;
  openChip: string | null;
  setOpenChip: (v: string | null) => void;
  icon: string;
  label: string;
  minW?: boolean;
  children?: React.ReactNode;
}) {
  const open = openChip === id;
  return (
    <div className="relative" data-chip>
      <button
        type="button"
        onClick={() => setOpenChip(open ? null : id)}
        className={`inline-flex h-9 cursor-pointer items-center gap-[7px] rounded-[18px] border px-3.5 font-ui text-[12.5px] font-semibold whitespace-nowrap text-tt-ink ${
          open
            ? "border-tt-gold bg-tt-gold-soft"
            : "border-transparent bg-[#F4F0E6] hover:border-tt-line"
        } ${minW ? "min-w-[150px] justify-center" : ""}`}
      >
        <span className="opacity-70">{icon}</span> {label}
      </button>
      {open && children && (
        <div
          className="absolute top-[42px] left-0 z-40 w-[270px] rounded-tt border border-tt-line bg-white p-3.5 shadow-tt-pop"
        >
          {children}
        </div>
      )}
    </div>
  );
}

function PopRow({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between border-b border-tt-line-soft py-2 last:border-b-0">
      <div>
        <b className="block text-tt-md">{title}</b>
        {sub && <small className="text-tt-xs text-tt-muted">{sub}</small>}
      </div>
      {children}
    </div>
  );
}

const cardCls =
  "rounded-tt border border-tt-line bg-white p-4 shadow-[0_2px_12px_rgba(27,43,75,.08)]";

// ================================================================ main view

export function CalculatorView({
  taxRates,
  taxDefaulted,
  scenarios: initialScenarios,
  rateCards,
  canWrite,
  liveFares = false,
}: {
  taxRates: TaxRates;
  taxDefaulted: ("gst" | "tcs")[];
  scenarios: SavedScenario[];
  rateCards: RateCard[];
  canWrite: boolean;
  /** TRIAL: FLIGHT_SEARCH_TRIAL=1 and a FLIGHT_TRIAL_ROLES user. */
  liveFares?: boolean;
}) {
  // ---- Trip Planner ----
  const [mode, setMode] = useState<CalcV2Mode>("fit");
  const [tripType, setTripType] = useState<"domestic" | "international">("domestic");
  const [tripKind, setTripKind] = useState<TripKind>("round");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [infants, setInfants] = useState(0);
  const [tmCount, setTmCount] = useState(0);
  const [tmTouched, setTmTouched] = useState(false);
  const [foc, setFoc] = useState(false);
  const [cabin, setCabin] = useState<Cabin>("Economy");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [legs, setLegs] = useState<Leg[]>([]);
  const [daysManual, setDaysManual] = useState<string | null>(null);
  const [openChip, setOpenChip] = useState<string | null>(null);

  // ---- Vendor / operating / price-it ----
  const [rows, setRows] = useState<Row[]>(defaultRows);
  const customSeq = useRef(0);
  const [tmRate, setTmRate] = useState(""); // digits; "" → trip-type default
  const [overhead, setOverhead] = useState("");
  const [direction, setDirection] = useState<"cost-first" | "price-first">("cost-first");
  const [margin, setMargin] = useState("20");
  const [serviceFee, setServiceFee] = useState("");
  const [selling, setSelling] = useState("");
  const [includeGST, setIncludeGST] = useState(true);
  const [includeTCS, setIncludeTCS] = useState(true);

  // ---- Save / saved list ----
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  // last saved / loaded scenario: what "Create proposal" hands to the proposal form
  const [proposalFrom, setProposalFrom] = useState<{ id: string; no: string } | null>(null);
  const [scenarios, setScenarios] = useState(initialScenarios);
  const [search, setSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notSeeded, setNotSeeded] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  function toast(message: string, tone: Toast["tone"] = "ok") {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }

  // close chip popovers on outside click. React listens on document too, so a
  // chip's stopPropagation can't stop this; check where the click landed instead.
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest("[data-chip]")) setOpenChip(null);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  // ---- derived values ----
  const flightsOnly = mode === "flights-only";
  const intl = tripType === "international";
  const pax = Math.max(1, adults + (mode === "git" ? 0 : children));
  const effTm = flightsOnly
    ? 0
    : mode === "git" && !tmTouched
      ? Math.ceil(pax / TM_PAX_RATIO)
      : tmCount;
  const tmRateDefault = intl ? 3500 : 2000;
  const tmDailyRate = tmRate ? parseMoney(tmRate) : tmRateDefault;

  // Multi-city: route and dates come from the flight legs.
  const multi = tripKind === "multi";
  const legDates = legs.map((l) => l.date).filter(Boolean).sort();
  const tripStart = multi ? (legDates[0] ?? "") : startDate;
  const tripEnd = multi ? (legDates.at(-1) ?? "") : endDate;
  const tripOrigin = multi ? (legs[0]?.from ?? "") : origin;
  const tripDestination = multi ? (legs.at(-1)?.to ?? "") : destination;
  const setLeg = (i: number, patch: Partial<Leg>) =>
    setLegs((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const derivedDays =
    tripKind !== "oneway" && tripStart && tripEnd
      ? Math.max(
          1,
          Math.round(
            (Date.parse(tripEnd) - Date.parse(tripStart)) / 86_400_000,
          ) + 1,
        )
      : null;
  const tripDays =
    daysManual !== null ? Math.max(1, Number(daysManual) || 1) : (derivedDays ?? 5);

  const visibleRows = rows.filter((r) => {
    if (flightsOnly) return r.id === "flights";
    if (r.intlOnly && !intl) return false;
    return true;
  });

  const engineInputs: CalcV2Inputs = {
    mode,
    tripType,
    pax,
    tripDays,
    costLines: (flightsOnly ? rows.filter((r) => r.id === "flights") : rows).map(
      (r) => ({
        id: r.id,
        label: r.label,
        amount: parseMoney(r.amount),
        basis: r.basis,
        intlOnly: r.intlOnly,
        isSystem: r.isSystem,
      }),
    ),
    tmCount: effTm,
    tmDailyRate,
    foc,
    overhead: parseMoney(overhead),
    includeGST,
    includeTCS,
    serviceFee: parseMoney(serviceFee),
    direction,
    targetMarginPct: parseFloat(margin) || 0,
    sellingPricePerHead: parseMoney(selling),
  };

  const result = calcV2(engineInputs, taxRates);
  const tcsApplies = !flightsOnly && intl;

  // Hoisted: a useMemo dep list may only hold simple expressions.
  const engineInputsKey = JSON.stringify(engineInputs);
  const payload: ScenarioPayload = useMemo(
    () => ({
      engine: engineInputs,
      meta: {
        tripKind,
        adults,
        children,
        infants,
        cabin,
        startDate: tripStart,
        endDate: tripEnd,
        origin: tripOrigin,
        destination: tripDestination,
        legs: multi ? legs : [],
        daysManual: daysManual !== null,
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engineInputsKey, tripKind, adults, children, infants, cabin, tripStart, tripEnd, tripOrigin, tripDestination, multi, legs, daysManual],
  );

  // unsaved-changes guard (beforeunload; in-app modal deferred with router)
  const cleanRef = useRef<string | null>(null);
  useEffect(() => {
    if (cleanRef.current === null) cleanRef.current = JSON.stringify(payload);
  }, [payload]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (canWrite && cleanRef.current && JSON.stringify(payload) !== cleanRef.current)
        e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [payload, canWrite]);

  // ---- actions ----
  function clearPlanner() {
    setMode("fit");
    setTripType("domestic");
    setTripKind("round");
    setAdults(1);
    setChildren(0);
    setInfants(0);
    setTmCount(0);
    setTmTouched(false);
    setFoc(false);
    setCabin("Economy");
    setStartDate("");
    setEndDate("");
    setOrigin("");
    setDestination("");
    setLegs([]);
    setDaysManual(null);
    setTmRate(""); // trip type resets to domestic, so drop the day-rate override too
  }

  function resetForm() {
    clearPlanner();
    setRows(defaultRows());
    setTmRate("");
    setOverhead("");
    setDirection("cost-first");
    setMargin("20");
    setServiceFee("");
    setSelling("");
    setIncludeGST(true);
    setIncludeTCS(true);
    setSaveName("");
    cleanRef.current = null;
  }

  function changeMode(m: CalcV2Mode) {
    setMode(m);
    setTmTouched(false);
    if (m !== "git") setTmCount(0);
  }

  function changeTripType(t: "domestic" | "international") {
    setTripType(t);
    setTmRate(""); // switching trip type clears the manual day-rate override
  }

  async function onSave() {
    if (!saveName.trim()) {
      toast("Give the scenario a name first.", "err");
      return;
    }
    setSaving(true);
    const r = await saveScenario(saveName, payload);
    setSaving(false);
    if (r.ok) {
      setNotSeeded(false);
      setScenarios((s) => [r.scenario, ...s]);
      toast(`✓ Scenario saved — ${r.scenario.scenario_no}`);
      resetForm();
      markClean();
      setProposalFrom({ id: r.scenario.id, no: r.scenario.scenario_no });
    } else {
      if (r.notSeeded) setNotSeeded(true);
      toast(r.error, "err");
    }
  }

  function loadScenario(s: SavedScenario) {
    // Re-sanitize on load: the DB row is data, not trusted state (a hand-
    // edited or legacy payload must never hydrate the form with garbage).
    const p = sanitizePayload(s.inputs);
    if (!p) {
      toast("This scenario is corrupted and can't be loaded.", "err");
      return;
    }
    const e = p.engine;
    const m = p.meta;
    setMode(e.mode);
    setTripType(e.tripType);
    setTripKind(m?.tripKind ?? "round");
    setAdults(m?.adults ?? e.pax);
    setChildren(m?.children ?? 0);
    setInfants(m?.infants ?? 0);
    setCabin(m?.cabin ?? "Economy");
    setStartDate(m?.startDate ?? "");
    setEndDate(m?.endDate ?? "");
    setOrigin(m?.origin ?? "");
    setDestination(m?.destination ?? "");
    setLegs(m?.legs ?? []);
    setDaysManual(m?.daysManual ? String(e.tripDays) : null);
    setTmCount(e.tmCount);
    setTmTouched(true);
    setFoc(e.foc);
    setTmRate(e.tmDailyRate ? String(Math.round(e.tmDailyRate)) : "");
    setOverhead(e.overhead ? String(Math.round(e.overhead)) : "");
    setDirection(e.direction);
    setMargin(e.targetMarginPct != null ? String(e.targetMarginPct) : "20");
    setServiceFee(e.serviceFee ? String(Math.round(e.serviceFee)) : "");
    setSelling(
      e.sellingPricePerHead ? String(Math.round(e.sellingPricePerHead)) : "",
    );
    setIncludeGST(e.includeGST);
    setIncludeTCS(e.includeTCS);
    // merge saved lines onto the system rows (flights-only saves store fewer)
    const base = defaultRows();
    const extras: Row[] = [];
    for (const l of e.costLines) {
      const hit = base.find((b) => b.id === l.id);
      const amt = l.amount ? String(Math.round(l.amount)) : "";
      if (hit) {
        hit.amount = amt;
        hit.basis = l.basis;
      } else {
        extras.push({
          key: `custom-${++customSeq.current}`,
          id: l.id,
          label: l.label,
          amount: amt,
          basis: l.basis,
        });
      }
    }
    setRows([...base, ...extras]);
    setSaveName(s.name);
    // re-baseline the unsaved-changes guard: a just-loaded scenario is clean
    cleanRef.current = null;
    setProposalFrom({ id: s.id, no: s.scenario_no });
    toast(`Loaded “${s.name}”`, "warn");
  }

  async function onDelete(id: string) {
    const prev = scenarios;
    setScenarios((s) => s.filter((x) => x.id !== id));
    setConfirmDelete(null);
    const r = await deleteScenario(id);
    if (!r.ok) {
      setScenarios(prev);
      toast(r.error, "err");
    } else {
      toast("Scenario deleted", "warn");
    }
  }

  // ---- row helpers ----
  function patchRow(key: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  const [ratesOpen, setRatesOpen] = useState(false);
  function addRateLine(line: { label: string; amount: string; basis: CostBasis }) {
    const n = ++customSeq.current;
    setRows((rs) => [...rs, { key: `custom-${n}`, id: `custom-${n}`, ...line }]);
    setRatesOpen(false);
  }
  const [faresOpen, setFaresOpen] = useState(false);
  function applyLiveFare(perHead: number, summary: string) {
    patchRow("flights", { amount: String(perHead), basis: "head" });
    setFaresOpen(false);
    toast(`Flights set to ₹${perHead.toLocaleString("en-IN")} per person: ${summary}`);
  }
  function addRow() {
    const n = ++customSeq.current;
    setRows((rs) => [
      ...rs,
      { key: `custom-${n}`, id: `custom-${n}`, label: "", amount: "", basis: "head" },
    ]);
  }

  // ---- display strings ----
  const travellerTotal = adults + (mode === "git" ? 0 : children + infants);
  const travLabel = `${travellerTotal} traveller${travellerTotal === 1 ? "" : "s"}`;
  const tmLabel =
    effTm === 0 ? "No Tour Mgrs" : `${effTm} Tour Mgr${effTm === 1 ? "" : "s"}`;
  const kindLabel =
    tripKind === "round" ? "Round trip" : tripKind === "oneway" ? "One way" : "Multi-city";
  const kindIcon = tripKind === "oneway" ? "→" : tripKind === "multi" ? "⇉" : "⇄";
  const dateLabel = startDate
    ? tripKind === "oneway"
      ? fmtChipDate(startDate)
      : endDate
        ? `${fmtChipDate(startDate)} — ${fmtChipDate(endDate)}`
        : fmtChipDate(startDate)
    : "Select dates";
  const gstPct = fmtPct(taxRates.gst);
  const tcsPct = fmtPct(taxRates.tcs);

  const profitTone =
    result.marginAmount < 0
      ? "text-tt-red"
      : result.marginPct > 5
        ? "text-tt-green"
        : "text-tt-gold-ink";

  const filtered = scenarios.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const hay = `${s.name} ${s.scenario_no} ${airportCode(s.inputs?.meta?.origin ?? "")} ${airportCode(s.inputs?.meta?.destination ?? "")} ${s.inputs?.meta?.destination ?? ""}`;
    return hay.toLowerCase().includes(q);
  });

  function subLine(s: SavedScenario): string {
    const o = airportCode(s.inputs?.meta?.origin ?? "");
    const d = airportCode(s.inputs?.meta?.destination ?? "");
    const route = o && d ? `${o} + ${d}` : o || d;
    return [
      s.scenario_no,
      route,
      `${s.pax} pax`,
      `${fmtINR(Number(s.per_pax_price))}/head`,
      s.margin_percent != null
        ? `${Math.round(Number(s.margin_percent))}% margin`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  // ================================================================ render
  return (
    <>
      {/* A. Header bar */}
      <div className="mb-[18px] flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-1 h-7 w-1 shrink-0 rounded-sm bg-tt-gold" />
          <div>
            <h1 className="text-[26px] font-semibold">Profitability Calculator</h1>
            <div className="mt-[3px] text-tt-md text-tt-muted">
              Cost-first: enter what the vendor charges, set your margin, quote
              with confidence.
            </div>
            {taxDefaulted.length > 0 && (
              <span className="mt-1.5 inline-block rounded-tt-pill border border-[#E5D9AE] bg-tt-gold-soft px-3 py-[3px] text-tt-xs font-semibold text-tt-gold-ink">
                {taxDefaulted.length === 2
                  ? "Using default rates — tax rules pending CA confirmation"
                  : `Using default ${taxDefaulted[0].toUpperCase()} — pending CA confirmation`}
              </span>
            )}
          </div>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputCls} w-[176px]`}
              aria-label="Scenario name"
              placeholder="Save scenario as…"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
            />
            <Button variant="ghost" onClick={onSave} disabled={saving}>
              {saving ? "Saving…" : "⇩ Save scenario"}
            </Button>
          </div>
        )}
      </div>

      {notSeeded && (
        <div className="mb-3.5 rounded-[10px] border border-[#EDD9B4] bg-tt-amber-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-tt-amber">
          ID sequences not seeded yet — Super Admin must seed in Settings
          before scenarios can be saved.
        </div>
      )}

      {/* B. Two-column dashboard */}
      <div className="grid items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Card 1 — Trip Planner */}
          <div className={`${cardCls} rounded-2xl`}>
            <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold">Trip Planner</h3>
                <div className="mt-0.5 text-tt-sm text-tt-muted">
                  Route, travellers and dates for this quote
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Seg
                  value={mode}
                  onChange={changeMode}
                  options={[
                    { value: "fit", label: "FIT" },
                    { value: "git", label: "GIT" },
                    { value: "flights-only", label: "Flights Only" },
                  ]}
                />
                <Seg
                  value={tripType}
                  onChange={changeTripType}
                  options={[
                    { value: "domestic", label: "Domestic" },
                    { value: "international", label: "International" },
                  ]}
                />
                <button
                  type="button"
                  onClick={clearPlanner}
                  className="cursor-pointer border-none bg-transparent px-1 py-1.5 font-ui text-tt-sm font-semibold text-tt-red"
                >
                  Clear All
                </button>
              </div>
            </div>

            {/* chip row */}
            <div className="mb-3.5 flex flex-wrap gap-2">
              <Chip
                id="kind"
                openChip={openChip}
                setOpenChip={setOpenChip}
                icon={kindIcon}
                label={kindLabel}
                minW
              >
                {(
                  [
                    ["round", "⇄ Round trip"],
                    ["oneway", "→ One way"],
                    ["multi", "⇉ Multi-city"],
                  ] as [TripKind, string][]
                ).map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setTripKind(v);
                      if (v === "multi" && legs.length === 0)
                        // start from the current route: out, then on from the destination
                        setLegs([
                          { from: guessIata(origin) || origin, to: guessIata(destination) || destination, date: startDate },
                          { from: guessIata(destination) || destination, to: "", date: "" },
                        ]);
                      setOpenChip(null);
                    }}
                    className={`block w-full cursor-pointer rounded-tt-sm border-none bg-transparent px-2 py-2 text-left font-ui text-tt-md hover:bg-tt-gold-soft ${v === tripKind ? "font-bold text-tt-navy" : "text-tt-ink"}`}
                  >
                    {l}
                  </button>
                ))}
              </Chip>

              <Chip
                id="trav"
                openChip={openChip}
                setOpenChip={setOpenChip}
                icon="☺"
                label={travLabel}
              >
                <PopRow title="Adults" sub="Age 13+">
                  <Stepper value={adults} min={1} onChange={setAdults} label="Adults" />
                </PopRow>
                {mode !== "git" && (
                  <>
                    <PopRow title="Children" sub="Aged 2–11">
                      <Stepper value={children} min={0} onChange={setChildren} label="Children" />
                    </PopRow>
                    <PopRow title="Infants" sub="On lap">
                      <Stepper value={infants} min={0} onChange={setInfants} label="Infants" />
                    </PopRow>
                  </>
                )}
              </Chip>

              <Chip
                id="tm"
                openChip={openChip}
                setOpenChip={setOpenChip}
                icon="⚑"
                label={tmLabel}
                minW
              >
                <PopRow title="Tour Managers" sub={`1 per ${TM_PAX_RATIO} travellers`}>
                  <Stepper
                    value={effTm}
                    min={0}
                    onChange={(v) => {
                      setTmTouched(true);
                      setTmCount(v);
                    }}
                    label="Tour Managers"
                  />
                </PopRow>
                {effTm > 0 && (
                  <label className="mt-2 flex cursor-pointer items-center gap-2 text-tt-md font-semibold">
                    <input
                      type="checkbox"
                      checked={foc}
                      onChange={(e) => setFoc(e.target.checked)}
                    />
                    TM FOC
                    <span className="text-tt-xs font-normal text-tt-muted">
                      vendor comps the land package
                    </span>
                  </label>
                )}
              </Chip>

              <Chip
                id="cabin"
                openChip={openChip}
                setOpenChip={setOpenChip}
                icon="✈"
                label={cabin}
              >
                {CABINS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCabin(c);
                      setOpenChip(null);
                    }}
                    className={`block w-full cursor-pointer rounded-tt-sm border-none bg-transparent px-2 py-2 text-left font-ui text-tt-md hover:bg-tt-gold-soft ${c === cabin ? "font-bold text-tt-navy" : "text-tt-ink"}`}
                  >
                    {c}
                  </button>
                ))}
                <div className="mt-1 border-t border-tt-line-soft pt-2 text-tt-xs text-tt-muted">
                  Display only — doesn&apos;t change the cost math.
                </div>
              </Chip>

              {!multi && (
              <Chip
                id="dates"
                openChip={openChip}
                setOpenChip={setOpenChip}
                icon="▦"
                label={dateLabel}
              >
                <PopRow title={tripKind === "oneway" ? "Date" : "Start"}>
                  <input
                    type="date"
                    aria-label="Start date"
                    className="rounded-tt-sm border border-tt-line px-2 py-1.5 font-ui text-tt-sm"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </PopRow>
                {tripKind !== "oneway" && (
                  <PopRow title="End">
                    <input
                      type="date"
                      aria-label="End date"
                      className="rounded-tt-sm border border-tt-line px-2 py-1.5 font-ui text-tt-sm"
                      value={endDate}
                      min={startDate || undefined}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </PopRow>
                )}
              </Chip>
              )}
            </div>

            {/* multi-city: one row per flight */}
            {multi ? (
              <div className="flex flex-col gap-2 border-t border-tt-line-soft pt-3.5">
                {legs.map((l, i) => (
                  <div key={i} className="flex items-stretch gap-2">
                    <div className="grid flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_170px] items-end gap-2 rounded-[10px] border border-tt-line bg-white p-2.5 max-[760px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                      <AirportPicker label="From" value={l.from || null} exclude={l.to} allowAnyCode
                        onChange={(c) => setLeg(i, { from: c ?? "" })} />
                      <button
                        type="button"
                        title="Swap"
                        aria-label={`Swap from and to on flight ${i + 1}`}
                        onClick={() => setLeg(i, { from: l.to, to: l.from })}
                        className="h-9 w-9 shrink-0 cursor-pointer rounded-full border border-tt-line bg-white text-[15px] text-tt-navy hover:border-tt-gold"
                      >
                        ⇄
                      </button>
                      <AirportPicker label="To" value={l.to || null} exclude={l.from} allowAnyCode
                        onChange={(c) => setLeg(i, { to: c ?? "" })} />
                      <div className="max-[760px]:col-span-3">
                        <label htmlFor={`leg-date-${i}`} className="mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase">
                          Depart
                        </label>
                        <input
                          id={`leg-date-${i}`}
                          type="date"
                          className={inputCls}
                          value={l.date}
                          min={legs[i - 1]?.date || undefined}
                          onChange={(e) => setLeg(i, { date: e.target.value })}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove flight ${i + 1}`}
                      title="Remove flight"
                      disabled={legs.length <= 2}
                      onClick={() => setLegs((ls) => ls.filter((_, j) => j !== i))}
                      className="w-11 shrink-0 cursor-pointer rounded-[10px] border border-tt-line bg-white text-[16px] text-tt-muted hover:text-tt-red disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      🗑
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3">
                  {legs.length < MAX_LEGS && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setLegs((ls) => [...ls, { from: ls.at(-1)?.to ?? "", to: "", date: "" }])}
                    >
                      ＋ Add flight
                    </Button>
                  )}
                  {!flightsOnly && (
                    <span className={`rounded-tt-pill px-[9px] py-0.5 text-tt-xs font-semibold ${intl ? "bg-tt-navy-soft text-tt-navy" : "bg-tt-green-soft text-tt-green"}`}>
                      {intl ? `International — GST ${gstPct}% + TCS ${tcsPct}%` : `Domestic — GST ${gstPct}%`}
                    </span>
                  )}
                </div>
              </div>
            ) : (
            <div className="flex flex-wrap items-end gap-3 border-t border-tt-line-soft pt-3.5">
              <div className="min-w-[160px] flex-1">
                <label className="mb-[5px] block text-tt-xs font-semibold tracking-[.06em] text-tt-muted uppercase">
                  From
                </label>
                <input
                  aria-label="From"
                  className={inputCls}
                  value={origin}
                  placeholder="Where from?"
                  onChange={(e) => setOrigin(e.target.value)}
                />
              </div>
              <button
                type="button"
                title="Swap"
                aria-label="Swap origin and destination"
                onClick={() => {
                  setOrigin(destination);
                  setDestination(origin);
                }}
                className="h-10 w-10 shrink-0 cursor-pointer rounded-full border border-tt-line bg-white text-[16px] text-tt-navy hover:border-tt-gold"
              >
                ⇄
              </button>
              <div className="min-w-[160px] flex-1">
                <label className="mb-[5px] block text-tt-xs font-semibold tracking-[.06em] text-tt-muted uppercase">
                  To
                </label>
                <input
                  aria-label="To"
                  className={inputCls}
                  value={destination}
                  placeholder="Where to?"
                  onChange={(e) => setDestination(e.target.value)}
                />
              </div>
              {!flightsOnly && (
                <span
                  className={`mb-0.5 self-center rounded-tt-pill px-[9px] py-0.5 text-tt-xs font-semibold ${
                    intl
                      ? "bg-tt-navy-soft text-tt-navy"
                      : "bg-tt-green-soft text-tt-green"
                  }`}
                >
                  {intl
                    ? `International — GST ${gstPct}% + TCS ${tcsPct}%`
                    : `Domestic — GST ${gstPct}%`}
                </span>
              )}
            </div>
            )}

            {/* trip days strip */}
            <div className="mt-3.5 flex items-center gap-3 rounded-[10px] border border-tt-line bg-white px-3.5 py-2.5">
              <b className="text-tt-md">Trip days</b>
              <input
                aria-label="Trip days"
                className="w-14 rounded-tt-sm border border-tt-line px-1 py-1.5 text-center font-ui text-tt-md font-semibold tabular-nums"
                value={daysManual !== null ? daysManual : String(tripDays)}
                onChange={(e) => setDaysManual(cleanDigits(e.target.value, 3))}
              />
              <small className="text-tt-xs text-tt-muted">
                from dates — type to override
              </small>
            </div>
          </div>

          {/* Card 2 — Vendor costs */}
          <div className={cardCls}>
            <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
              <h3 className="text-[16px] font-semibold">Vendor costs</h3>
              <div className="flex gap-2">
                {liveFares && (
                  <Button variant="ghost" size="sm" onClick={() => setFaresOpen(true)}>
                    Live fares (trial)
                  </Button>
                )}
                {rateCards.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setRatesOpen(true)}>
                    From rate card
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="!border-tt-gold !text-tt-gold-ink"
                  onClick={addRow}
                >
                  ＋ Add item
                </Button>
              </div>
            </div>
            {ratesOpen && (
              <RateCardPicker
                cards={rateCards}
                day={/^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : todayIST()}
                onAdd={addRateLine}
                onClose={() => setRatesOpen(false)}
              />
            )}
            {faresOpen && (
              <LiveFarePicker
                initial={{
                  origin: guessIata(origin),
                  destination: guessIata(destination),
                  departureDate: /^\d{4}-\d{2}-\d{2}$/.test(startDate) && startDate >= todayIST() ? startDate : "",
                  returnDate: tripKind === "round" && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : "",
                  adults,
                  cabin,
                }}
                childrenAndInfants={mode === "git" ? 0 : children + infants}
                today={todayIST()}
                onUse={applyLiveFare}
                onClose={() => setFaresOpen(false)}
              />
            )}

            {visibleRows.map((r) => {
              const amt = parseMoney(r.amount);
              const perHead = r.basis === "head" ? amt : amt / pax;
              return (
                <div
                  key={r.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto_96px] items-center gap-[7px] border-b border-tt-line-soft py-[9px] max-[900px]:flex max-[900px]:flex-wrap max-[900px]:gap-2.5"
                >
                  {r.isSystem ? (
                    <div className="min-w-0 overflow-hidden rounded-tt-sm bg-[#F4F0E6] p-2 text-tt-sm font-semibold text-ellipsis whitespace-nowrap max-[900px]:flex-[1_1_100%] max-[900px]:whitespace-normal">
                      {r.label}
                    </div>
                  ) : (
                    <input
                      aria-label="Cost item label"
                      className="min-w-0 rounded-tt-sm border-none bg-[#F4F0E6] p-2 font-ui text-tt-sm font-semibold outline-none placeholder:font-normal max-[900px]:flex-[1_1_100%]"
                      placeholder="Item name…"
                      value={r.label}
                      onChange={(e) => patchRow(r.key, { label: e.target.value })}
                    />
                  )}
                  <MoneyInput
                    ariaLabel={`${r.label || "Item"} amount`}
                    value={r.amount}
                    width="w-[66px]"
                    onChange={(d) => patchRow(r.key, { amount: d })}
                  />
                  <BasisToggle
                    basis={r.basis}
                    onChange={(b) => patchRow(r.key, { basis: b })}
                  />
                  <div className="flex items-center justify-end gap-1 text-right text-tt-sm whitespace-nowrap text-tt-muted tabular-nums max-[900px]:ml-auto">
                    = {fmtINR(perHead)} /head
                    {!r.isSystem && (
                      <button
                        type="button"
                        title="Remove"
                        aria-label={`Remove ${r.label || "item"}`}
                        className="cursor-pointer border-none bg-transparent p-1 text-[14px] text-tt-muted hover:text-tt-red"
                        onClick={() =>
                          setRows((rs) => rs.filter((x) => x.key !== r.key))
                        }
                      >
                        ⌫
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            <div className="mt-0.5 flex items-center justify-between border-t border-tt-line pt-3">
              <span className="text-tt-md font-semibold">Total vendor cost/head</span>
              <b className="text-[15px] font-bold tabular-nums">
                {fmtINR(result.vendorCostPerHead)}
              </b>
            </div>
          </div>

          {/* Card 3 — Your operating costs */}
          <div className={cardCls}>
            <div className="mb-3.5 flex items-start justify-between">
              <h3 className="text-[16px] font-semibold">Your operating costs</h3>
            </div>
            {!flightsOnly &&
              (effTm === 0 ? (
                <div className="flex items-center py-[9px] text-tt-md text-tt-muted">
                  No tour manager staffed for this trip.
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 py-[9px] text-tt-md">
                  <span className="font-semibold">TM:</span> {effTm} ×
                  <MoneyInput
                    ariaLabel="Tour manager day rate"
                    value={tmRate}
                    width="w-16"
                    placeholder={tmRateDefault.toLocaleString("en-IN")}
                    onChange={setTmRate}
                  />
                  /day × {tripDays} day{tripDays === 1 ? "" : "s"} ={" "}
                  <b className="font-bold tabular-nums">{fmtINR(result.tmWages)}</b>
                  <span className="text-tt-muted">
                    (+ {fmtINR(result.tmTravelCost)} travel)
                  </span>
                </div>
              ))}
            <div
              className={`flex flex-wrap items-center gap-2 py-[9px] text-tt-md ${flightsOnly ? "" : "border-t border-tt-line-soft"}`}
            >
              <span className="font-semibold">
                Overhead per trip{" "}
                <span className="font-normal text-tt-muted">
                  (salary · rent · marketing share)
                </span>
              </span>
              <span className="ml-auto">
                <MoneyInput
                  ariaLabel="Overhead per trip"
                  value={overhead}
                  width="w-[110px]"
                  placeholder="0"
                  onChange={setOverhead}
                />
              </span>
            </div>
          </div>

          {/* Card 4 — Price it */}
          <div className={cardCls}>
            <div className="mb-3.5">
              <h3 className="text-[16px] font-semibold">Price it</h3>
            </div>
            <div className="mb-3.5">
              <Seg
                grow
                value={direction}
                onChange={setDirection}
                options={[
                  { value: "cost-first", label: "I know my costs → give me the price" },
                  { value: "price-first", label: "I have a price → show my margin" },
                ]}
              />
            </div>

            {direction === "cost-first" && !flightsOnly && (
              <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
                <label htmlFor="tmarg" className="text-[12.5px] font-semibold">
                  Target margin %
                </label>
                <input
                  id="tmarg"
                  inputMode="decimal"
                  className="w-[70px] rounded-tt-sm border border-tt-line px-2.5 py-2 text-right font-ui text-tt-md font-bold tabular-nums focus:border-tt-gold focus:shadow-[0_0_0_3px_rgba(184,150,62,.12)] focus:outline-none"
                  value={margin}
                  placeholder="20"
                  onChange={(e) =>
                    setMargin(e.target.value.replace(/[^\d.]/g, "").slice(0, 5))
                  }
                />
                <button
                  type="button"
                  onClick={() => setMargin("20")}
                  className="cursor-pointer rounded-tt-pill border border-[#E5D9AE] bg-tt-gold-soft px-3 py-[5px] font-ui text-tt-xs font-semibold text-tt-gold-ink"
                >
                  Typical escorted-tour net margin: 15–25% · sweet spot ~20%
                </button>
                {Number(margin) > 90 ? (
                  // the engine caps at 90%; say so instead of pricing silently at 90
                  <span role="alert" className="basis-full text-tt-xs font-semibold text-tt-red">
                    Margin can be at most 90% — the price below uses 90%.
                  </span>
                ) : (
                  <span className="basis-full text-tt-xs text-tt-muted">
                    price = cost ÷ (1−m)
                  </span>
                )}
              </div>
            )}

            {flightsOnly && (
              <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
                <label className="text-[12.5px] font-semibold">
                  Service fee (whole booking)
                </label>
                <MoneyInput
                  ariaLabel="Service fee (whole booking)"
                  value={serviceFee}
                  width="w-[110px]"
                  placeholder="0"
                  onChange={setServiceFee}
                />
              </div>
            )}

            {direction === "price-first" && (
              <div className="mb-3.5 flex flex-wrap items-center gap-3">
                <label className="text-[12.5px] font-semibold">
                  Selling price per head
                </label>
                <MoneyInput
                  ariaLabel="Selling price per head"
                  value={selling}
                  width="w-[110px]"
                  placeholder="0"
                  onChange={setSelling}
                />
                {!flightsOnly && (
                  <span className="flex items-center gap-3">
                    <span className="text-tt-sm font-semibold text-tt-muted">
                      Taxes incl.
                    </span>
                    <GoldSwitch on={includeGST} onChange={setIncludeGST} label="GST" />
                    {intl && (
                      <GoldSwitch on={includeTCS} onChange={setIncludeTCS} label="TCS" />
                    )}
                  </span>
                )}
              </div>
            )}

            <div className="rounded-tt bg-tt-navy p-4">
              <div className="mb-1 text-tt-md text-white/70">
                {direction === "cost-first"
                  ? "Quote this per head (incl. GST & TCS where applicable)"
                  : "Your net margin at that price"}
              </div>
              <div className="font-display text-[32px] text-white tabular-nums">
                {direction === "cost-first"
                  ? fmtQuote(result.customerPaysPerHead)
                  : parseMoney(selling) > 0
                    ? `${result.marginPct.toFixed(1)}%`
                    : "—"}
              </div>
            </div>
            <div className="mt-[9px] text-tt-sm text-tt-muted tabular-nums">
              Customer pays (total){" "}
              <b className="font-bold text-tt-ink">{fmtINR(result.customerPaysTotal)}</b>{" "}
              · Net profit{" "}
              <span className={`font-bold ${profitTone}`}>
                {fmtINR(result.marginAmount)}
              </span>
            </div>
          </div>
        </div>

        {/* Right rail */}
        <div className="flex flex-col gap-4 min-[1101px]:sticky min-[1101px]:top-1">
          {/* Live summary */}
          <div className={cardCls}>
            <div className="mb-3.5">
              <h3 className="text-[16px] font-semibold">Live summary</h3>
            </div>
            <SummaryRow label="Vendor cost/head" value={fmtINR(result.vendorCostPerHead)} />
            {!flightsOnly && (
              <>
                <SummaryRow label="TM travel" value={fmtINR(result.tmTravelCost)} />
                <SummaryRow label="TM wages" value={fmtINR(result.tmWages)} />
              </>
            )}
            <SummaryRow label="Opex/head (TM + overhead)" value={fmtINR(result.opexPerHead)} />
            <SummaryRow strong label="Total cost/head" value={fmtINR(result.totalCostPerHead)} />
            <SummaryRow label="Net price/head" value={fmtINR(result.netPricePerHead)} />
            {/* engine gst/tcs amounts are trip totals; this column is per head */}
            {!flightsOnly && (
              <SummaryRow
                tax
                label={`GST ${gstPct}% (SAC 998552)/head`}
                value={fmtINR2(result.gstAmount / pax)}
              />
            )}
            {tcsApplies && (
              <SummaryRow
                tax
                label={`TCS ${fmtPct(result.tcsRate / 100)}%/head`}
                value={fmtINR2(result.tcsAmount / pax)}
              />
            )}
            <SummaryRow strong label="Customer pays/head" value={fmtQuote(result.customerPaysPerHead)} />
            <SummaryRow strong last label="Customer pays (total)" value={fmtINR(result.customerPaysTotal)} />
            <div className="mt-2 border-t-2 border-tt-gold pt-3">
              <span className={`float-right mt-2 text-tt-sm font-bold ${profitTone}`}>
                {Math.round(result.marginPct)}% margin
              </span>
              <div className="font-display text-[16px] font-semibold">
                Net profit (trip)
              </div>
              <div className={`mt-0.5 font-display text-[22px] tabular-nums ${profitTone}`}>
                {fmtINR(result.marginAmount)}
              </div>
            </div>
            <Link
              href={proposalFrom ? `/proposals/new?scenario=${proposalFrom.id}` : "/proposals/new"}
              className="mt-3.5 block w-full rounded-tt-sm bg-tt-gold px-4 py-[9px] text-center font-ui text-tt-md font-semibold !text-tt-navy hover:brightness-108"
            >
              {proposalFrom ? `Create proposal from ${proposalFrom.no} →` : "Create proposal →"}
            </Link>
          </div>

          {/* Seats-filled sensitivity (GIT only) */}
          {mode === "git" && result.sensitivity.length > 0 && (
            <div className={cardCls}>
              <div className="mb-3.5">
                <h3 className="text-[16px] font-semibold">Seats-filled sensitivity</h3>
              </div>
              <table className="w-full border-collapse text-[12.5px] tabular-nums">
                <thead>
                  <tr>
                    {["Pax", "Cost/head", "Profit", "Margin"].map((h, i) => (
                      <th
                        key={h}
                        className={`border-b border-tt-line px-1.5 py-1.5 text-tt-xs font-semibold tracking-[.05em] text-tt-muted uppercase ${i === 0 ? "text-left" : "text-right"}`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.sensitivity.map((row) => {
                    const cur = row.pax === pax;
                    const tone =
                      row.marginPct < 0
                        ? "text-tt-red font-bold"
                        : row.marginPct > 5
                          ? "text-tt-green font-bold"
                          : "";
                    return (
                      <tr key={row.pax} className={cur ? "bg-[#F4F0E6] font-bold" : ""}>
                        <td className="border-b border-tt-line-soft px-1.5 py-[7px]">
                          {row.pax}
                        </td>
                        <td className="border-b border-tt-line-soft px-1.5 py-[7px] text-right">
                          {fmtINR(row.costPerHead)}
                        </td>
                        <td
                          className={`border-b border-tt-line-soft px-1.5 py-[7px] text-right ${row.profit < 0 ? "font-bold text-tt-red" : ""}`}
                        >
                          {fmtINR(row.profit)}
                        </td>
                        <td className={`border-b border-tt-line-soft px-1.5 py-[7px] text-right ${tone}`}>
                          {row.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Saved Trips */}
          <div className={cardCls}>
            <div className="mb-3.5">
              <h3 className="text-[16px] font-semibold">Saved Trips</h3>
            </div>
            <div className="relative mb-2.5">
              <span className="absolute top-2 left-2.5 text-tt-md text-tt-muted">⌕</span>
              <input data-guard-ignore
                className={`${inputCls} pl-[30px]`}
                aria-label="Search saved scenarios"
                placeholder="Search by destination or name…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {filtered.length === 0 ? (
              <EmptyState
                title={
                  scenarios.length === 0 ? "No saved scenarios yet" : "No matches"
                }
              >
                {scenarios.length === 0 && (
                  <>
                    1. Price a trip with the calculator.
                    <br />
                    2. Name it and hit “Save scenario” — it lands here.
                  </>
                )}
              </EmptyState>
            ) : (
              filtered.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center gap-2 border-b border-tt-line-soft py-[9px] last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-tt-md">{s.name}</b>
                    <small className="text-tt-xs text-tt-muted tabular-nums">
                      {subLine(s)}
                    </small>
                  </div>
                  {confirmDelete === s.id ? (
                    <span className="flex items-center gap-1 text-tt-sm font-semibold whitespace-nowrap">
                      Delete?
                      <button
                        type="button"
                        className="cursor-pointer border-none bg-transparent p-1 font-bold text-tt-red"
                        onClick={() => onDelete(s.id)}
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        className="cursor-pointer border-none bg-transparent p-1 text-tt-muted"
                        onClick={() => setConfirmDelete(null)}
                      >
                        ✕
                      </button>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        title="Load"
                        aria-label={`Load ${s.name}`}
                        className="cursor-pointer border-none bg-transparent p-1 text-tt-md text-tt-muted hover:text-tt-navy"
                        onClick={() => loadScenario(s)}
                      >
                        ⇪
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          title="Delete"
                          aria-label={`Delete ${s.name}`}
                          className="cursor-pointer border-none bg-transparent p-1 text-tt-md text-tt-muted hover:text-tt-red"
                          onClick={() => setConfirmDelete(s.id)}
                        >
                          ⌦
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* toasts */}
      <div className="fixed right-5 bottom-5 z-[200] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex min-w-[240px] gap-[9px] rounded-[10px] px-4 py-[11px] text-tt-md font-medium text-white shadow-tt-pop ${
              t.tone === "err"
                ? "bg-tt-red"
                : t.tone === "warn"
                  ? "bg-tt-amber"
                  : "bg-tt-green"
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </>
  );
}

function SummaryRow({
  label,
  value,
  strong,
  tax,
  last,
}: {
  label: string;
  value: string;
  strong?: boolean;
  tax?: boolean;
  last?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between py-[7px] text-tt-md ${last ? "" : "border-b border-tt-line-soft"} ${tax ? "text-tt-muted" : ""}`}
    >
      <span className={strong ? "font-bold" : ""}>{label}</span>
      <span className={`tabular-nums ${strong ? "font-bold" : "font-semibold"}`}>
        {value}
      </span>
    </div>
  );
}
