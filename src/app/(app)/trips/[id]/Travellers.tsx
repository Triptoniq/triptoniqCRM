"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { StatusChip } from "@/components/ui/StatusChip";
import { keepValues } from "@/lib/forms";
import { todayIST } from "../../bookings/format";
import { FIELD_INPUT, FIELD_LABEL } from "../../vendors/VendorForm";
import { addTraveller, removeTraveller, saveTravellerDocs, type ActionState } from "../actions";
import { passportWarning } from "../format";

export type Traveller = {
  id: string;
  full_name: string;
  phone: string | null;
  booking_no: string | null;
  docs: { date_of_birth: string | null; passport_no: string | null; passport_expiry: string | null } | null;
};

const WARNING = {
  missing: { label: "No passport", variant: "amber" },
  expired: { label: "Passport expired", variant: "red" },
  "expires-before-return": { label: "Passport expires before return", variant: "red" },
  "under-6-months": { label: "Passport < 6 months after return", variant: "amber" },
} as const;

const SMALL_INPUT = `${FIELD_INPUT} !py-1.5`;

function TravellerDocs({ tripId, t }: { tripId: string; t: Traveller }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveTravellerDocs, {});
  return (
    <form action={action} onSubmit={keepValues(action)} className="mt-2 grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2 max-[700px]:grid-cols-2">
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="traveller_id" value={t.id} />
      <div>
        <label className={FIELD_LABEL} htmlFor={`dob-${t.id}`}>Date of birth</label>
        <input id={`dob-${t.id}`} name="date_of_birth" type="date" defaultValue={t.docs?.date_of_birth ?? ""} className={SMALL_INPUT} />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor={`pp-${t.id}`}>Passport no.</label>
        <input id={`pp-${t.id}`} name="passport_no" maxLength={12} defaultValue={t.docs?.passport_no ?? ""} className={SMALL_INPUT} autoComplete="off" />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor={`exp-${t.id}`}>Expiry</label>
        <input id={`exp-${t.id}`} name="passport_expiry" type="date" defaultValue={t.docs?.passport_expiry ?? ""} className={SMALL_INPUT} />
      </div>
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>{pending ? "Saving…" : state.ok ? "Saved ✓" : "Save"}</Button>
      {state.error && <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
    </form>
  );
}

export function Travellers({
  tripId,
  kind,
  capacity,
  international,
  tripEnd,
  travellers,
  bookings,
  canSeeDocs,
  writable,
}: {
  tripId: string;
  kind: "fixed" | "custom";
  capacity: number | null;
  international: boolean;
  tripEnd: string | null;
  travellers: Traveller[];
  bookings: { id: string; booking_no: string }[];
  canSeeDocs: boolean;
  writable: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await addTraveller(prev, f);
    if (next.ok) formRef.current?.reset();
    return next;
  }, {});
  const full = kind === "fixed" && capacity !== null && travellers.length >= capacity;
  const today = todayIST();

  const remove = async (t: Traveller) => {
    const r = await removeTraveller(tripId, t.id);
    setError(r.ok ? "" : (r.error ?? ""));
  };

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-tt-h3 font-semibold">Travellers</h3>
        <span className="text-tt-md text-tt-muted tabular-nums">
          {kind === "fixed" ? `${travellers.length} of ${capacity} seats` : `${travellers.length} travelling`}
        </span>
      </div>
      {error && <div role="alert" className="mb-2 text-tt-caption font-semibold text-tt-red">{error}</div>}
      {international && !canSeeDocs && travellers.length > 0 && (
        <p className="mb-2 text-tt-sm text-tt-muted">Passport details are visible to ops and admins only.</p>
      )}

      {travellers.length === 0 ? (
        <p className="mb-3 text-tt-md text-tt-muted">No travellers yet. Add each person as named on their ID.</p>
      ) : (
        <ul className="mb-3">
          {travellers.map((t) => {
            const warn = international && canSeeDocs ? passportWarning(t.docs?.passport_expiry ?? null, tripEnd, today) : null;
            return (
              <li key={t.id} className="border-b border-tt-line-soft py-2.5 last:border-b-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-tt-md">
                    <b>{t.full_name}</b>
                    {warn && (
                      <span className="ml-2">
                        <StatusChip variant={WARNING[warn].variant}>{WARNING[warn].label}</StatusChip>
                      </span>
                    )}
                    <div className="text-tt-muted">{[t.phone, t.booking_no].filter(Boolean).join(" · ") || "—"}</div>
                  </div>
                  {writable && (
                    <button type="button" onClick={() => void remove(t)} aria-label={`Remove ${t.full_name}`} className="cursor-pointer text-tt-caption font-semibold text-tt-red">
                      Remove
                    </button>
                  )}
                </div>
                {international && canSeeDocs && writable && <TravellerDocs tripId={tripId} t={t} />}
              </li>
            );
          })}
        </ul>
      )}

      {writable && (
        full ? (
          <p className="border-t border-tt-line-soft pt-3 text-tt-md font-semibold text-tt-amber">
            This departure is full. Raise the seats in Edit trip to add more.
          </p>
        ) : (
          <form ref={formRef} action={formAction} onSubmit={keepValues(formAction)} className="grid grid-cols-[1.4fr_1fr_1fr_auto] items-end gap-2 border-t border-tt-line-soft pt-3 max-[700px]:grid-cols-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <div>
              <label className={FIELD_LABEL} htmlFor="tv-name">Name (as on ID)</label>
              <input id="tv-name" name="full_name" required maxLength={160} className={FIELD_INPUT} />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="tv-phone">Phone</label>
              <input id="tv-phone" name="phone" inputMode="tel" className={FIELD_INPUT} />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="tv-booking">Booking</label>
              <select id="tv-booking" name="booking_id" defaultValue="" className={FIELD_INPUT}>
                <option value="">—</option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>{b.booking_no}</option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="ghost" disabled={pending}>{pending ? "Adding…" : "+ Add"}</Button>
            {state.error && <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
          </form>
        )
      )}
    </div>
  );
}
