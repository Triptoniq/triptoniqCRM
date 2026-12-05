"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { FIELD_INPUT, FIELD_LABEL } from "../../vendors/VendorForm";
import { addItineraryItem, deleteItineraryItem, moveItineraryItem, type ActionState } from "../actions";
import { dayDate, itineraryDayCount } from "../format";

export type ItineraryItem = {
  id: string;
  day_no: number;
  position: number;
  kind: string;
  time_text: string | null;
  title: string;
  details: string | null;
  vendor_name: string | null;
};

const KIND_LABEL: Record<string, string> = {
  stay: "Stay",
  transport: "Transport",
  activity: "Activity",
  meal: "Meal",
  other: "Other",
};

export function Itinerary({
  tripId,
  startDate,
  days,
  items,
  vendors,
  writable,
}: {
  tripId: string;
  startDate: string | null;
  days: number | null; // from the trip's dates
  items: ItineraryItem[];
  vendors: { id: string; name: string }[];
  writable: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await addItineraryItem(prev, f);
    if (next.ok) {
      // keep the chosen day for the next item, clear the rest
      const day = (formRef.current?.elements.namedItem("day_no") as HTMLSelectElement | null)?.value;
      formRef.current?.reset();
      if (day && formRef.current) (formRef.current.elements.namedItem("day_no") as HTMLSelectElement).value = day;
    }
    return next;
  }, {});

  const count = itineraryDayCount(days, items);
  const byDay = Array.from({ length: count }, (_, i) =>
    items.filter((it) => it.day_no === i + 1).sort((a, b) => a.position - b.position),
  );

  const run = async (p: Promise<ActionState>) => {
    const r = await p;
    setError(r.ok ? "" : (r.error ?? ""));
  };

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <h3 className="mb-3 text-tt-h3 font-semibold">Itinerary</h3>
      {error && <div role="alert" className="mb-2 text-tt-caption font-semibold text-tt-red">{error}</div>}

      {items.length === 0 && <p className="mb-3 text-tt-md text-tt-muted">Nothing planned yet. Add the first item below.</p>}

      {byDay.map((dayItems, i) =>
        dayItems.length === 0 && items.length === 0 ? null : (
          <section key={i} className="mb-3">
            <h4 className="mb-1.5 text-tt-md font-semibold">
              Day {i + 1}
              {startDate && <span className="ml-1.5 font-normal text-tt-muted">· {dayDate(startDate, i + 1)}</span>}
            </h4>
            {dayItems.length === 0 ? (
              <p className="border-l-2 border-tt-line-soft pl-3 text-tt-sm text-tt-muted">Free day / nothing planned.</p>
            ) : (
              <ol className="border-l-2 border-tt-gold-soft">
                {dayItems.map((it, j) => (
                  <li key={it.id} className="flex items-start justify-between gap-2 py-1.5 pl-3">
                    <div className="text-tt-md">
                      <span className="mr-1.5 rounded-tt-pill bg-tt-navy-soft px-2 py-[1px] text-tt-xs font-semibold text-tt-navy">
                        {KIND_LABEL[it.kind] ?? it.kind}
                      </span>
                      {it.time_text && <span className="mr-1.5 tabular-nums text-tt-muted">{it.time_text}</span>}
                      <b>{it.title}</b>
                      {it.vendor_name && <span className="text-tt-muted"> · {it.vendor_name}</span>}
                      {it.details && <div className="text-tt-sm whitespace-pre-wrap text-tt-muted">{it.details}</div>}
                    </div>
                    {writable && (
                      <div className="flex shrink-0 items-center gap-1 text-tt-caption">
                        <button type="button" disabled={j === 0} onClick={() => void run(moveItineraryItem(tripId, it.id, "up"))} aria-label={`Move ${it.title} up`} className="cursor-pointer px-1 disabled:opacity-30">↑</button>
                        <button type="button" disabled={j === dayItems.length - 1} onClick={() => void run(moveItineraryItem(tripId, it.id, "down"))} aria-label={`Move ${it.title} down`} className="cursor-pointer px-1 disabled:opacity-30">↓</button>
                        <button type="button" onClick={() => void run(deleteItineraryItem(tripId, it.id))} aria-label={`Remove ${it.title}`} className="cursor-pointer px-1 font-semibold text-tt-red">✕</button>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        ),
      )}

      {writable && (
        <form ref={formRef} action={formAction} onSubmit={keepValues(formAction)} className="grid grid-cols-[110px_130px_100px_1fr] gap-2 border-t border-tt-line-soft pt-3 max-[700px]:grid-cols-2">
          <input type="hidden" name="trip_id" value={tripId} />
          <div>
            <label className={FIELD_LABEL} htmlFor="it-day">Day</label>
            <select id="it-day" name="day_no" defaultValue="1" className={FIELD_INPUT}>
              {Array.from({ length: Math.min(90, count + (days ? 0 : 1)) }, (_, i) => (
                <option key={i} value={i + 1}>Day {i + 1}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={FIELD_LABEL} htmlFor="it-kind">Type</label>
            <select id="it-kind" name="kind" defaultValue="activity" className={FIELD_INPUT}>
              {Object.entries(KIND_LABEL).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={FIELD_LABEL} htmlFor="it-time">Time</label>
            <input id="it-time" name="time_text" maxLength={40} className={FIELD_INPUT} placeholder="09:30" />
          </div>
          <div>
            <label className={FIELD_LABEL} htmlFor="it-title">Title</label>
            <input id="it-title" name="title" required maxLength={200} className={FIELD_INPUT} placeholder="e.g. Desert safari with BBQ dinner" />
          </div>
          <div className="col-span-2 max-[700px]:col-span-2">
            <label className={FIELD_LABEL} htmlFor="it-vendor">Vendor (optional)</label>
            <select id="it-vendor" name="vendor_id" defaultValue="" className={FIELD_INPUT}>
              <option value="">—</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className={FIELD_LABEL} htmlFor="it-details">Details (optional)</label>
            <input id="it-details" name="details" className={FIELD_INPUT} placeholder="Pickup from hotel lobby, carry ID" />
          </div>
          {state.error && <div role="alert" className="col-span-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
          <div className="col-span-4 flex justify-end max-[700px]:col-span-2">
            <Button type="submit" variant="ghost" disabled={pending}>{pending ? "Adding…" : "+ Add to itinerary"}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
