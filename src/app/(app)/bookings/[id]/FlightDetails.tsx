"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { addFlightSegment, addPassenger, removeFlightRow } from "../actions";
import { formatDate } from "../format";

export type Segment = {
  id: string;
  airline: string | null;
  flight_no: string | null;
  from_airport: string;
  to_airport: string;
  depart_date: string | null;
  depart_time: string | null;
  arrive_time: string | null;
  pnr: string | null;
  baggage: string | null;
};
export type Passenger = { id: string; full_name: string; ticket_no: string | null; seat: string | null };

type State = { error?: string; ok?: boolean };
const CARD = "rounded-tt border border-tt-line bg-tt-card p-4";
const IN =
  "w-full rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none";

/** A useActionState form that clears itself after a successful save. */
function useClearingForm(action: (p: State, f: FormData) => Promise<State>) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, run, pending] = useActionState<State, FormData>(async (p, f) => {
    const next = await action(p, f);
    if (next.ok) ref.current?.reset();
    return next;
  }, {});
  return [ref, state, run, pending] as const;
}

export function FlightDetails({
  bookingId,
  segments,
  passengers,
  writable,
}: {
  bookingId: string;
  segments: Segment[];
  passengers: Passenger[];
  writable: boolean;
}) {
  const [segRef, segState, segAction, segPending] = useClearingForm(addFlightSegment);
  const [paxRef, paxState, paxAction, paxPending] = useClearingForm(addPassenger);
  const [error, setError] = useState("");

  const remove = async (table: "booking_flight_segments" | "booking_passengers", id: string) => {
    const r = await removeFlightRow(bookingId, table, id);
    setError(r.ok ? "" : r.error);
  };

  return (
    <>
      <div className={CARD}>
        <h3 className="mb-3 text-tt-h3 font-semibold">Sectors</h3>
        {error && <div role="alert" className="mb-2 text-tt-caption font-semibold text-tt-red">{error}</div>}
        {segments.length === 0 ? (
          <p className="mb-3 text-tt-md text-tt-muted">No sectors yet. Add each flight leg with its PNR.</p>
        ) : (
          <ul className="mb-3">
            {segments.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-2 border-b border-tt-line-soft py-2 last:border-b-0">
                <div className="text-tt-md">
                  <b className="tabular-nums">{s.from_airport} → {s.to_airport}</b>
                  {(s.airline || s.flight_no) && <span className="ml-2">{[s.airline, s.flight_no].filter(Boolean).join(" ")}</span>}
                  {s.pnr && <span className="ml-2 rounded-tt-pill bg-tt-gold-soft px-2 py-[1px] text-tt-xs font-semibold text-tt-gold-ink">PNR {s.pnr}</span>}
                  <div className="text-tt-muted">
                    {[
                      s.depart_date ? formatDate(s.depart_date) : null,
                      s.depart_time ? `dep ${s.depart_time}` : null,
                      s.arrive_time ? `arr ${s.arrive_time}` : null,
                      s.baggage,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </div>
                </div>
                {writable && (
                  <button type="button" onClick={() => void remove("booking_flight_segments", s.id)} aria-label={`Remove sector ${s.from_airport}-${s.to_airport}`} className="cursor-pointer text-tt-caption font-semibold text-tt-red">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {writable && (
          <form ref={segRef} action={segAction} onSubmit={keepValues(segAction)} className="grid grid-cols-4 gap-2 border-t border-tt-line-soft pt-3 max-[700px]:grid-cols-2">
            <input type="hidden" name="booking_id" value={bookingId} />
            <input name="from_airport" required maxLength={3} placeholder="From (DEL)" aria-label="From airport" className={`${IN} uppercase`} />
            <input name="to_airport" required maxLength={3} placeholder="To (DXB)" aria-label="To airport" className={`${IN} uppercase`} />
            <input name="airline" placeholder="Airline" aria-label="Airline" className={IN} />
            <input name="flight_no" placeholder="Flight (6E 1407)" aria-label="Flight number" className={`${IN} uppercase`} />
            <input name="depart_date" type="date" aria-label="Departure date" className={IN} />
            <input name="depart_time" type="time" aria-label="Departure time" className={IN} />
            <input name="arrive_time" type="time" aria-label="Arrival time" className={IN} />
            <input name="pnr" maxLength={8} placeholder="PNR" aria-label="PNR" className={`${IN} uppercase`} />
            <input name="baggage" placeholder="Baggage (30 kg + 7 kg cabin)" aria-label="Baggage" className={`${IN} col-span-3 max-[700px]:col-span-2`} />
            <Button type="submit" variant="ghost" disabled={segPending}>{segPending ? "Adding…" : "+ Add sector"}</Button>
            {segState.error && <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{segState.error}</div>}
          </form>
        )}
      </div>

      <div className={CARD}>
        <h3 className="mb-3 text-tt-h3 font-semibold">Passengers</h3>
        {passengers.length === 0 ? (
          <p className="mb-3 text-tt-md text-tt-muted">No passengers yet. Add each person as named on their ID.</p>
        ) : (
          <ul className="mb-3">
            {passengers.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-2 border-b border-tt-line-soft py-2 last:border-b-0">
                <div className="text-tt-md">
                  <b>{p.full_name}</b>
                  <div className="text-tt-muted">
                    {[p.ticket_no ? `Ticket ${p.ticket_no}` : null, p.seat ? `Seat ${p.seat}` : null].filter(Boolean).join(" · ") || "—"}
                  </div>
                </div>
                {writable && (
                  <button type="button" onClick={() => void remove("booking_passengers", p.id)} aria-label={`Remove ${p.full_name}`} className="cursor-pointer text-tt-caption font-semibold text-tt-red">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {writable && (
          <form ref={paxRef} action={paxAction} onSubmit={keepValues(paxAction)} className="grid grid-cols-[1.5fr_1fr_80px_auto] gap-2 border-t border-tt-line-soft pt-3 max-[700px]:grid-cols-2">
            <input type="hidden" name="booking_id" value={bookingId} />
            <input name="full_name" required maxLength={160} placeholder="Name as on ID" aria-label="Passenger name" className={IN} />
            <input name="ticket_no" placeholder="Ticket no." aria-label="Ticket number" className={IN} />
            <input name="seat" maxLength={5} placeholder="Seat" aria-label="Seat" className={`${IN} uppercase`} />
            <Button type="submit" variant="ghost" disabled={paxPending}>{paxPending ? "Adding…" : "+ Add"}</Button>
            {paxState.error && <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{paxState.error}</div>}
          </form>
        )}
      </div>
    </>
  );
}
