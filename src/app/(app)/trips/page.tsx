import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { formatDate, formatLakh } from "../bookings/format";
import { NewTripModal } from "./TripForm";
import { STATUS_CHIP, type TripStatus } from "./format";

export const metadata: Metadata = { title: "Trips — Travis" };

const TH = "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const TD = "border-b border-tt-line-soft px-2.5 py-2.5 text-tt-md";

type Row = {
  id: string;
  name: string;
  destination: string | null;
  kind: "fixed" | "custom";
  start_date: string | null;
  end_date: string | null;
  capacity: number | null;
  status: TripStatus;
  trip_travellers: { count: number }[];
  bookings: { count: number }[];
};

// Past trips: the latest PAST_LIMIT only. ponytail: add range() paging like /customers if staff need older ones here
const PAST_LIMIT = 200;
export default async function TripsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const past = show === "past";
  const today = new Date().toISOString().slice(0, 10);

  const supabase = await createClient();
  const session = await getSessionProfile();
  const canWrite = ["super_admin", "admin", "ops", "sales"].includes(session?.profile.role_key ?? "");
  // P&L (049) is admin + ops only.
  const canSeePnl = ["super_admin", "admin", "ops"].includes(session?.profile.role_key ?? "");

  let query = supabase
    .from("trips")
    .select("id, name, destination, kind, start_date, end_date, capacity, status, trip_travellers(count), bookings(count)");
  // upcoming = not finished yet (or undated); past = ended before today
  query = past
    ? query.lt("end_date", today).order("start_date", { ascending: false }).limit(PAST_LIMIT)
    : query.or(`end_date.is.null,end_date.gte.${today}`).order("start_date", { ascending: true, nullsFirst: false });
  const { data, error } = await query;
  const rows = (data ?? []) as unknown as Row[];

  type Pnl = { revenue: number; actual_cost: number; planned_margin: number; actual_margin: number };
  const pnl = new Map<string, Pnl>();
  if (canSeePnl && rows.length) {
    const ids = rows.map((r) => r.id);
    const [{ data: p }, { data: frozen }] = await Promise.all([
      supabase.rpc("trip_pnl", { p_trip_ids: ids }),
      supabase.from("trip_pnl_snapshots").select("trip_id, pnl").in("trip_id", ids),
    ]);
    for (const x of (p ?? []) as { trip_id: string; pnl: Pnl }[]) pnl.set(x.trip_id, x.pnl);
    // closed trips show the frozen close-out figures, same as the trip page
    for (const x of (frozen ?? []) as { trip_id: string; pnl: Pnl }[]) pnl.set(x.trip_id, x.pnl);
  }
  /** Actual margin once costs are recorded, else the planned one. */
  const margin = (id: string) => {
    const m = pnl.get(id);
    if (!m || !m.revenue) return null;
    const actual = m.actual_cost > 0;
    const v = actual ? m.actual_margin : m.planned_margin;
    return { v, pct: (v / m.revenue) * 100, actual };
  };

  const tab = (label: string, on: boolean, href: string) => (
    <a
      href={href}
      className={`rounded-tt-pill border px-3 py-[5px] text-tt-sm font-semibold no-underline ${
        on ? "border-tt-navy bg-tt-navy !text-white" : "border-tt-line bg-white !text-tt-navy hover:border-tt-navy"
      }`}
    >
      {label}
    </a>
  );

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Trips</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {rows.length} {past ? "past" : "upcoming"} trip{rows.length === 1 ? "" : "s"}
            {past && rows.length === PAST_LIMIT && ` (latest ${PAST_LIMIT})`}
          </p>
        </div>
        {canWrite && <NewTripModal />}
      </div>

      <div className="mb-3.5 flex gap-2">
        {tab("Upcoming", !past, "/trips")}
        {tab("Past", past, "/trips?show=past")}
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load trips">{error.message}</EmptyState>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title={past ? "No past trips" : "No upcoming trips"}>
            Create a trip from a booking, or a fixed departure with + New trip.
          </EmptyState>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Trip</th>
                <th className={TH}>Dates</th>
                <th className={TH}>Type</th>
                <th className={`${TH} text-right`}>Travellers</th>
                <th className={`${TH} text-right`}>Bookings</th>
                {canSeePnl && <th className={`${TH} text-right`}>Margin</th>}
                <th className={TH}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const travellers = r.trip_travellers[0]?.count ?? 0;
                const chip = STATUS_CHIP[r.status];
                return (
                  <tr key={r.id} className="hover:bg-tt-cream">
                    <td className={TD}>
                      <Link href={`/trips/${r.id}`} className="font-semibold !text-tt-navy">{r.name}</Link>
                      {r.destination && <div className="text-tt-caption text-tt-muted">{r.destination}</div>}
                    </td>
                    <td className={TD}>
                      {r.start_date ? `${formatDate(r.start_date)}${r.end_date ? ` – ${formatDate(r.end_date)}` : ""}` : "—"}
                    </td>
                    <td className={TD}>{r.kind === "fixed" ? "Fixed departure" : "Custom"}</td>
                    <td className={`${TD} text-right tabular-nums`}>
                      {r.kind === "fixed" ? `${travellers} / ${r.capacity}` : travellers}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{r.bookings[0]?.count ?? 0}</td>
                    {canSeePnl && (
                      <td className={`${TD} text-right tabular-nums`}>
                        {(() => {
                          const m = margin(r.id);
                          if (!m) return "—";
                          return (
                            <>
                              <span className={m.v < 0 ? "text-tt-red" : ""}>
                                {m.v < 0 ? "−" : ""}
                                {formatLakh(Math.abs(m.v))} · {m.pct.toFixed(0)}%
                              </span>
                              <div className="text-tt-caption text-tt-muted">{m.actual ? "actual" : "planned"}</div>
                            </>
                          );
                        })()}
                      </td>
                    )}
                    <td className={TD}>
                      <StatusChip variant={chip.variant}>{chip.label}</StatusChip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
