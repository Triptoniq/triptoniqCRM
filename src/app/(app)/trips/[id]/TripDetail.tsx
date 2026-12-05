"use client";

import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import { keepValues } from "@/lib/forms";
import { formatDate, formatMoney, PAYMENT_STATUS_LABEL, type PaymentStatus } from "../../bookings/format";
import { FIELD_INPUT, FIELD_LABEL } from "../../vendors/VendorForm";
import { linkBooking, linkBookingByNo, updateTrip, type ActionState } from "../actions";
import { STATUS_CHIP, tripDays, type TripStatus } from "../format";
import { TripFields, type TripValues } from "../TripForm";
import { Itinerary, type ItineraryItem } from "./Itinerary";
import { Travellers, type Traveller } from "./Travellers";
import { ShareItinerary } from "./ShareItinerary";
import { Checklist, type Customer, type Staff, type Task } from "./Checklist";
import { ProfitLoss, type Expense, type Pnl } from "./ProfitLoss";

type Booking = {
  id: string;
  booking_no: string;
  status: string;
  payment_status: PaymentStatus;
  total: number;
  customer: string;
};

const CARD = "rounded-tt border border-tt-line bg-tt-card p-4";
const TH = "border-b border-tt-line px-2 py-1.5 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const TD = "border-b border-tt-line-soft px-2 py-2 text-tt-md";

