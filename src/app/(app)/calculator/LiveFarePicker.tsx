"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { AirportPicker } from "../bookings/AirportPicker";
import { CABINS, type Cabin } from "@/lib/calc/scenario";
import {
  CABIN_TO_API,
  fmtDuration,
  perHeadInr,
  type FlightOption,
  type FlightPick,
} from "@/lib/flight-search";
import { getInrRate, getLiveFlight, searchLiveFlights } from "./flight-actions";

const field =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md focus:border-tt-gold focus:outline-none"; // same height as AirportPicker
const lbl = "mb-1 block text-tt-xs font-semibold tracking-[.06em] text-tt-muted uppercase";

/** "2026-12-01T10:30:00" (airport local time) → "01 Dec 10:30" */
function fmtWhen(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso);
  if (!m) return iso;
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m[2] - 1];
  return `${m[3]} ${mon} ${m[4]}`;
}

/** "…T10:30:00" → "10:30" */
const hm = (iso: string) => /T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "";
/** "…T10:30" → "10 Dec" */
const day = (iso: string) => fmtWhen(iso).slice(0, 6);
/** Days between the two local dates, for the "+1" marker. */
function plusDays(dep: string, arr: string): number {
  const d = (s: string) => Date.parse(s.slice(0, 10) + "T00:00:00Z");
  const n = Math.round((d(arr) - d(dep)) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const stopsLabel = (n: number) => (n === 0 ? "Non-stop" : `${n} stop${n === 1 ? "" : "s"}`);

function StopsChip({ n }: { n: number }) {
  return (
    <span
      className={`rounded-tt-pill px-2 py-0.5 text-tt-xs font-semibold ${
        n === 0 ? "bg-tt-green-soft text-tt-green" : "bg-tt-slate-soft text-tt-slate"
      }`}
    >
      {stopsLabel(n)}
    </span>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className={lbl}>{label}</div>
      <div className="text-tt-md text-tt-ink">{value}</div>
    </div>
  );
}

const yesNo = (v: boolean | null) => (v == null ? "Not stated" : v ? "Yes" : "No");

// Departure strings are local ISO times from one origin, so they compare as text.
const SORTS = {
  priceAsc: { label: "Price: low to high", cmp: (a: FlightOption, b: FlightOption) => a.price - b.price },
  priceDesc: { label: "Price: high to low", cmp: (a: FlightOption, b: FlightOption) => b.price - a.price },
  depAsc: { label: "Departure: earliest", cmp: (a: FlightOption, b: FlightOption) => a.departure.localeCompare(b.departure) },
  depDesc: { label: "Departure: latest", cmp: (a: FlightOption, b: FlightOption) => b.departure.localeCompare(a.departure) },
} as const;
type SortKey = keyof typeof SORTS;

const money = (n: number, cur: string) =>
  `${cur === "INR" ? "₹" : cur + " "}${n.toLocaleString("en-IN", { minimumFractionDigits: cur === "INR" ? 0 : 2, maximumFractionDigits: 2 })}`;

/** TRIAL: search live fares and put the per-person price on the Flights line. */
export function LiveFarePicker({
  initial,
  childrenAndInfants,
  today,
  onUse,
  onClose,
}: {
  initial: { origin: string; destination: string; departureDate: string; returnDate: string; adults: number; cabin: Cabin };
  childrenAndInfants: number;
  today: string;
  onUse: (perHeadInr: number, summary: string) => void;
  onClose: () => void;
}) {
  const [origin, setOrigin] = useState(initial.origin);
  const [destination, setDestination] = useState(initial.destination);
  const [departureDate, setDepartureDate] = useState(initial.departureDate);
  const [returnDate, setReturnDate] = useState(initial.returnDate);
  const [roundTrip, setRoundTrip] = useState(!!initial.returnDate);
  const [adults, setAdults] = useState(Math.min(Math.max(initial.adults, 1), 9));
  const [cabin, setCabin] = useState<Cabin>(initial.cabin);

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flights, setFlights] = useState<FlightOption[] | null>(null);
  const [searchedAdults, setSearchedAdults] = useState(adults);
  const [picked, setPicked] = useState<FlightOption | null>(null);
  const [detail, setDetail] = useState<FlightPick | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [rate, setRate] = useState("");
  const [rateCur, setRateCur] = useState(""); // currency the rate box holds a rate for
  const [rateDate, setRateDate] = useState<string | null>(null); // set while the rate is the fetched one
  const [rateMsg, setRateMsg] = useState<string | null>(null);
  const pickSeq = useRef(0);
  const [sort, setSort] = useState<SortKey>("priceAsc");
  const [nonStopOnly, setNonStopOnly] = useState(false);
  const shown = (flights ?? []).filter((f) => !nonStopOnly || f.stops === 0).sort(SORTS[sort].cmp);

  async function search() {
    if (roundTrip && !returnDate) return setError("Pick a return date, or switch to One way.");
    setSearching(true);
    setError(null);
    setFlights(null);
    setPicked(null);
    setDetail(null);
    pickSeq.current++; // drop any detail still loading
    const r = await searchLiveFlights({
      origin: origin.trim().toUpperCase(),
      destination: destination.trim().toUpperCase(),
      departureDate,
      returnDate: roundTrip ? returnDate : "",
      adults,
      cabinClass: CABIN_TO_API[cabin],
    });
    setSearching(false);
    if (!r.ok) return setError(r.error);
    setSearchedAdults(adults);
    setFlights(r.data);
    if (r.data[0]) await ensureRate(r.data[0].currency);
  }

  async function pick(f: FlightOption) {
    const seq = ++pickSeq.current;
    setPicked(f);
    setDetail(null);
    setError(null);
    setLoadingDetail(true);
    const r = await getLiveFlight(f.id);
    if (seq !== pickSeq.current) return; // a newer pick won
    setLoadingDetail(false);
    if (!r.ok) return setError(r.error);
    setDetail(r.data);
    await ensureRate(r.data.currency);
  }

  /** Fill the rate box with today's rate, unless it already holds one for this currency. */
  async function ensureRate(cur: string) {
    if (cur === "INR" || cur === rateCur) return;
    setRate("");
    setRateDate(null);
    setRateMsg("Fetching today's rate…");
    const fx = await getInrRate(cur);
    if (!fx.ok) return setRateMsg(fx.error);
    setRate(String(fx.data.rate));
    setRateCur(cur);
    setRateDate(fx.data.date);
    setRateMsg(null);
  }

  // ₹ for a list price, when the rate box holds a usable rate for its currency
  const rateNum = Number(rate);
  const inInr = (f: FlightOption) =>
    f.currency === "INR" ? f.price : f.currency === rateCur && rateNum > 0 && rateNum < 1000 ? f.price * rateNum : null;

  const perHead = detail
    ? perHeadInr(detail.total, searchedAdults, detail.currency, Number(rate))
    : null;
  const route = detail?.slices.map((s) => `${s.origin}→${s.destination}`).join(" · ") ?? "";
  const numbers = detail?.slices.flatMap((s) => s.flightNumbers).join(", ") ?? "";

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lf-title"
        className="max-h-full w-full max-w-[640px] overflow-y-auto rounded-tt bg-white p-5 shadow-tt-modal"
      >
        <h2 id="lf-title" className="mb-1 flex items-center gap-2 text-[17px] font-semibold">
          Live fares
          <span className="rounded-tt-pill bg-tt-gold-soft px-2 py-0.5 text-tt-xs font-semibold text-tt-gold-ink">TRIAL</span>
        </h2>
        <p className="mb-3 text-tt-md text-tt-muted">
          Test fares from the flight API. Prices change and expire; re-check before quoting a customer.
        </p>

        <form
          className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!searching) search();
          }}
        >
          <div className="col-span-2 flex gap-2 sm:col-span-3" role="radiogroup" aria-label="Trip type">
            {([["One way", false], ["Round trip", true]] as const).map(([label, rt]) => (
              <Button key={label} type="button" role="radio" aria-checked={roundTrip === rt}
                variant={roundTrip === rt ? "primary" : "ghost"} size="sm" onClick={() => setRoundTrip(rt)}>
                {label}
              </Button>
            ))}
          </div>
          <div data-guard-ignore>
            <AirportPicker label="From" value={origin || null} exclude={destination} allowAnyCode
              onChange={(c) => setOrigin(c ?? "")} />
          </div>
          <div data-guard-ignore>
            <AirportPicker label="To" value={destination || null} exclude={origin} allowAnyCode
              onChange={(c) => setDestination(c ?? "")} />
          </div>
          <div>
            <label htmlFor="lf-adults" className={lbl}>Adults</label>
            <input data-guard-ignore id="lf-adults" className={field} type="number" min={1} max={9} value={adults}
              onChange={(e) => setAdults(Math.min(Math.max(Math.trunc(Number(e.target.value)) || 1, 1), 9))} />
          </div>
          <div>
            <label htmlFor="lf-dep" className={lbl}>Depart</label>
            <input data-guard-ignore id="lf-dep" className={field} type="date" min={today} value={departureDate}
              onChange={(e) => setDepartureDate(e.target.value)} />
          </div>
          {roundTrip && (
            <div>
              <label htmlFor="lf-ret" className={lbl}>Return</label>
              <input data-guard-ignore id="lf-ret" className={field} type="date" min={departureDate || today} value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)} />
            </div>
          )}
          <div>
            <label htmlFor="lf-cabin" className={lbl}>Cabin</label>
            <select data-guard-ignore id="lf-cabin" className={field} value={cabin} onChange={(e) => setCabin(e.target.value as Cabin)}>
              {CABINS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2 flex justify-end sm:col-span-3">
            <Button type="submit" disabled={searching}>{searching ? "Searching… (up to 30 s)" : "Search"}</Button>
          </div>
        </form>

        {childrenAndInfants > 0 && (
          <p className="mb-3 rounded-tt-sm bg-tt-cream px-3 py-2 text-tt-sm text-tt-ink">
            The calculator has {childrenAndInfants} child/infant traveller{childrenAndInfants === 1 ? "" : "s"}. These fares are for
            adults only, and the Flights line applies the adult price to everyone. Adjust it by hand if needed.
          </p>
        )}

        {error && (
          <p role="alert" className="mb-3 rounded-tt-sm bg-tt-red-soft px-3 py-2 text-tt-sm text-tt-red">{error}</p>
        )}

        {flights && (
          <>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-tt-xs text-tt-muted">
                {shown.length === flights.length ? flights.length : `${shown.length} of ${flights.length}`} flight
                {flights.length === 1 ? "" : "s"} · prices are the total for {searchedAdults} adult
                {searchedAdults === 1 ? "" : "s"}
              </p>
              <div data-guard-ignore className="flex items-center gap-3 text-tt-sm">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={nonStopOnly} onChange={(e) => setNonStopOnly(e.target.checked)}
                    className="accent-tt-gold" />
                  Non-stop only
                </label>
                <label htmlFor="lf-sort" className="sr-only">Sort flights</label>
                <select id="lf-sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}
                  className="rounded-tt-sm border border-tt-line bg-white px-2 py-1 text-tt-sm focus:border-tt-gold focus:outline-none">
                  {Object.entries(SORTS).map(([k, s]) => (
                    <option key={k} value={k}>{s.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <ul className="mb-3 max-h-[300px] overflow-y-auto rounded-tt-sm border border-tt-line-soft">
              {shown.length === 0 ? (
                <li className="p-3 text-tt-md text-tt-muted">
                  {flights.length === 0
                    ? "No flights found for this search."
                    : "No non-stop flights. Untick “Non-stop only” to see all."}
                </li>
              ) : (
                shown.map((f) => {
                  const on = picked?.id === f.id;
                  const plus = plusDays(f.departure, f.arrival);
                  return (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => pick(f)}
                        aria-pressed={on}
                        className={`grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_132px_104px] items-center gap-4 border-b border-l-[3px] border-b-tt-line-soft px-3 py-2.5 text-left last:border-b-0 ${
                          on ? "border-l-tt-gold bg-tt-gold-soft" : "border-l-transparent hover:bg-tt-cream"
                        }`}
                      >
                        <span className="min-w-0">
                          <b className="block truncate text-tt-md">{f.airline}</b>
                          <span className="text-tt-xs text-tt-muted">
                            {day(f.departure)}
                            {f.returnTrip ? " · return trip" : ""}
                          </span>
                        </span>
                        <span className="text-center">
                          <span className="block text-tt-md font-semibold tabular-nums">
                            {hm(f.departure)} → {hm(f.arrival)}
                            {plus > 0 && <sup className="ml-0.5 text-tt-xs text-tt-red">+{plus}</sup>}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-tt-xs text-tt-muted">
                            {fmtDuration(f.durationMinutes)} <StopsChip n={f.stops} />
                          </span>
                        </span>
                        <span className="text-right whitespace-nowrap tabular-nums">
                          {(() => {
                            const inr = inInr(f);
                            if (inr == null || f.currency === "INR")
                              return <span className="text-tt-md font-semibold">{money(f.price, f.currency)}</span>;
                            return (
                              <>
                                <span className="block text-tt-md font-semibold">
                                  ₹{Math.round(inr).toLocaleString("en-IN")}
                                </span>
                                <span className="block text-tt-xs text-tt-muted">{money(f.price, f.currency)}</span>
                              </>
                            );
                          })()}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </>
        )}

        {picked && loadingDetail && <p className="mb-3 text-tt-md text-tt-muted">Loading fare details…</p>}

        {detail && (
          <div className="mb-1 rounded-tt-sm border border-tt-line-soft text-tt-md">
            <div className="border-b border-tt-line-soft px-3 py-2.5">
              <b>{picked?.airline}</b>
              {detail.slices.map((s, i) => (
                <div key={i} className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold">{s.origin} → {s.destination}</span>
                  <span className="text-tt-muted tabular-nums">
                    {fmtWhen(s.departure)} → {hm(s.arrival)}
                    {plusDays(s.departure, s.arrival) > 0 && ` (+${plusDays(s.departure, s.arrival)})`}
                  </span>
                  <StopsChip n={s.stops} />
                  {s.flightNumbers.length > 0 && (
                    <span className="text-tt-xs text-tt-muted">{s.flightNumbers.join(", ")}</span>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 px-3 py-2.5 sm:grid-cols-4">
              <Fact
                label={`Total · ${searchedAdults} adult${searchedAdults === 1 ? "" : "s"}`}
                value={<b className="tabular-nums">{money(detail.total, detail.currency)}</b>}
              />
              <Fact
                label="Base + tax"
                value={
                  detail.base != null && detail.tax != null ? (
                    <span className="tabular-nums">
                      {money(detail.base, detail.currency)} + {money(detail.tax, detail.currency)}
                    </span>
                  ) : (
                    "Not stated"
                  )
                }
              />
              <Fact
                label="Baggage"
                value={
                  detail.baggage.length
                    ? detail.baggage.map((b) => `${b.quantity} ${b.type.replace("_", "-")}`).join(", ")
                    : "None listed"
                }
              />
              <Fact
                label="Rules"
                value={
                  <>
                    <span className="block">Refund: {yesNo(detail.refundable)}</span>
                    <span className="block">Change: {yesNo(detail.changeable)}</span>
                  </>
                }
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-tt-sm bg-tt-cream px-3 py-2.5">
              {detail.currency !== "INR" ? (
                <div>
                  <div className="flex items-center gap-2">
                    <label htmlFor="lf-rate" className="font-semibold">1 {detail.currency} = ₹</label>
                    <input data-guard-ignore id="lf-rate" inputMode="decimal" value={rate} placeholder="e.g. 110.50"
                      onChange={(e) => {
                        setRate(e.target.value.replace(/[^\d.]/g, "").slice(0, 8));
                        setRateCur(detail.currency); // a typed rate is kept for later picks
                        setRateDate(null);
                        setRateMsg(null);
                      }}
                      className="w-[110px] rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-right tabular-nums focus:border-tt-gold focus:outline-none" />
                  </div>
                  <p className="mt-1 text-tt-xs text-tt-muted">
                    {rateMsg ??
                      (rateDate
                        ? `ECB rate, ${day(rateDate + "T00:00")} ${rateDate.slice(0, 4)}. Edit if your bank's rate differs.`
                        : "Your rate")}
                  </p>
                </div>
              ) : (
                <span className="text-tt-muted">Priced in INR</span>
              )}
              <span className="text-right">
                <span className="block text-tt-xs text-tt-muted">Per person</span>
                {perHead != null ? (
                  <b className="text-[17px] tabular-nums">₹{perHead.toLocaleString("en-IN")}</b>
                ) : (
                  <span className="text-tt-md text-tt-muted">Enter the rate</span>
                )}
              </span>
            </div>
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={perHead == null}
            onClick={() => perHead != null && onUse(perHead, `${picked?.airline ?? ""} ${route}${numbers ? ` (${numbers})` : ""}`.trim())}
          >
            Use for Flights line
          </Button>
        </div>
      </div>
    </div>
  );
}
