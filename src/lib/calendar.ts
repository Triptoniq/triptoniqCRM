// Master calendar (M11): flights, trip start/end days, payment due dates,
// open pre-trip task deadlines (M9) and lead follow-ups (055)
// placed on a Monday-first month grid. Payment items come from paymentsDue(),
// so only money still owing shows up.

import type { DepartureFlight, DueItem } from "./dashboard.ts";

export type CalTrip = {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  status: string;
};

/** `on`: the trip or lead name, null for a plain to-do (065); `href`: where the chip links. */
export type CalTask = { id: string; title: string; due_date: string | null; on: string | null; href: string };

/** Open lead with a next follow-up date (055). */
export type CalFollowUp = { id: string; name: string; next_follow_up_on: string | null };

export type CalItem = {
  date: string;
  time: string | null;
  kind: "flight" | "trip_start" | "trip_end" | "payment" | "task" | "follow_up";
  label: string;
  href: string;
  overdue?: boolean;
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** "2026-10" → whole weeks (Mon–Sun) covering that month, as YYYY-MM-DD. */
export function monthGrid(month: string): string[] {
  const first = new Date(`${month}-01T00:00:00Z`);
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  );
  const days: string[] = [];
  for (
    const d = new Date(start);
    d <= last || days.length % 7;
    d.setUTCDate(d.getUTCDate() + 1)
  )
    days.push(iso(d));
  return days;
}

/** "2026-10", ±1 → "2026-11". */
export function shiftMonth(month: string, by: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return iso(d).slice(0, 7);
}

/** Everything dated between `from` and `to` (inclusive), by date then time. */
export function calendarItems(
  trips: CalTrip[],
  flights: DepartureFlight[],
  due: DueItem[],
  from: string,
  to: string,
  tasks: CalTask[] = [],
  today = "",
  followUps: CalFollowUp[] = [],
): CalItem[] {
  const inRange = (d: string | null): d is string =>
    !!d && d >= from && d <= to;
  const out: CalItem[] = [];
  for (const t of trips) {
    if (t.status === "cancelled") continue;
    const href = `/trips/${t.id}`;
    if (inRange(t.start_date))
      out.push({
        date: t.start_date,
        time: null,
        kind: "trip_start",
        label: `${t.name} starts`,
        href,
      });
    if (inRange(t.end_date) && t.end_date !== t.start_date)
      out.push({
        date: t.end_date,
        time: null,
        kind: "trip_end",
        label: `${t.name} ends`,
        href,
      });
  }
  for (const f of flights)
    if (inRange(f.depart_date))
      out.push({
        date: f.depart_date,
        time: f.depart_time,
        kind: "flight",
        label: `${f.from} → ${f.to} · ${f.booking_no}`,
        href: `/bookings/${f.bookingId}`,
      });
  for (const d of due)
    if (inRange(d.due_date))
      out.push({
        date: d.due_date,
        time: null,
        kind: "payment",
        label: `${d.booking_no} · ${d.label}`,
        href: `/bookings/${d.bookingId}`,
        overdue: d.overdue,
      });
  for (const k of tasks)
    if (inRange(k.due_date))
      out.push({
        date: k.due_date,
        time: null,
        kind: "task",
        label: k.on ? `${k.title} · ${k.on}` : k.title,
        href: k.href,
        overdue: !!today && k.due_date < today,
      });
  for (const l of followUps)
    if (inRange(l.next_follow_up_on))
      out.push({
        date: l.next_follow_up_on,
        time: null,
        kind: "follow_up",
        label: `Follow up · ${l.name}`,
        href: `/leads/${l.id}`,
        overdue: !!today && l.next_follow_up_on < today,
      });
  return out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? "").localeCompare(b.time ?? ""),
  );
}
