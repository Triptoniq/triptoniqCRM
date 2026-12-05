import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { UUID_RE } from "@/lib/bookings/direct";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  BookingDetail,
  type BookingData,
  type MilestoneRow,
  type PaymentRow,
} from "./BookingDetail";
import type { BookingType, PaymentMethod, PaymentStatus } from "../format";

export const metadata: Metadata = { title: "Booking — Travis" };
export const dynamic = "force-dynamic";

type DbBooking = {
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
  member: {
    id: string;
    name: string;
    phone: string | null;
    state_code: string | null;
    gstin: string | null;
    billing_address: string | null;
  } | null;
  proposal: {
    id: string;
    proposal_no: string;
    status: string;
    scenario: { trip_type: string | null } | null;
  } | null;
  enquiry: { enquiry_no: string; source: string | null } | null;
  owner: { name: string; role_key: string } | null;
};

type DbPayment = {
  id: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  paid_at: string;
  recorder: { name: string; role_key: string } | null;
};

function NotFound() {
  return (
    <Card>
      <EmptyState title="Booking not found">
        It may belong to another salesperson, or the link is stale — head
        back to Bookings and open it from the list.
      </EmptyState>
    </Card>
  );
}

export default async function BookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // A malformed id can't match anything — skip the query (and the Postgres
  // "invalid input syntax for type uuid" error it would raise).
  if (!UUID_RE.test(id)) return <NotFound />;
  const supabase = await createClient();
  const session = await getSessionProfile();
  // payments insert per 008 RLS: super_admin / admin / sales (ops is read-only)
  const canRecord = ["super_admin", "admin", "sales"].includes(
    session?.profile.role_key ?? "",
  );
  // milestone update/delete per 019 RLS: admins only
  const isAdmin = ["super_admin", "admin"].includes(session?.profile.role_key ?? "");
  // flight details + reminders (044): ops too; RLS narrows sales to own bookings
  const canWork = ["super_admin", "admin", "ops", "sales"].includes(session?.profile.role_key ?? "");

  const [
    { data: booking, error: bookingError },
    { data: payments, error: paymentsError },
    { data: milestones, error: milestonesError },
    { data: invoice },
    { data: cancelledInvoices },
    { data: segments },
    { data: passengers },
    { data: reminders },
  ] = await Promise.all([
    supabase
      .from("bookings")
      .select(
        "id, booking_no, type, description, status, cancellation_note, trip:trips!bookings_trip_id_fkey(id, name), payment_status, total_amount, fare_amount, markup_amount, service_fee, travel_start, travel_end, created_at, member:members!bookings_member_id_fkey(id, name, phone, state_code, gstin, billing_address), proposal:proposals!bookings_proposal_id_fkey(id, proposal_no, status, scenario:calc_scenarios!proposals_calc_scenario_id_fkey(trip_type:inputs->>tripType)), enquiry:enquiries!bookings_enquiry_id_fkey(enquiry_no, source), owner:profiles!bookings_owner_profile_id_fkey(name, role_key)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("payments")
      .select(
        "id, amount, method, reference, notes, paid_at, recorder:profiles!payments_recorded_by_fkey(name, role_key)",
      )
      .eq("booking_id", id)
      .order("paid_at", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("payment_milestones")
      .select("id, label, amount, due_date")
      .eq("booking_id", id)
      .order("position")
      .order("created_at"),
    // create_invoice_draft() allows one non-cancelled invoice per booking
    supabase
      .from("invoices")
      .select(
        "id, invoice_no, status, grand_total, supplier_state_code, place_of_supply_state_code, tcs_rate_percent, tcs_base, invoice_items(position, description, taxable_value, gst_rate_percent, is_passthrough, cgst_amount, sgst_amount, igst_amount), credit_notes(id, credit_note_no, status, total_amount, line_snapshot)",
      )
      .eq("booking_id", id)
      .neq("status", "cancelled")
      .maybeSingle(),
    // earlier invoices, cancelled by their credit notes (024)
    supabase
      .from("invoices")
      .select("id, invoice_no, credit_notes(id, credit_note_no, status)")
      .eq("booking_id", id)
      .eq("status", "cancelled")
      // drafts cancelled with their booking (026) have no number and no PDF
      .not("invoice_no", "is", null)
      .order("issue_date"),
    supabase
      .from("booking_flight_segments")
      .select("id, airline, flight_no, from_airport, to_airport, depart_date, depart_time, arrive_time, pnr, baggage")
      .eq("booking_id", id)
      .order("position"),
    supabase.from("booking_passengers").select("id, full_name, ticket_no, seat").eq("booking_id", id).order("created_at"),
    supabase
      .from("payment_reminders")
      .select("milestone_id, created_at")
      .eq("booking_id", id)
      .order("created_at", { ascending: false }),
  ]);

  // Query failure ≠ hidden/missing row — show an error card, not "not found".
  const queryError = bookingError ?? paymentsError ?? milestonesError;
  if (queryError)
    return (
      <Card>
        <EmptyState title="Could not load this booking">
          {queryError.message}
        </EmptyState>
      </Card>
    );

  const b = booking as unknown as DbBooking | null;
  if (!b) return <NotFound />;

  const payRows: PaymentRow[] = ((payments ?? []) as unknown as DbPayment[]).map(
    (p) => ({
      id: p.id,
      amount: Number(p.amount),
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      paid_at: p.paid_at,
      recorded_by: p.recorder
        ? `${p.recorder.name} (${p.recorder.role_key.replace("_", " ")})`
        : "—",
    }),
  );

  const data: BookingData = {
    id: b.id,
    booking_no: b.booking_no,
    type: b.type,
    description: b.description,
    status: b.status,
    cancellation_note: b.cancellation_note,
    trip: b.trip,
    payment_status: b.payment_status,
    total_amount: Number(b.total_amount),
    fare_amount: b.fare_amount === null ? null : Number(b.fare_amount),
    markup_amount: b.markup_amount === null ? null : Number(b.markup_amount),
    service_fee: b.service_fee === null ? null : Number(b.service_fee),
    travel_start: b.travel_start,
    travel_end: b.travel_end,
    created_at: b.created_at,
    member_id: b.member?.id ?? null,
    member_name: b.member?.name ?? null,
    member_phone: b.member?.phone ?? null,
    member_state_code: b.member?.state_code ?? null,
    member_gstin: b.member?.gstin ?? null,
    member_billing_address: b.member?.billing_address ?? null,
    proposal_id: b.proposal?.id ?? null,
    proposal_no: b.proposal?.proposal_no ?? null,
    proposal_status: b.proposal?.status ?? null,
    enquiry_no: b.enquiry?.enquiry_no ?? null,
    owner_label: b.owner
      ? `${b.owner.name} (${b.owner.role_key.replace("_", " ")})`
      : "—",
  };

  // live invoice after partial credit notes (053): what's left per line, incl. GST
  function creditState(inv: NonNullable<typeof invoice>) {
    const issued = inv.credit_notes.filter((c) => c.status === "issued");
    const gross = (l: { taxable_value: unknown; cgst_amount: unknown; sgst_amount: unknown; igst_amount: unknown }) =>
      Number(l.taxable_value) + Number(l.cgst_amount) + Number(l.sgst_amount) + Number(l.igst_amount);
    const credited = (position: number) =>
      issued
        .flatMap((c) => c.line_snapshot as { position: number; taxable_value: number; cgst_amount: number; sgst_amount: number; igst_amount: number }[])
        .filter((l) => l.position === position)
        .reduce((sum, l) => sum + gross(l), 0);
    return {
      creditNotes: issued.map((c) => ({ id: c.id, no: c.credit_note_no ?? "—" })),
      credited_total: issued.reduce((sum, c) => sum + Number(c.total_amount), 0),
      has_tcs: inv.tcs_rate_percent != null,
      creditLines: [...inv.invoice_items]
        .sort((x, y) => x.position - y.position)
        .filter((l) => !l.is_passthrough)
        .map((l) => ({
          position: l.position,
          description: l.description,
          gross: gross(l),
          credited: Math.round(credited(l.position) * 100) / 100,
        })),
    };
  }

  const milestoneRows: MilestoneRow[] = (milestones ?? []).map((m) => ({
    id: m.id,
    label: m.label,
    amount: Number(m.amount),
    due_date: m.due_date,
    // newest first, so the first match is the latest reminder
    last_reminded: (reminders ?? []).find((r) => r.milestone_id === m.id)?.created_at ?? null,
  }));

  return (
    <BookingDetail
      booking={data}
      payments={payRows}
      milestones={milestoneRows}
      canRecord={canRecord}
      canWork={canWork}
      isAdmin={isAdmin}
      segments={segments ?? []}
      passengers={passengers ?? []}
      invoice={
        invoice && {
          id: invoice.id,
          invoice_no: invoice.invoice_no,
          grand_total: Number(invoice.grand_total),
          ...creditState(invoice),
          draft:
            invoice.status === "draft"
              ? {
                  id: invoice.id,
                  // same rule as issue_invoice(): place of supply (else the
                  // customer's state) equal to ours → CGST+SGST
                  intraState:
                    (invoice.place_of_supply_state_code ?? b.member?.state_code) ===
                    invoice.supplier_state_code,
                  tcs:
                    invoice.tcs_rate_percent != null
                      ? {
                          rate_percent: Number(invoice.tcs_rate_percent),
                          base: invoice.tcs_base as "taxable" | "incl_gst",
                        }
                      : null,
                  lines: [...invoice.invoice_items]
                    .sort((x, y) => x.position - y.position)
                    .map((l) => ({
                      description: l.description,
                      taxable_value: Number(l.taxable_value),
                      gst_rate_percent:
                        l.gst_rate_percent === null ? null : Number(l.gst_rate_percent),
                      is_passthrough: l.is_passthrough,
                    })),
                }
              : null,
        }
      }
      cancelledInvoices={(cancelledInvoices ?? []).map((i) => ({
        id: i.id,
        invoice_no: i.invoice_no ?? "—",
        creditNotes: i.credit_notes
          .filter((c) => c.status === "issued")
          .map((c) => ({ id: c.id, no: c.credit_note_no ?? "—" })),
      }))}
      defaultTourShape={
        b.proposal?.scenario?.trip_type === "international"
          ? "international_tour"
          : "domestic_tour"
      }
    />
  );
}
