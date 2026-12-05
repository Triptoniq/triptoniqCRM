import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { DEFAULT_GST_PERCENT } from "@/lib/bookings/direct";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { BookingsTable, type BookingRow } from "./BookingsTable";
import { NewBookingButton } from "./NewBookingModal";
import {
  formatLakh,
  type BookingType,
  type PaymentStatus,
} from "./format";

export const metadata: Metadata = { title: "Bookings — Travis" };
export const dynamic = "force-dynamic";

type DbRow = {
  id: string;
  booking_no: string;
  type: BookingType;
  status: "active" | "cancelled" | "completed";
  payment_status: PaymentStatus;
  total_amount: number;
  created_at: string;
  member: { name: string } | null;
  enquiry: { enquiry_no: string } | null;
  owner: { name: string } | null;
};

const PAGE_SIZE = 50;

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const supabase = await createClient();
  const session = await getSessionProfile();
  const canCreate = ["super_admin", "admin", "sales"].includes(
    session?.profile.role_key ?? "",
  );

  const [
    { data, error, count },
    { data: payRows },
    { data: statRows },
    { data: gstRate },
  ] = await Promise.all([
      supabase
        .from("bookings")
        .select(
          "id, booking_no, type, status, payment_status, total_amount, created_at, member:members!bookings_member_id_fkey(name), enquiry:enquiries!bookings_enquiry_id_fkey(enquiry_no), owner:profiles!bookings_owner_profile_id_fkey(name)",
          { count: "exact" },
        )
        .order("created_at", { ascending: false })
        .order("id")
        .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
      // paid rollup source — RLS (011) scopes payments to visible bookings,
      // so this and the bookings stat query below see the same slice of the
      // book and the header numbers stay mutually consistent per caller.
      supabase.from("payments").select("booking_id, amount"),
      // lightweight all-rows pass so header stats stay whole-book accurate
      // ponytail: fetching every row to sum in JS caps out around a few
      // thousand bookings — upgrade path is a `booking_stats` SQL view (or
      // RPC) doing sum()/count() in the DB under the same RLS.
      supabase.from("bookings").select("total_amount, payment_status, status"),
      // same rate create_direct_booking() will apply (tax_rules, else 5%)
      canCreate
        ? supabase.rpc("current_booking_gst_rate")
        : Promise.resolve({ data: null }),
    ]);
  // Number(null) is 0, so check for null before trusting the value
  const gstPercent =
    gstRate != null && Number.isFinite(Number(gstRate))
      ? Number(gstRate)
      : DEFAULT_GST_PERCENT;

  const paid = new Map<string, number>();
  for (const p of payRows ?? [])
    paid.set(p.booking_id, (paid.get(p.booking_id) ?? 0) + Number(p.amount));

  const rows: BookingRow[] = ((data ?? []) as unknown as DbRow[]).map((b) => ({
    id: b.id,
    booking_no: b.booking_no,
    type: b.type,
    status: b.status,
    payment_status: b.payment_status,
    total_amount: Number(b.total_amount),
    paid_amount: paid.get(b.id) ?? 0,
    created_at: b.created_at,
    member_name: b.member?.name ?? null,
    enquiry_no: b.enquiry?.enquiry_no ?? null,
    owner_name: b.owner?.name ?? null,
  }));

  // Header stats over ALL bookings, not just this page
  const stats = (statRows ?? []) as {
    total_amount: number;
    payment_status: PaymentStatus;
    status: string;
  }[];
  const totalBooked = stats.reduce((s, r) => s + Number(r.total_amount), 0);
  const totalPaid = [...paid.values()].reduce((s, n) => s + n, 0);
  const awaiting = stats.filter(
    (r) => r.status === "active" && r.payment_status !== "paid",
  ).length;
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Bookings</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {total} booking{total === 1 ? "" : "s"} ·{" "}
            {formatLakh(totalBooked)} booked · {formatLakh(totalPaid)} received
            · {awaiting} awaiting payment
          </p>
        </div>
        {/* Tours come from proposal accept; flights/services are created here */}
        {canCreate && <NewBookingButton gstPercent={gstPercent} />}
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load bookings">{error.message}</EmptyState>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title="No bookings yet">
            Tour bookings are created automatically when a customer accepts a
            proposal. Flight tickets and services sold without a proposal are
            added with New booking.
          </EmptyState>
        </Card>
      ) : (
        <BookingsTable rows={rows} page={page} pageCount={pageCount} total={total} />
      )}

      <div className="mt-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
        Payments are recorded manually in v1 — no gateway. The Unpaid →
        Partially paid → Paid rollup updates itself as payments land, and a
        payment can never exceed the booking total.
      </div>
    </>
  );
}
