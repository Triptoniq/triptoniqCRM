"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusChip, type Status } from "@/components/ui/StatusChip";
import { Button } from "@/components/ui/Button";
import { RecordPaymentModal } from "./RecordPaymentModal";
import { GenerateInvoice } from "./GenerateInvoice";
import { IssueInvoiceModal, type DraftInvoice } from "./IssueInvoiceModal";
import { RaiseCreditNoteModal, type CreditState } from "./RaiseCreditNoteModal";
import { CancelBookingModal } from "./CancelBookingModal";
import { FlightDetails, type Passenger, type Segment } from "./FlightDetails";
import { createTripFromBooking } from "../../trips/actions";
import { BillingCard } from "../../customers/[id]/DetailTabs";
import { addMilestone, deleteMilestone, logReminder } from "../actions";
import {
  formatDate,
  formatMoney,
  METHOD_LABEL,
  allocateToMilestones,
  milestoneStatus,
  PAYMENT_STATUS_LABEL,
  reminderLink,
  todayIST,
  TYPE_CHIP,
  type BookingType,
  type PaymentMethod,
  type PaymentStatus,
} from "../format";

export type BookingData = {
  id: string;
  booking_no: string;
  type: BookingType;
  description: string;
  status: "active" | "cancelled" | "completed";
  cancellation_note: string | null;
  trip: { id: string; name: string } | null;
  payment_status: PaymentStatus;
  total_amount: number;
  fare_amount: number | null;
  markup_amount: number | null;
  service_fee: number | null;
  travel_start: string | null;
  travel_end: string | null;
  created_at: string;
  member_id: string | null;
  member_name: string | null;
  member_phone: string | null;
  member_state_code: string | null;
  member_gstin: string | null;
  member_billing_address: string | null;
  proposal_id: string | null;
  proposal_no: string | null;
  proposal_status: string | null;
  enquiry_no: string | null;
  owner_label: string;
};

export type MilestoneRow = {
  id: string;
  label: string;
  amount: number;
  due_date: string | null;
  last_reminded: string | null;
};

export type PaymentRow = {
  id: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  paid_at: string;
  recorded_by: string;
};

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";
const LBL =
  "text-tt-xs font-semibold tracking-[0.05em] text-tt-muted";
const INPUT =
  "rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none";

