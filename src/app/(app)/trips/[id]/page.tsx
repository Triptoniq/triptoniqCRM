import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { UUID_RE } from "@/lib/bookings/direct";
import { logRead } from "@/lib/audit";
import { formatDate } from "../../bookings/format";
import type { PaymentStatus } from "../../bookings/format";
import type { TripStatus } from "../format";
import type { Task } from "./Checklist";
import type { Expense, Pnl } from "./ProfitLoss";

type Finance = { pnl: Pnl | null; expenses: Expense[]; payments: { id: string; label: string }[] };
import { TripDetail } from "./TripDetail";

export const metadata: Metadata = { title: "Trip — Travis" };

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const session = await getSessionProfile();
  const role = session?.profile.role_key ?? "";
  const canWrite = ["super_admin", "admin", "ops", "sales"].includes(role);
  // passport details: admin + ops only (RLS 042 returns nothing to sales anyway)
  const canSeeDocs = ["super_admin", "admin", "ops"].includes(role);

  const supabase = await createClient();
  const [{ data: trip }, { data: bookings }, { data: items }, { data: vendors }, { data: travellers }, { data: link }, { data: tasks }, { data: staff }] =
    await Promise.all([
    supabase
      .from("trips")
      .select("id, name, destination, kind, international, start_date, end_date, capacity, status, notes, closed_at, closed_by")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("bookings")
      .select("id, booking_no, status, payment_status, total_amount, member:members!bookings_member_id_fkey(name, phone)")
      .eq("trip_id", id)
      .order("booking_no"),
    supabase
      .from("itinerary_items")
      .select("id, day_no, position, kind, time_text, title, details, vendor:vendors(name)")
      .eq("trip_id", id)
      .order("day_no")
      .order("position")
      .order("created_at"),
    supabase.from("vendors").select("id, name").is("deleted_at", null).order("name").limit(500),
    supabase
      .from("trip_travellers")
      .select(
        canSeeDocs
          ? "id, full_name, phone, booking:bookings(booking_no), docs:trip_traveller_documents(date_of_birth, passport_no, passport_expiry)"
          : "id, full_name, phone, booking:bookings(booking_no)",
      )
      .eq("trip_id", id)
      .order("created_at"),
    supabase
      .from("itinerary_tokens")
      .select("view_count, expires_at")
      .eq("trip_id", id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle(),
    supabase
      .from("pre_trip_tasks")
      .select("id, title, due_date, status, assignee_id, template_id, done_by, whatsapp_text")
      .eq("trip_id", id)
      .order("due_date", { nullsFirst: false })
      .order("created_at"),
    supabase
      .from("profiles")
      .select("id, name")
      .eq("active", true)
      .in("role_key", ["super_admin", "admin", "ops", "sales"])
      .order("name"),
  ]);
  if (!trip) notFound();

  // Passport details were on screen (admin/ops, international) → DPDP audit.
  if (canSeeDocs && trip.international && (travellers ?? []).length)
    logRead(supabase, session?.profile.id, "trips", id, "read:passports");

  // P&L (049): admin + ops only — the same roles that see passports.
  let finance: Finance | null = null;
  if (canSeeDocs) {
    const bookingIds = (bookings ?? []).map((b) => b.id);
    const [pnlRes, snapRes, expRes, payRes] = await Promise.all([
      supabase.rpc("trip_pnl", { p_trip_ids: [id] }),
      trip.closed_at ? supabase.from("trip_pnl_snapshots").select("pnl").eq("trip_id", id).maybeSingle() : Promise.resolve({ data: null }),
      supabase
        .from("trip_expenses")
        .select("id, category, amount, spent_on, note, vendor_payment_id, vendor:vendors(name)")
        .eq("trip_id", id)
        .order("spent_on")
        .order("created_at"),
      bookingIds.length
        ? supabase
            .from("vendor_payments")
            .select("id, amount, paid_at, vendor:vendors(name), linked:trip_expenses(id)")
            .in("booking_id", bookingIds)
            .order("paid_at")
        : Promise.resolve({ data: [] }),
    ]);
    const live = (pnlRes.data as { pnl: Pnl }[] | null)?.[0]?.pnl ?? null;
    finance = {
      pnl: (snapRes.data as { pnl: Pnl } | null)?.pnl ?? live,
      expenses: (expRes.data ?? []).map((e) => ({
        id: e.id,
        category: e.category,
        amount: Number(e.amount),
        spent_on: e.spent_on,
        note: e.note,
        vendor_name: (e.vendor as unknown as { name: string } | null)?.name ?? null,
        from_payment: e.vendor_payment_id !== null,
      })),
      payments: ((payRes.data ?? []) as unknown as {
        id: string;
        amount: number;
        paid_at: string;
        vendor: { name: string } | null;
        linked: { id: string }[] | { id: string } | null;
      }[])
        .filter((p) => !(Array.isArray(p.linked) ? p.linked.length : p.linked))
        .map((p) => ({
          id: p.id,
          label: `${p.vendor?.name ?? "Vendor"} · ₹${Number(p.amount).toLocaleString("en-IN")} · ${formatDate(p.paid_at)}`,
        })),
    };
  }

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link href="/trips" className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline">
          ← Trips
        </Link>
      </div>
      <TripDetail
        trip={{ ...trip, status: trip.status as TripStatus, kind: trip.kind as "fixed" | "custom" }}
        bookings={(bookings ?? []).map((b) => ({
          id: b.id,
          booking_no: b.booking_no,
          status: b.status,
          payment_status: b.payment_status as PaymentStatus,
          total: Number(b.total_amount),
          customer: (b.member as unknown as { name: string } | null)?.name ?? "—",
        }))}
        items={(items ?? []).map((it) => ({
          id: it.id,
          day_no: it.day_no,
          position: it.position,
          kind: it.kind,
          time_text: it.time_text,
          title: it.title,
          details: it.details,
          vendor_name: (it.vendor as unknown as { name: string } | null)?.name ?? null,
        }))}
        vendors={vendors ?? []}
        travellers={((travellers ?? []) as unknown as {
          id: string;
          full_name: string;
          phone: string | null;
          booking: { booking_no: string } | null;
          docs?: { date_of_birth: string | null; passport_no: string | null; passport_expiry: string | null } | null;
        }[]).map((t) => ({
          id: t.id,
          full_name: t.full_name,
          phone: t.phone,
          booking_no: t.booking?.booking_no ?? null,
          docs: t.docs ?? null,
        }))}
        canSeeDocs={canSeeDocs}
        liveLink={link ? { views: link.view_count, expires_at: link.expires_at } : null}
        tasks={(tasks ?? []).map((k) => ({
          id: k.id,
          title: k.title,
          due_date: k.due_date,
          status: k.status as Task["status"],
          assignee_id: k.assignee_id,
          from_template: k.template_id !== null,
          done_by: k.done_by,
          whatsapp_text: k.whatsapp_text,
        }))}
        customers={(bookings ?? [])
          .filter((b) => b.status !== "cancelled")
          .map((b) => b.member as unknown as { name: string; phone: string | null } | null)
          .filter((m): m is { name: string; phone: string | null } => !!m)}
        staff={staff ?? []}
        finance={finance}
        closed={trip.closed_at ? { at: trip.closed_at, by: (staff ?? []).find((s) => s.id === trip.closed_by)?.name ?? null } : null}
        canReopen={role === "super_admin" || role === "admin"}
        canWrite={canWrite}
      />
    </>
  );
}
