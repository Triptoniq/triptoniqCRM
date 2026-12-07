import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { todayIST } from "../bookings/format";
import { AddTaskForm, TaskBoard } from "./TaskBoard";

export const metadata: Metadata = { title: "Tasks — Travis" };
export const dynamic = "force-dynamic";

const VIEWS = {
  all: "All open",
  mine: "Mine",
  overdue: "Overdue",
  week: "Due this week",
} as const;
type View = keyof typeof VIEWS;

/** Open tasks: pre-trip tasks on live trips (047) plus to-dos and lead tasks (065).
 *  RLS: admins see all; ops and sales every trip task plus the tasks they were
 *  given or created; hr none. */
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
  // trip tasks only on live trips; tasks without a trip (to-dos, lead tasks, 065) always.
  // ponytail: trip status filtered in JS below, so open tasks of closed trips use up
  // the 300 limit; move to an RPC/view if that ever bites.
  let q = supabase
    .from("pre_trip_tasks")
    .select(
      "id, title, due_date, assignee_id, trip_id, enquiry_id, trip:trips(name, start_date, status), lead:enquiries(name)",
    )
    .eq("status", "open");
  if (view === "mine") q = q.eq("assignee_id", session!.profile.id);
  if (view === "overdue") q = q.lt("due_date", today);
  if (view === "week") q = q.lte("due_date", weekEnd);
  const [{ data, error }, { data: profiles }, { data: trips }] = await Promise.all([
    q.order("due_date", { nullsFirst: false }).order("created_at").limit(300),
    supabase.from("profiles").select("id, name, active, role_key").order("name"),
    supabase
      .from("trips")
      .select("id, name, start_date")
      .in("status", ["planning", "confirmed"])
      .order("start_date", { nullsFirst: false }),
  ]);
  const names = Object.fromEntries((profiles ?? []).map((p) => [p.id, p.name]));
  // HR can't see tasks, so they can't be given one
  const staff = (profiles ?? []).filter((p) => p.active && p.role_key !== "hr").map((p) => ({ id: p.id, name: p.name }));
  const one = <T,>(v: T | T[] | null) => (Array.isArray(v) ? (v[0] ?? null) : v);
  const tasks = (data ?? [])
    .map((t) => ({
      ...t,
      trip: one(t.trip) as { name: string; start_date: string | null; status: string } | null,
      lead: one(t.lead) as { name: string } | null,
    }))
    .filter((t) => !t.trip_id || ["planning", "confirmed"].includes(t.trip?.status ?? ""));

  return (
    <>
      <div className="mb-[18px]">
        <h1 className="text-tt-h1 font-semibold">Tasks</h1>
        <p className="mt-[2px] text-tt-md text-tt-muted">Your to-dos, lead tasks and pre-trip tasks on upcoming trips, soonest first.</p>
      </div>

      <AddTaskForm trips={trips ?? []} staff={staff} meId={session!.profile.id} />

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
              ? "No open tasks. Add one above, or generate a checklist from a trip page."
              : "No open tasks match this filter."}
          </EmptyState>
        </Card>
      ) : (
        <TaskBoard tasks={tasks} names={names} staff={staff} today={today} />
      )}
    </>
  );
}