export function TripDetail({
  trip: t,
  bookings,
  items,
  vendors,
  travellers,
  canSeeDocs,
  liveLink,
  tasks,
  staff,
  customers,
  finance,
  closed,
  canReopen,
  canWrite,
}: {
  trip: TripValues & { id: string; status: TripStatus };
  bookings: Booking[];
  items: ItineraryItem[];
  vendors: { id: string; name: string }[];
  travellers: Traveller[];
  canSeeDocs: boolean;
  liveLink: { views: number; expires_at: string } | null;
  tasks: Task[];
  staff: Staff[];
  customers: Customer[];
  finance: { pnl: Pnl | null; expenses: Expense[]; payments: { id: string; label: string }[] } | null;
  closed: { at: string; by: string | null } | null;
  canReopen: boolean;
  canWrite: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [edit, editAction, editPending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await updateTrip(prev, f);
    if (next.ok) setEditing(false);
    return next;
  }, {});
  const linkRef = useRef<HTMLFormElement>(null);
  const [link, linkAction, linkPending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await linkBookingByNo(prev, f);
    if (next.ok) linkRef.current?.reset();
    return next;
  }, {});

  const chip = STATUS_CHIP[t.status];
  const days = tripDays(t.start_date, t.end_date);
  const writable = canWrite && t.status !== "cancelled";

  const unlink = async (bookingId: string) => {
    const r = await linkBooking(bookingId, null);
    if (!r.ok) setError(r.error ?? "");
  };

  return (
    <>
      <div className="mb-[18px] flex items-start justify-between">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <StatusChip variant={chip.variant}>{chip.label}</StatusChip>
            <StatusChip variant="navy">{t.kind === "fixed" ? "Fixed departure" : "Custom"}</StatusChip>
            {t.international && <StatusChip variant="gold">International</StatusChip>}
          </div>
          <h1 className="text-tt-h1 font-semibold">{t.name}</h1>
          <div className="mt-1 text-tt-md text-tt-muted">
            {[
              t.destination,
              t.start_date ? `${formatDate(t.start_date)}${t.end_date ? ` – ${formatDate(t.end_date)}` : ""}` : "Dates not set",
              days ? `${days} day${days === 1 ? "" : "s"}` : null,
              t.kind === "fixed" ? `${t.capacity} seats` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        {canWrite && !editing && <Button variant="ghost" onClick={() => setEditing(true)}>Edit trip</Button>}
      </div>

      {error && <div role="alert" className="mb-3 text-tt-caption font-semibold text-tt-red">{error}</div>}

      {editing && (
        <form action={editAction} onSubmit={keepValues(editAction)} className={`${CARD} mb-3.5`}>
          <h3 className="mb-3 text-tt-h3 font-semibold">Edit trip</h3>
          <input type="hidden" name="id" value={t.id} />
          <TripFields v={t} />
          <div className="mt-3 w-[220px]">
            <label className={FIELD_LABEL} htmlFor="tf-status">Status</label>
            <select id="tf-status" name="status" defaultValue={t.status} className={FIELD_INPUT}>
              {(Object.keys(STATUS_CHIP) as TripStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_CHIP[s].label}</option>
              ))}
            </select>
          </div>
          {edit.error && <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">{edit.error}</div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setEditing(false)} disabled={editPending}>Cancel</Button>
            <Button type="submit" disabled={editPending}>{editPending ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-[1.4fr_1fr] items-start gap-3.5 max-[900px]:grid-cols-1">
        <div className="flex flex-col gap-3.5">
          <Itinerary
            tripId={t.id}
            startDate={t.start_date}
            days={days}
            items={items}
            vendors={vendors}
            writable={writable}
          />
          <Travellers
            tripId={t.id}
            kind={t.kind}
            capacity={t.capacity}
            international={t.international}
            tripEnd={t.end_date ?? t.start_date}
            travellers={travellers}
            bookings={bookings.filter((b) => b.status !== "cancelled")}
            canSeeDocs={canSeeDocs}
            writable={writable}
          />
        </div>

        <div className="flex flex-col gap-3.5">
          <Checklist
            tripId={t.id}
            trip={{ name: t.name, start_date: t.start_date }}
            customers={customers}
            hasStartDate={!!t.start_date}
            tasks={tasks}
            staff={staff}
            writable={writable && t.status !== "completed"}
          />
          <div className={CARD}>
            <h3 className="mb-3 text-tt-h3 font-semibold">Bookings on this trip</h3>
            {bookings.length === 0 ? (
              <p className="mb-3 text-tt-md text-tt-muted">No bookings linked yet.</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="mb-3 w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH}>Booking</th>
                    <th className={`${TH} text-right`}>Total</th>
                    <th className={TH}>Paid</th>
                    {writable && <th className={TH} />}
                  </tr>
                </thead>
                <tbody>
                  {bookings.map((b) => (
                    <tr key={b.id}>
                      <td className={TD}>
                        <Link href={`/bookings/${b.id}`} className="font-semibold !text-tt-navy">{b.booking_no}</Link>
                        <div className="text-tt-caption text-tt-muted">{b.customer}</div>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>{formatMoney(b.total)}</td>
                      <td className={TD}>
                        {b.status === "cancelled" ? (
                          <StatusChip variant="red">Cancelled</StatusChip>
                        ) : (
                          <StatusChip status={PAYMENT_STATUS_LABEL[b.payment_status] as Status} />
                        )}
                      </td>
                      {writable && (
                        <td className={`${TD} text-right`}>
                          <button
                            type="button"
                            onClick={() => void unlink(b.id)}
                            className="cursor-pointer text-tt-caption font-semibold text-tt-red"
                            aria-label={`Remove ${b.booking_no} from this trip`}
                          >
                            Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {writable && (
              <form ref={linkRef} action={linkAction} onSubmit={keepValues(linkAction)} className="flex gap-2 border-t border-tt-line-soft pt-3">
                <input type="hidden" name="trip_id" value={t.id} />
                <input name="booking_no" placeholder="Booking no., e.g. TTB-25000004" aria-label="Booking number" className={FIELD_INPUT} />
                <Button type="submit" variant="ghost" disabled={linkPending}>{linkPending ? "Adding…" : "Add"}</Button>
              </form>
            )}
            {link.error && <div role="alert" className="mt-2 text-tt-caption font-semibold text-tt-red">{link.error}</div>}
          </div>

          {finance && (
            <ProfitLoss
              tripId={t.id}
              pnl={finance.pnl}
              closed={closed}
              expenses={finance.expenses}
              vendors={vendors}
              payments={finance.payments}
              canReopen={canReopen}
              writable={t.status !== "cancelled"}
            />
          )}
          <ShareItinerary tripId={t.id} tripName={t.name} live={liveLink} writable={writable} />

          {t.notes && (
            <div className={CARD}>
              <h3 className="mb-2 text-tt-h3 font-semibold">Notes</h3>
              <p className="text-tt-md whitespace-pre-wrap">{t.notes}</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