function MilestonesCard({
  b,
  milestones,
  paid,
  canAdd,
  canDelete,
  canRemind,
}: {
  b: BookingData;
  milestones: MilestoneRow[];
  paid: number;
  canAdd: boolean;
  canDelete: boolean;
  canRemind: boolean;
}) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const today = todayIST();
  const scheduled = milestones.reduce((s, m) => s + m.amount, 0);
  const unscheduled = Math.round((b.total_amount - scheduled) * 100) / 100;
  // Received money fills milestones in order (advance first). payments.milestone_id
  // (019) is kept for manual linking later but not used for display yet.
  const received = allocateToMilestones(milestones.map((m) => m.amount), paid);

  const add = async () => {
    setError("");
    setBusy(true);
    const res = await addMilestone({
      bookingId: b.id,
      label,
      amount: Number(amountStr.replace(/[,₹\s]/g, "")),
      dueDate: due,
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setLabel("");
    setAmountStr("");
    setDue("");
    router.refresh();
  };

  // open WhatsApp first (a popup must come straight from the click), then log it
  const remind = (m: MilestoneRow, due: number) => {
    window.open(
      reminderLink({
        name: b.member_name,
        phone: b.member_phone,
        bookingNo: b.booking_no,
        label: m.label,
        amount: due,
        dueDate: m.due_date,
        today,
      }),
      "_blank",
      "noopener",
    );
    void logReminder({ bookingId: b.id, milestoneId: m.id, amount: due }).then((r) => {
      if (!r.ok) setError(r.error);
      else router.refresh();
    });
  };

  const remove = async (id: string) => {
    setError("");
    const res = await deleteMilestone({ bookingId: b.id, milestoneId: id });
    if (!res.ok) return setError(res.error);
    router.refresh();
  };

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <h3 className="mb-3 text-tt-h3 font-semibold">Milestones</h3>
      <div className="overflow-x-auto">
      <table className="w-full border-collapse text-tt-md">
        <thead>
          <tr>
            <th className={TH}>MILESTONE</th>
            <th className={TH}>DUE</th>
            <th className={`${TH} text-right`}>AMOUNT</th>
            <th className={`${TH} text-right`}>RECEIVED</th>
            <th className={TH}>STATUS</th>
            {(canDelete || canRemind) && <th className={TH} />}
          </tr>
        </thead>
        <tbody>
          {milestones.length === 0 ? (
            <tr>
              <td colSpan={canDelete || canRemind ? 6 : 5} className="px-2.5 py-4 text-center text-tt-muted">
                No milestones yet — add an advance and a balance.
              </td>
            </tr>
          ) : (
            milestones.map((m, i) => {
              const got = received[i];
              const status = milestoneStatus(m.amount, got, m.due_date, today);
              const due = Math.round((m.amount - got) * 100) / 100;
              return (
                <tr key={m.id}>
                  <td className={`${TD} font-semibold`}>{m.label}</td>
                  <td className={TD}>{m.due_date ? formatDate(m.due_date) : "—"}</td>
                  <td className={`${TD} text-right tabular-nums`}>{formatMoney(m.amount)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{formatMoney(got)}</td>
                  <td className={TD}>
                    <StatusChip status={status} />
                    {m.last_reminded && (
                      <div className="mt-0.5 text-tt-xs text-tt-muted">Reminded {formatDate(m.last_reminded)}</div>
                    )}
                  </td>
                  {(canDelete || canRemind) && (
                    <td className={`${TD} text-right whitespace-nowrap`}>
                      {canRemind && status !== "Paid" && m.due_date && (
                        <Button variant="ghost" size="sm" onClick={() => remind(m, due)}>
                          Remind
                        </Button>
                      )}{" "}
                      {canDelete && (
                        <Button variant="ghost" size="sm" onClick={() => void remove(m.id)}>
                          Delete
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      </div>
      {milestones.length > 0 && unscheduled > 0 && (
        <p className="mt-2.5 text-tt-sm text-tt-muted">
          {`${formatMoney(unscheduled)} of the booking total isn't in a milestone yet.`}
        </p>
      )}

      {canAdd && unscheduled > 0 && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <input
            aria-label="Milestone name"
            className={`${INPUT} min-w-0 flex-1`}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={milestones.length === 0 ? "Advance" : "Balance"}
          />
          <input
            aria-label="Milestone amount"
            className={`${INPUT} w-[120px] tabular-nums`}
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
            inputMode="decimal"
            placeholder={String(unscheduled)}
          />
          <input
            aria-label="Due date"
            type="date"
            className={INPUT}
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <Button variant="ghost" size="sm" onClick={() => void add()} disabled={busy}>
            {busy ? "Adding…" : "Add milestone"}
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-2 text-tt-caption font-semibold text-tt-red">{error}</div>
      )}
    </div>
  );
}

/** Dashed "coming in Sprint 2" box (mockup .no-trip skeleton, honest copy). */
function ComingBox({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2.5 rounded-[10px] border-[1.5px] border-dashed border-tt-line bg-[#FCFAF4] p-3.5">
      <div>
        <b className="block text-tt-md">{title}</b>
        <small className="text-tt-sm text-tt-muted">{children}</small>
      </div>
    </div>
  );
}

/** Trip link (042): open the linked trip, or make one from this booking. */
function TripPanel({
  bookingId,
  trip,
  canCreate,
}: {
  bookingId: string;
  trip: { id: string; name: string } | null;
  canCreate: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (trip)
    return (
      <div className="flex items-center justify-between gap-2.5 rounded-[10px] border border-tt-line bg-[#FCFAF4] p-3.5">
        <div>
          <small className={LBL}>TRIP</small>
          <b className="block text-tt-md">{trip.name}</b>
        </div>
        <Link href={`/trips/${trip.id}`} className="text-tt-md font-semibold !text-tt-navy">
          Open trip →
        </Link>
      </div>
    );
  const create = async () => {
    setBusy(true);
    setError("");
    const r = await createTripFromBooking(bookingId);
    setBusy(false);
    if (r.ok && r.id) router.push(`/trips/${r.id}`);
    else setError(r.error ?? "");
  };
  return (
    <ComingBox title="No trip linked yet">
      Itinerary and travellers live on a trip. A booking doesn&apos;t need one to take payments.
      {canCreate && (
        <span className="mt-2 block">
          <Button variant="ghost" size="sm" onClick={() => void create()} disabled={busy}>
            {busy ? "Creating…" : "Create trip from this booking"}
          </Button>
        </span>
      )}
      {error && <span role="alert" className="mt-1 block font-semibold text-tt-red">{error}</span>}
    </ComingBox>
  );
}

function DatesLabel({ b }: { b: BookingData }) {
  if (!b.travel_start && !b.travel_end) return <b className="block text-[13.5px]">—</b>;
  return (
    <b className="block text-[13.5px]">
      {formatDate(b.travel_start)}
      {b.travel_end ? ` – ${formatDate(b.travel_end)}` : ""}
    </b>
  );
}

export function BookingDetail({
  booking: b,
  payments,
  milestones,
  canRecord,
  canWork,
  isAdmin,
  segments,
  passengers,
  invoice,
  cancelledInvoices,
  defaultTourShape,
}: {
  booking: BookingData;
  payments: PaymentRow[];
  milestones: MilestoneRow[];
  canRecord: boolean;
  canWork: boolean;
  isAdmin: boolean;
  segments: Segment[];
  passengers: Passenger[];
  /** the booking's live (non-cancelled) invoice, if any; draft set while unissued */
  invoice: ({ id: string; invoice_no: string | null; grand_total: number; draft: DraftInvoice | null } & CreditState) | null;
  /** invoices cancelled by a full credit note, oldest first */
  cancelledInvoices: { id: string; invoice_no: string; creditNotes: { id: string; no: string }[] }[];
  defaultTourShape: "domestic_tour" | "international_tour";
}) {
  const router = useRouter();
  const [payOpen, setPayOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [creditOpen, setCreditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [toast, setToast] = useState("");

  const paid = payments.reduce((s, p) => s + p.amount, 0);
  // Round to 2dp: float drift (e.g. 0.0000000004 left) must not keep the
  // record-payment CTA alive on a fully paid booking.
  const balance = Math.max(0, Math.round((b.total_amount - paid) * 100) / 100);
  const pct =
    b.total_amount > 0 ? Math.min(100, Math.round((paid / b.total_amount) * 100)) : 0;
  const typeChip = TYPE_CHIP[b.type];
  // issue_invoice() refuses without address + state code (020)
  const billingComplete = Boolean(b.member_billing_address && b.member_state_code);
  const recordable = canRecord && b.status === "active" && balance > 0;

  const onRecorded = (amount: number) => {
    setPayOpen(false);
    setToast(`✓ Payment recorded — ${formatMoney(amount)}`);
    setTimeout(() => setToast(""), 3500);
    router.refresh();
  };

  // ---- per-type left-column detail card ----
  const detailCard =
    b.type === "tour" ? (
      <div className="rounded-tt border border-tt-line bg-tt-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-tt-h3 font-semibold">Trip summary</h3>
        </div>
        <div className="mb-3.5 flex flex-wrap gap-6">
          <div>
            <small className={LBL}>PACKAGE</small>
            <b className="block text-[13.5px]">{b.description}</b>
          </div>
          <div>
            <small className={LBL}>DATES</small>
            <DatesLabel b={b} />
          </div>
        </div>
        <TripPanel bookingId={b.id} trip={b.trip} canCreate={canRecord && b.status === "active"} />
      </div>
    ) : b.type === "flight" ? (
      <>
        <div className="rounded-tt border border-tt-line bg-tt-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-tt-h3 font-semibold">Flight details</h3>
            <StatusChip variant="slate">No trip</StatusChip>
          </div>
          <div className="mb-3.5 flex flex-wrap gap-6">
            <div>
              <small className={LBL}>FLIGHT</small>
              <b className="block text-[13.5px]">{b.description}</b>
            </div>
            <div>
              <small className={LBL}>TRAVEL DATES</small>
              <DatesLabel b={b} />
            </div>
          </div>
        </div>
        <FlightDetails
          bookingId={b.id}
          segments={segments}
          passengers={passengers}
          writable={canWork && b.status === "active"}
        />
      </>
    ) : (
      <div className="rounded-tt border border-tt-line bg-tt-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-tt-h3 font-semibold">Service details</h3>
          <StatusChip variant="slate">No trip</StatusChip>
        </div>
        <p className="mt-[-6px] mb-3 text-tt-sm text-tt-muted">
          Service bookings never carry a trip record.
        </p>
        <div className="flex flex-wrap gap-6">
          <div>
            <small className={LBL}>SERVICE</small>
            <b className="block text-[13.5px]">{b.description}</b>
          </div>
          <div>
            <small className={LBL}>TARGET DATES</small>
            <DatesLabel b={b} />
          </div>
        </div>
      </div>
    );

  // ---- breakdown card (flight/service right column) ----
  const breakdownRows = [
    {
      label: b.type === "flight" ? "Air fare (pass-through)" : "Pass-through cost",
      value: b.fare_amount,
    },
    { label: "Markup", value: b.markup_amount },
    { label: "Service fee", value: b.service_fee },
  ].filter((r) => r.value !== null && r.value !== 0);

  const breakdownCard =
    b.type === "tour" ? null : (
      <div className="rounded-tt border border-tt-line bg-tt-card p-4">
        <h3 className="mb-3 text-tt-h3 font-semibold">
          {b.type === "flight" ? "Fare breakdown" : "Amount breakdown"}
        </h3>
        {breakdownRows.length === 0 ? (
          <p className="text-tt-md text-tt-muted">
            No fare split captured for this booking.
          </p>
        ) : (
          breakdownRows.map((r) => (
            <div
              key={r.label}
              className="flex items-center justify-between py-[7px] text-[13.5px]"
            >
              <span>{r.label}</span>
              <span className="font-semibold tabular-nums">
                {formatMoney(r.value)}
              </span>
            </div>
          ))
        )}
        <div className="mt-2 flex items-center justify-between border-t-2 border-tt-navy pt-2.5 text-[16px] font-bold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(b.total_amount)}</span>
        </div>
      </div>
    );

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link
          href="/bookings"
          className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline"
        >
          ← Bookings
        </Link>{" "}
        / {b.booking_no}
      </div>
      {/* page header */}
      <div className="mb-[18px] flex items-start justify-between">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <StatusChip variant={typeChip.variant}>{typeChip.label}</StatusChip>
            {b.status === "cancelled" ? (
              <>
                <StatusChip variant="red">Cancelled</StatusChip>
                {/* money received before cancelling (026): staff must refund it */}
                {b.payment_status === "refund_due" && <StatusChip status="Refund due" />}
              </>
            ) : (
              <StatusChip status={PAYMENT_STATUS_LABEL[b.payment_status] as Status} />
            )}
          </div>
          <h1 className="text-tt-h1 font-semibold">Booking {b.booking_no}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2.5 text-tt-md text-tt-muted">
            <span>
              Customer{" "}
              {b.member_id ? (
                <Link
                  href={`/customers/${b.member_id}`}
                  className="font-semibold text-tt-navy"
                >
                  {b.member_name}
                </Link>
              ) : (
                (b.member_name ?? "—")
              )}
            </span>
            <span>·</span>
            {b.proposal_id ? (
              <span>
                From proposal{" "}
                <Link
                  href={`/proposals/${b.proposal_id}`}
                  className="font-semibold text-tt-navy"
                >
                  {b.proposal_no}
                  {b.proposal_status ? ` (${b.proposal_status})` : ""}
                </Link>
              </span>
            ) : (
              <span>
                {b.enquiry_no ? `Lead ${b.enquiry_no} · ` : ""}no proposal —
                direct booking
              </span>
            )}
            <span>·</span>
            <span>
              Created {formatDate(b.created_at)} by {b.owner_label}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {invoice?.draft && canRecord && billingComplete ? (
            <Button variant="ghost" onClick={() => setIssueOpen(true)}>
              Review &amp; issue invoice
            </Button>
          ) : invoice ? (
            <Link
              href="/invoices"
              className="rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md font-semibold text-tt-navy hover:border-tt-navy"
            >
              Invoice {invoice.invoice_no ?? "draft"}
            </Link>
          ) : null}
          {invoice?.invoice_no ? (
            // route handler → signed URL; a plain <a>, not <Link>, so no prefetch
            <a
              href={`/api/invoices/${invoice.id}/pdf`}
              className="rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md font-semibold text-tt-navy hover:border-tt-navy"
            >
              Download PDF
            </a>
          ) : null}
          {invoice?.invoice_no && isAdmin ? (
            // admins only: full (024) or partial (053)
            <Button variant="ghost" onClick={() => setCreditOpen(true)}>
              Raise credit note
            </Button>
          ) : null}
          {invoice ? null : (
            // same roles as payments; create_invoice_draft() narrows sales to own bookings
            canRecord &&
            b.status !== "cancelled" &&
            b.type !== "service" &&
            // imported bookings were invoiced outside the CRM (027 refuses too)
            !b.description.includes("[legacy ") && (
              <GenerateInvoice
                bookingId={b.id}
                type={b.type}
                defaultShape={b.type === "flight" ? "air_service_fee" : defaultTourShape}
              />
            )
          )}
          {recordable && (
            <Button variant="gold" onClick={() => setPayOpen(true)}>
              Record payment
            </Button>
          )}
        </div>
      </div>

      {b.status === "cancelled" && b.cancellation_note && (
        <div className="mb-3.5 rounded-[10px] border border-[#EDD9B4] bg-tt-amber-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-tt-amber">
          Cancelled — {b.cancellation_note}
        </div>
      )}

      <div className="grid grid-cols-[1.5fr_1fr] items-start gap-3.5 max-[900px]:grid-cols-1">
        {/* left column */}
        <div className="flex flex-col gap-3.5">
          {detailCard}

          <MilestonesCard
            b={b}
            milestones={milestones}
            paid={paid}
            canAdd={canRecord && b.status === "active"}
            canDelete={isAdmin}
            canRemind={canWork && b.status === "active"}
          />

          {/* payments */}
          <div className="rounded-tt border border-tt-line bg-tt-card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-tt-h3 font-semibold">Payments</h3>
              {recordable && (
                <Button variant="ghost" size="sm" onClick={() => setPayOpen(true)}>
                  Record payment
                </Button>
              )}
            </div>

            <div className="mt-1 mb-1.5 flex items-end gap-6">
              <div>
                <small className={LBL}>
                  {b.type === "tour" ? "TOTAL PAYABLE" : "BOOKING TOTAL"}
                </small>
                <b className="block text-[17px] font-semibold tabular-nums">
                  {formatMoney(b.total_amount)}
                </b>
              </div>
              <div>
                <small className={LBL}>RECEIVED</small>
                <b className="block text-[17px] font-semibold tabular-nums text-tt-green">
                  {formatMoney(paid)}
                </b>
              </div>
              <div>
                <small className={LBL}>BALANCE</small>
                <b className="block text-[17px] font-semibold tabular-nums text-tt-amber">
                  {formatMoney(balance)}
                </b>
              </div>
            </div>
            <div className="relative h-[26px] overflow-hidden rounded-md bg-[#EDE8DB]">
              <i
                className="absolute inset-y-0 left-0 bg-tt-green"
                style={{ width: `${pct}%` }}
                aria-label={`${pct}% received`}
              />
            </div>

            <div className="overflow-x-auto">
            <table className="mt-3 w-full border-collapse text-tt-md">
              <thead>
                <tr>
                  <th className={TH}>DATE</th>
                  <th className={TH}>MODE</th>
                  <th className={TH}>REFERENCE</th>
                  <th className={`${TH} text-right`}>AMOUNT</th>
                  <th className={TH}>RECORDED BY</th>
                </tr>
              </thead>
              <tbody>
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-2.5 py-4 text-center text-tt-muted">
                      No payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id}>
                      <td className={TD}>{formatDate(p.paid_at)}</td>
                      <td className={TD}>
                        <StatusChip variant="slate">
                          {METHOD_LABEL[p.method]}
                        </StatusChip>
                      </td>
                      <td className={`${TD} text-tt-muted`}>
                        {p.reference ?? "—"}
                        {p.notes && (
                          <span className="mt-px block text-[11.5px]">{p.notes}</span>
                        )}
                      </td>
                      <td
                        className={`${TD} text-right font-semibold tabular-nums`}
                      >
                        {formatMoney(p.amount)}
                      </td>
                      <td className={TD}>{p.recorded_by}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
            <p className="mt-2.5 text-tt-sm text-tt-muted">
              Manual recording only in v1 — no payment gateway. Payments cannot
              exceed the booking total.
            </p>
          </div>
        </div>

        {/* right column */}
        <div className="flex flex-col gap-3.5">
          {breakdownCard}

          {/* billing prompt: capture before the first invoice can be issued */}
          {!billingComplete && b.member_id && b.type !== "service" && canRecord && (
            <BillingCard
              member={{
                id: b.member_id,
                billing_address: b.member_billing_address,
                state_code: b.member_state_code,
                gstin: b.member_gstin,
              }}
            />
          )}

          <div className="rounded-tt border border-tt-line bg-tt-card p-4">
            <h3 className="mb-3 text-tt-h3 font-semibold">Related invoices</h3>
            {cancelledInvoices.map((ci) => (
              <div key={ci.id} className="mb-2.5 border-b border-tt-line-soft pb-2.5 text-[13.5px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-tt-muted line-through">{ci.invoice_no}</span>
                  <a
                    href={`/api/invoices/${ci.id}/pdf`}
                    className="text-tt-caption font-semibold text-tt-navy underline"
                  >
                    PDF
                  </a>
                </div>
                {ci.creditNotes.map((c) => (
                  <div key={c.id} className="mt-1 flex items-center justify-between gap-3">
                    <span className="font-semibold text-tt-red">Credit note {c.no}</span>
                    <a
                      href={`/api/credit-notes/${c.id}/pdf`}
                      className="text-tt-caption font-semibold text-tt-navy underline"
                    >
                      PDF
                    </a>
                  </div>
                ))}
              </div>
            ))}
            {invoice ? (
              <div className="flex items-center justify-between gap-3">
                <Link href="/invoices" className="text-[13.5px] font-semibold text-tt-navy">
                  {invoice.invoice_no ?? "Draft invoice"} →
                </Link>
                {invoice.invoice_no && (
                  <a
                    href={`/api/invoices/${invoice.id}/pdf`}
                    className="text-tt-caption font-semibold text-tt-navy underline"
                  >
                    PDF
                  </a>
                )}
              </div>
            ) : null}
            {/* partial credit notes (053) against the live invoice */}
            {invoice?.creditNotes.map((c) => (
              <div key={c.id} className="mt-1 flex items-center justify-between gap-3 text-[13.5px]">
                <span className="font-semibold text-tt-red">Credit note {c.no}</span>
                <a
                  href={`/api/credit-notes/${c.id}/pdf`}
                  className="text-tt-caption font-semibold text-tt-navy underline"
                >
                  PDF
                </a>
              </div>
            ))}
            {invoice ? null : (
              <ComingBox title={cancelledInvoices.length ? "No live invoice" : "No invoices yet"}>
                {b.status === "cancelled"
                  ? "Booking cancelled — no invoice."
                  : b.description.includes("[legacy ")
                    ? "Legacy booking — invoiced before the CRM."
                    : b.type === "service"
                      ? "Service bookings can't be invoiced yet."
                      : "Use Generate invoice at the top. It gets a number when issued."}
              </ComingBox>
            )}
          </div>

          <div className="rounded-tt border border-tt-line bg-tt-card p-4">
            <h3 className="mb-3 text-tt-h3 font-semibold">Customer</h3>
            <div className="text-tt-md leading-[1.7]">
              {b.member_id ? (
                <Link
                  href={`/customers/${b.member_id}`}
                  className="font-bold text-tt-navy"
                >
                  {b.member_name}
                </Link>
              ) : (
                <b>{b.member_name ?? "—"}</b>
              )}
              <br />
              <span className="text-tt-muted">{b.member_phone ?? "No phone"}</span>
              <br />
              <span className="text-tt-muted">
                {!billingComplete
                  ? "Billing incomplete"
                  : `State code ${b.member_state_code}`}
                {b.member_gstin ? ` · GSTIN ${b.member_gstin}` : " · no GSTIN"}
              </span>
              {b.enquiry_no && (
                <>
                  <br />
                  <span className="text-tt-muted">
                    Converted from lead {b.enquiry_no}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="rounded-tt border border-tt-line bg-tt-card p-4">
            <h3 className="mb-3 text-tt-h3 font-semibold">Danger zone</h3>
            {b.status !== "active" ? (
              <p className="text-[12.5px] text-tt-muted">
                This booking is {b.status}.
              </p>
            ) : invoice?.invoice_no && !isAdmin ? (
              // cancel_booking() (053): only an admin's cancel may credit an issued invoice
              <p className="text-[12.5px] text-tt-muted">
                {`Invoice ${invoice.invoice_no} is issued, so only an admin can cancel this booking.`}
              </p>
            ) : canRecord ? (
              <>
                <p className="mb-3 text-[12.5px] text-tt-muted">
                  Cancelling needs a reason and can&apos;t be undone.
                  {invoice?.invoice_no ? ` A credit note reverses invoice ${invoice.invoice_no}.` : ""}
                  {paid > 0 ? " Money received is marked Refund due." : ""}
                </p>
                <Button variant="ghost-danger" onClick={() => setCancelOpen(true)}>
                  Cancel booking
                </Button>
              </>
            ) : (
              <p className="text-[12.5px] text-tt-muted">
                Only admins and the booking&apos;s owner can cancel it.
              </p>
            )}
          </div>
        </div>
      </div>

      {payOpen && (
        <RecordPaymentModal
          bookingId={b.id}
          bookingNo={b.booking_no}
          balance={balance}
          onClose={() => setPayOpen(false)}
          onRecorded={onRecorded}
        />
      )}

      {issueOpen && invoice?.draft && (
        <IssueInvoiceModal
          draft={invoice.draft}
          bookingId={b.id}
          onClose={() => setIssueOpen(false)}
          onIssued={(no) => {
            setIssueOpen(false);
            setToast(`✓ Invoice ${no} issued`);
            setTimeout(() => setToast(""), 3500);
            router.refresh();
          }}
        />
      )}

      {creditOpen && invoice?.invoice_no && (
        <RaiseCreditNoteModal
          invoice={{ ...invoice, invoice_no: invoice.invoice_no }}
          bookingId={b.id}
          partialAllowed={b.status === "active"}
          onClose={() => setCreditOpen(false)}
          onIssued={(no) => {
            setCreditOpen(false);
            setToast(`✓ Credit note ${no} issued`);
            setTimeout(() => setToast(""), 3500);
            router.refresh();
          }}
        />
      )}

      {cancelOpen && (
        <CancelBookingModal
          bookingId={b.id}
          bookingNo={b.booking_no}
          invoiceNo={invoice?.invoice_no ?? null}
          hasPayments={paid > 0}
          onClose={() => setCancelOpen(false)}
          onCancelled={() => {
            setCancelOpen(false);
            setToast(`✓ Booking ${b.booking_no} cancelled`);
            setTimeout(() => setToast(""), 3500);
            router.refresh();
          }}
        />
      )}

      {toast && (
        <div className="fixed right-5 bottom-5 z-200 flex min-w-[240px] items-center gap-2 rounded-[10px] bg-tt-green px-4 py-[11px] text-tt-md font-medium text-white shadow-tt-pop">
          {toast}
        </div>
      )}
    </>
  );
}
