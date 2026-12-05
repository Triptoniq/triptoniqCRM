import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ProposalsTable, type ProposalRow } from "./ProposalsTable";
import { displayStatus, formatLakh, type ProposalStatus } from "./format";
import { todayIST } from "../bookings/format";

export const metadata: Metadata = { title: "Proposals — Travis" };
export const dynamic = "force-dynamic";

type DbRow = {
  id: string;
  proposal_no: string;
  title: string;
  destination: string | null;
  status: ProposalStatus;
  per_pax_price: number | null;
  pax: number | null;
  total_price: number | null;
  sent_at: string | null;
  valid_until: string | null;
  decline_reason: string | null;
  created_at: string;
  member: { name: string } | null;
  enquiry: { enquiry_no: string } | null;
  owner: { name: string } | null;
  booking: { booking_no: string } | null;
};

const PAGE_SIZE = 50;

export default async function ProposalsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const supabase = await createClient();
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "sales", "ops"].includes(
    session?.profile.role_key ?? "",
  );

  const [{ data, error, count }, { data: tokens }, { data: statRows }] =
    await Promise.all([
      supabase
        .from("proposals")
        .select(
          "id, proposal_no, title, destination, status, per_pax_price, pax, total_price, sent_at, valid_until, decline_reason, created_at, member:members!proposals_member_id_fkey(name), enquiry:enquiries!proposals_enquiry_id_fkey(enquiry_no), owner:profiles!proposals_created_by_fkey(name), booking:bookings!proposals_booking_id_fkey(booking_no)",
          { count: "exact" },
        )
        .order("created_at", { ascending: false })
        .order("id")
        .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
      supabase
        .from("proposal_tokens")
        .select("proposal_id, view_count")
        .eq("kind", "view"),
      // lightweight all-rows pass so the header stats stay whole-book accurate
      supabase
        .from("proposals")
        .select("created_at, total_price, status, valid_until"),
    ]);

  const views = new Map<string, number>();
  for (const t of tokens ?? [])
    views.set(t.proposal_id, (views.get(t.proposal_id) ?? 0) + t.view_count);

  const rows: ProposalRow[] = ((data ?? []) as unknown as DbRow[]).map((p) => ({
    id: p.id,
    proposal_no: p.proposal_no,
    title: p.title,
    destination: p.destination,
    status: p.status,
    per_pax_price: p.per_pax_price,
    pax: p.pax,
    total_price: p.total_price,
    sent_at: p.sent_at,
    valid_until: p.valid_until,
    decline_reason: p.decline_reason,
    member_name: p.member?.name ?? null,
    enquiry_no: p.enquiry?.enquiry_no ?? null,
    owner_name: p.owner?.name ?? null,
    booking_no: p.booking?.booking_no ?? null,
    view_count: views.get(p.id) ?? 0,
  }));

  // Header stats: this quarter's count · total quoted · awaiting response
  // (computed over ALL proposals, not just this page)
  // quarter start in IST (the server runs in UTC)
  const [y, m] = todayIST().split("-").map(Number);
  const qStart = new Date(`${y}-${String(Math.floor((m! - 1) / 3) * 3 + 1).padStart(2, "0")}-01T00:00:00+05:30`);
  const stats = (statRows ?? []) as {
    created_at: string;
    total_price: number | null;
    status: ProposalStatus;
    valid_until: string | null;
  }[];
  const thisQuarter = stats.filter((p) => new Date(p.created_at) >= qStart).length;
  const totalQuoted = stats.reduce((s, r) => s + (r.total_price ?? 0), 0);
  const awaiting = stats.filter((r) =>
    ["sent", "viewed"].includes(displayStatus(r.status, r.valid_until)),
  ).length;
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Proposals</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {thisQuarter} this quarter · {formatLakh(totalQuoted)} total quoted ·{" "}
            {awaiting} awaiting response
          </p>
        </div>
        {canWrite && (
          <Link
            href="/proposals/new"
            className="rounded-tt-sm bg-tt-gold px-4 py-[9px] font-ui text-tt-md font-semibold !text-tt-navy no-underline hover:brightness-108"
          >
            + New proposal
          </Link>
        )}
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load proposals">{error.message}</EmptyState>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title="No proposals yet">
            Build one from an enquiry — pricing can be pulled straight from a
            saved calculator scenario.
          </EmptyState>
        </Card>
      ) : (
        <ProposalsTable
          rows={rows}
          canWrite={canWrite}
          page={page}
          pageCount={pageCount}
          total={total}
        />
      )}

      <div className="mt-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
        Flow: Draft → Sent → Viewed → Accepted / Declined / Expired. Pricing
        locks the moment a proposal is sent; an accepted proposal auto-creates
        its booking.
      </div>
    </>
  );
}
