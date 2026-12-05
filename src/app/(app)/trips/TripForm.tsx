"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { FIELD_INPUT, FIELD_LABEL } from "../vendors/VendorForm";
import { createTrip, type ActionState } from "./actions";

export type TripValues = {
  name: string;
  destination: string | null;
  kind: "fixed" | "custom";
  international: boolean;
  start_date: string | null;
  end_date: string | null;
  capacity: number | null;
  notes: string | null;
};

/** Field set shared by New trip and the trip page's edit form. */
export function TripFields({ v }: { v?: TripValues }) {
  const [kind, setKind] = useState(v?.kind ?? "custom");
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="col-span-2">
        <label className={FIELD_LABEL} htmlFor="tf-name">Name</label>
        <input id="tf-name" name="name" required maxLength={160} defaultValue={v?.name} className={FIELD_INPUT} placeholder="e.g. Ladakh Bike Expedition — June batch" />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="tf-dest">Destination</label>
        <input id="tf-dest" name="destination" defaultValue={v?.destination ?? ""} className={FIELD_INPUT} placeholder="e.g. Leh, Ladakh" />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="tf-kind">Type</label>
        <select id="tf-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as "fixed" | "custom")} className={FIELD_INPUT}>
          <option value="custom">Custom (one party)</option>
          <option value="fixed">Fixed departure (seats)</option>
        </select>
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="tf-start">Starts</label>
        <input id="tf-start" name="start_date" type="date" defaultValue={v?.start_date ?? ""} className={FIELD_INPUT} />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="tf-end">Ends</label>
        <input id="tf-end" name="end_date" type="date" defaultValue={v?.end_date ?? ""} className={FIELD_INPUT} />
      </div>
      {kind === "fixed" && (
        <div>
          <label className={FIELD_LABEL} htmlFor="tf-cap">Seats</label>
          <input id="tf-cap" name="capacity" inputMode="numeric" required defaultValue={v?.capacity ?? ""} className={FIELD_INPUT} />
        </div>
      )}
      <label className="flex items-center gap-2 self-end pb-2 text-tt-md">
        <input type="checkbox" name="international" defaultChecked={v?.international} />
        International (collect passports)
      </label>
      <div className="col-span-2">
        <label className={FIELD_LABEL} htmlFor="tf-notes">Notes</label>
        <textarea id="tf-notes" name="notes" rows={2} defaultValue={v?.notes ?? ""} className={FIELD_INPUT} />
      </div>
    </div>
  );
}

export function NewTripModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await createTrip(prev, f);
    if (next.ok && next.id) router.push(`/trips/${next.id}`);
    return next;
  }, {});

  return (
    <>
      <Button variant="gold" onClick={() => setOpen(true)}>+ New trip</Button>
      {open && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pending) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pending) setOpen(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="new-trip-title" className="max-h-full w-full overflow-y-auto max-w-[540px] rounded-tt bg-white p-5 shadow-tt-modal">
            <h2 id="new-trip-title" className="mb-1 text-[17px] font-semibold">New trip</h2>
            <p className="mb-3.5 text-tt-md text-tt-muted">
              For one booking, use <b>Create trip</b> on the booking instead — it copies the dates.
            </p>
            <form action={formAction} onSubmit={keepValues(formAction)}>
              <TripFields />
              {state.error && <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">{state.error}</div>}
              <div className="mt-[18px] flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
                <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Create trip"}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
