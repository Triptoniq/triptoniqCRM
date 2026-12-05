import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDate, todayIST } from "../bookings/format";
import { TaskActions } from "./TaskActions";

export const metadata: Metadata = { title: "Tasks — Travis" };
export const dynamic = "force-dynamic";

const VIEWS = {
  all: "All open",
  mine: "Mine",
  overdue: "Overdue",
  week: "Due this week",
} as const;
type View = keyof typeof VIEWS;

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5 text-tt-md";

/** Open pre-trip tasks across live trips (047). Ticking here is the same as on
 *  the trip page. RLS: admin, ops and sales see all tasks; hr none. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const session = await getSessionProfile();
  const role = session?.profile.role_key;
  if (!role || role === "hr")
    return (
      <Card>
        <EmptyState title="No task board for HR in v1">HR has no module access yet.</EmptyState>
      </Card>
    );
  const asked = (await searchParams).view ?? "";
  const view: View = asked in VIEWS ? (asked as View) : "all";
  const today = todayIST();
  const weekEnd = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);

  const supabase = await createClient();
  let q = supabase
    .from("pre_trip_tasks")
    .select("id, title, due_date, assignee_id, trip_id, trip:trips!inner(name, start_date, status)")
    .eq("status", "open")
    .in("trip.status", ["planning", "confirmed"]);
  if (view === "mine") q = q.eq("assignee_id", session!.profile.id);
  if (view === "overdue") q = q.lt("due_date", today);
  if (view === "week") q = q.lte("due_date", weekEnd);
  const [{ data, error }, { data: staff }] = await Promise.all([
    q.order("due_date", { nullsFirst: false }).order("created_at").limit(300),
    supabase.from("profiles").select("id, name"),
  ]);
  const names = Object.fromEntries((staff ?? []).map((p) => [p.id, p.name]));
  const tasks = (data ?? []).map((t) => ({
    ...t,
    trip: (Array.isArray(t.trip) ? t.trip[0] : t.trip) as { name: string; start_date: string | null } | null,
  }));

  return (
    <>
      <div className="mb-[18px]">
        <h1 className="text-tt-h1 font-semibold">Tasks</h1>
        <p className="mt-[2px] text-tt-md text-tt-muted">Open pre-trip tasks on upcoming trips, soonest first.</p>
      </div>

      <div className="mb-3.5 flex flex-wrap gap-2 text-tt-sm">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link
            key={v}
            href={v === "all" ? "/tasks" : `/tasks?view=${v}`}
            aria-current={v === view ? "page" : undefined}
            className={`rounded-tt-pill border px-3 py-1 font-semibold ${
              v === view ? "border-tt-navy bg-tt-navy text-white" : "border-tt-line bg-white text-tt-muted hover:border-tt-navy"
            }`}
          >
            {VIEWS[v]}
          </Link>
        ))}
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load tasks">{error.message}</EmptyState>
        </Card>
      ) : tasks.length === 0 ? (
        <Card>
          <EmptyState title="Nothing here">
            {view === "all"
              ? "No open tasks. Generate a checklist from a trip page to start one."
              : "No open tasks match this filter."}
          </EmptyState>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>DUE</th>
                <th className={TH}>TASK</th>
                <th className={TH}>TRIP</th>
                <th className={TH}>WHO</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => {
                const overdue = !!t.due_date && t.due_date < today;
                return (
                  <tr key={t.id}>
                    <td className={`${TD} whitespace-nowrap ${overdue ? "font-semibold text-tt-red" : ""}`}>
                      {t.due_date ? formatDate(t.due_date) : "—"}
                      {overdue && <span className="block text-tt-caption">overdue</span>}
                    </td>
                    <td className={`${TD} font-semibold`}>{t.title}</td>
                    <td className={TD}>
                      <Link href={`/trips/${t.trip_id}`} className="text-tt-navy hover:underline">
                        {t.trip?.name ?? "Trip"}
                      </Link>
                      {t.trip?.start_date && (
                        <span className="block text-tt-caption text-tt-muted">leaves {formatDate(t.trip.start_date)}</span>
                      )}
                    </td>
                    <td className={`${TD} text-tt-muted`}>{t.assignee_id ? (names[t.assignee_id] ?? "staff") : "Unassigned"}</td>
                    <td className={`${TD} text-right`}>
                      <TaskActions tripId={t.trip_id} id={t.id} title={t.title} />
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
