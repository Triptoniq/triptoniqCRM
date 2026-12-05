"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import {
  directBookingTotals,
  validateDirectBooking,
  DESCRIPTION_MAX,
  FLIGHT_NOTES_MAX,
  type DirectBookingType,
} from "@/lib/bookings/direct";
import { createDirectBooking, searchMembers, type MemberOption } from "./actions";
import { AirportPicker } from "./AirportPicker";
import { formatPaise } from "./format";

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

/** "18,500" / "₹ 1500.50" → number; blank → null; junk → NaN. */
function parseAmount(s: string): number | null {
  const t = s.replace(/[,₹\s]/g, "");
  return t === "" ? null : Number(t);
}

/** formatMoney rounds to whole rupees — GST can carry paise. */

export function NewBookingModal({
  gstPercent,
  onClose,
}: {
  gstPercent: number;
  onClose: () => void;
}) {
  const router = useRouter();

  const [member, setMember] = useState<MemberOption | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberOption[]>([]);
  const [searching, setSearching] = useState(false);

  const [type, setType] = useState<DirectBookingType>("flight");
  const [description, setDescription] = useState(""); // flight: notes
  const [fromAirport, setFromAirport] = useState<string | null>(null);
  const [toAirport, setToAirport] = useState<string | null>(null);
  const [travelStart, setTravelStart] = useState("");
  const [travelEnd, setTravelEnd] = useState("");
  const [fareStr, setFareStr] = useState("");
  const [markupStr, setMarkupStr] = useState("");
  const [feeStr, setFeeStr] = useState("");

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fare = type === "flight" ? parseAmount(fareStr) : null;
  const markup = type === "flight" ? parseAmount(markupStr) : null;
  const fee = parseAmount(feeStr);
  const amountsOk = [fare, markup, fee].every((n) => n === null || Number.isFinite(n));
  const totals = directBookingTotals(
    type,
    amountsOk ? fare : null,
    amountsOk ? markup : null,
    amountsOk ? fee : null,
    gstPercent,
  );

  // Debounced customer search; stale responses are ignored. Short queries
  // just hide the dropdown (render checks the length), so no setState here.
  useEffect(() => {
    if (member) return;
    const q = query.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      const rows = await searchMembers(q);
      if (!cancelled) {
        setResults(rows);
        setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, member]);

  // Dialog semantics (same as RecordPaymentModal): focus in, Escape closes.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const submit = async () => {
    setError("");
    const input = {
      memberId: member?.id ?? "",
      type,
      description,
      fromAirport: type === "flight" ? fromAirport : null,
      toAirport: type === "flight" ? toAirport : null,
      fareAmount: fare,
      markupAmount: markup,
      serviceFee: fee,
      travelStart: travelStart || null,
      travelEnd: travelEnd || null,
      enquiryId: null,
    };
    // client mirror of the DB rules (create_direct_booking is authoritative)
    const checked = validateDirectBooking(input);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    const res = await createDirectBooking(input);
    if (res.ok) {
      router.push(`/bookings/${res.id}`);
      return; // keep busy — the page is navigating away
    }
    setBusy(false);
    setError(res.error);
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nb-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100vh-40px)] w-full max-w-[520px] overflow-y-auto rounded-tt bg-white p-5 shadow-tt-modal focus:outline-none"
      >
        <h2 id="nb-modal-title" className="mb-1.5 text-[17px] font-semibold">
          New booking
        </h2>
        <p className="mb-3.5 text-tt-md text-tt-muted">
          Flight tickets and services sold without a proposal. Tours come from
          accepted proposals.
        </p>

        {/* Customer */}
        <div className="relative mb-3.5">
          <label htmlFor="nb-customer" className={FIELD_LABEL}>
            Customer
          </label>
          {member ? (
            <div className="flex items-center justify-between rounded-tt-sm border border-tt-line px-3 py-2 text-tt-md">
              <span>
                <b className="font-semibold">{member.name}</b>
                <span className="text-tt-muted">
                  {" "}
                  · {member.member_no}
                  {member.phone ? ` · ${member.phone}` : ""}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setMember(null);
                  setQuery("");
                }}
                disabled={busy}
              >
                Change
              </Button>
            </div>
          ) : (
            <>
              <input
                id="nb-customer"
                className={INPUT}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, phone, email or member no."
                autoComplete="off"
              />
              {query.trim().length >= 2 && (
                <div className="absolute right-0 left-0 z-10 mt-1 max-h-[240px] overflow-y-auto rounded-tt-sm border border-tt-line bg-white shadow-tt-modal">
                  {searching && results.length === 0 ? (
                    <div className="px-3 py-2 text-tt-md text-tt-muted">Searching…</div>
                  ) : results.length === 0 ? (
                    <div className="px-3 py-2 text-tt-md text-tt-muted">
                      No customers found — add them on the Customers page first.
                    </div>
                  ) : (
                    results.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="block w-full cursor-pointer px-3 py-2 text-left text-tt-md hover:bg-tt-gold-soft"
                        onClick={() => {
                          setMember(m);
                          setResults([]);
                        }}
                      >
                        <b className="font-semibold">{m.name}</b>
                        <span className="text-tt-muted">
                          {" "}
                          · {m.member_no}
                          {m.phone ? ` · ${m.phone}` : ""}
                          {m.email ? ` · ${m.email}` : ""}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Type */}
        <div className="mb-3.5">
          <span className={FIELD_LABEL}>Type</span>
          <div className="flex gap-2" role="radiogroup" aria-label="Booking type">
            {(["flight", "service"] as const).map((t) => (
              <Button
                key={t}
                role="radio"
                aria-checked={type === t}
                variant={type === t ? "primary" : "ghost"}
                size="sm"
                onClick={() => setType(t)}
                disabled={busy}
              >
                {t === "flight" ? "Flight" : "Service"}
              </Button>
            ))}
          </div>
        </div>

        {/* Route (flight) */}
        {type === "flight" && (
          <div className="mb-3.5 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <AirportPicker
              label="From"
              value={fromAirport}
              onChange={setFromAirport}
              exclude={toAirport}
              disabled={busy}
            />
            <button
              type="button"
              aria-label="Swap From and To"
              title="Swap"
              className="mb-[3px] cursor-pointer rounded-full border border-tt-line bg-white px-2 py-1 text-tt-md text-tt-navy hover:bg-tt-gold-soft disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy || (!fromAirport && !toAirport)}
              onClick={() => {
                setFromAirport(toAirport);
                setToAirport(fromAirport);
              }}
            >
              ⇄
            </button>
            <AirportPicker
              label="To"
              value={toAirport}
              onChange={setToAirport}
              exclude={fromAirport}
              disabled={busy}
            />
          </div>
        )}

        {/* Description (service) / Notes (flight) */}
        <div className="mb-3.5">
          <label htmlFor="nb-desc" className={FIELD_LABEL}>
            {type === "flight" ? "Notes (optional)" : "Description"}
          </label>
          <input
            id="nb-desc"
            className={INPUT}
            value={description}
            maxLength={type === "flight" ? FLIGHT_NOTES_MAX : DESCRIPTION_MAX}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={
              type === "flight" ? "e.g. IndiGo 6E-203 · 2 pax · PNR X7K2QP" : "e.g. Visa assistance — Dubai"
            }
          />
        </div>

        {/* Dates */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="mb-3.5">
            <label htmlFor="nb-start" className={FIELD_LABEL}>
              Travel date
            </label>
            <input
              id="nb-start"
              type="date"
              className={INPUT}
              value={travelStart}
              onChange={(e) => setTravelStart(e.target.value)}
            />
          </div>
          <div className="mb-3.5">
            <label htmlFor="nb-end" className={FIELD_LABEL}>
              Return (optional)
            </label>
            <input
              id="nb-end"
              type="date"
              className={INPUT}
              value={travelEnd}
              min={travelStart || undefined}
              onChange={(e) => setTravelEnd(e.target.value)}
            />
          </div>
        </div>

        {/* Amounts */}
        {type === "flight" ? (
          <div className="grid grid-cols-3 gap-2.5">
            <div className="mb-3.5">
              <label htmlFor="nb-fare" className={FIELD_LABEL}>
                Fare (₹)
              </label>
              <input
                id="nb-fare"
                className={`${INPUT} tabular-nums`}
                value={fareStr}
                onChange={(e) => setFareStr(e.target.value)}
                inputMode="decimal"
                placeholder="18,500"
              />
            </div>
            <div className="mb-3.5">
              <label htmlFor="nb-markup" className={FIELD_LABEL}>
                Markup (opt.)
              </label>
              <input
                id="nb-markup"
                className={`${INPUT} tabular-nums`}
                value={markupStr}
                onChange={(e) => setMarkupStr(e.target.value)}
                inputMode="decimal"
                placeholder="0"
              />
            </div>
            <div className="mb-3.5">
              <label htmlFor="nb-fee" className={FIELD_LABEL}>
                Service fee (₹)
              </label>
              <input
                id="nb-fee"
                className={`${INPUT} tabular-nums`}
                value={feeStr}
                onChange={(e) => setFeeStr(e.target.value)}
                inputMode="decimal"
                placeholder="0"
              />
            </div>
          </div>
        ) : (
          <div className="mb-3.5">
            <label htmlFor="nb-amount" className={FIELD_LABEL}>
              Amount (₹)
            </label>
            <input
              id="nb-amount"
              className={`${INPUT} tabular-nums`}
              value={feeStr}
              onChange={(e) => setFeeStr(e.target.value)}
              inputMode="decimal"
              placeholder="1,500"
            />
          </div>
        )}

        {/* Totals */}
        <div className="mb-2 rounded-tt-sm bg-tt-gold-soft px-3.5 py-2.5 text-tt-md">
          {type === "flight" && (
            <>
              <div className="flex justify-between">
                <span className="text-tt-muted">Subtotal</span>
                <span className="tabular-nums">{formatPaise(totals.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-tt-muted">GST {gstPercent}% on fare</span>
                <span className="tabular-nums">{formatPaise(totals.gst)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{formatPaise(totals.total)}</span>
          </div>
          {type === "service" && (
            <div className="mt-0.5 text-tt-caption text-tt-muted">No GST on service bookings.</div>
          )}
        </div>

        {error && (
          <div className="mb-2 text-tt-caption font-semibold text-tt-red">{error}</div>
        )}

        <div className="mt-[18px] flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="gold" onClick={() => void submit()} disabled={busy || !member}>
            {busy
              ? "Creating…"
              : `Create booking${totals.total > 0 ? ` · ${formatPaise(totals.total)}` : ""}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Header button + modal. Rendered only for roles that may create bookings. */
export function NewBookingButton({ gstPercent }: { gstPercent: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="gold" onClick={() => setOpen(true)}>
        New booking
      </Button>
      {open && <NewBookingModal gstPercent={gstPercent} onClose={() => setOpen(false)} />}
    </>
  );
}
