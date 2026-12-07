import type { Metadata } from "next";
import Link from "next/link";
import {
  AirplaneTilt,
  CurrencyInr,
  ListChecks,
  Phone,
  Suitcase,
} from "@phosphor-icons/react/dist/ssr";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { getSessionProfile } from "@/lib/auth";
import {
  calendarItems,
  monthGrid,
  shiftMonth,
  type CalItem,
} from "@/lib/calendar";
import {
  FLIGHT_SELECT,
  OWING_SELECT,
  paymentsDue,
  toDepartureFlights,
  toDueBooking,
} from "@/lib/dashboard";
import { formatDate, todayIST } from "../bookings/format";

export const metadata: Metadata = { title: "Calendar — Travis" };
export const dynamic = "force-dynamic";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PER_DAY = 3;

const CHIP: Record<CalItem["kind"], string> = {
  flight: "bg-tt-navy/10 text-tt-navy",
  trip_start: "bg-tt-gold/20 text-tt-ink",
  trip_end: "bg-tt-gold/20 text-tt-ink",
  payment: "bg-tt-cream text-tt-ink",
  task: "bg-tt-green-soft text-tt-ink",
  follow_up: "bg-tt-amber-soft text-tt-ink",
};

function ItemIcon({ kind }: { kind: CalItem["kind"] }) {
  if (kind === "flight")
    return <AirplaneTilt size={12} aria-label="Flight" className="shrink-0" />;
  if (kind === "task")
    return <ListChecks size={12} aria-label="Task" className="shrink-0" />;
  if (kind === "follow_up")
    return <Phone size={12} aria-label="Lead follow-up" className="shrink-0" />;
  if (kind === "payment")
    return (
      <CurrencyInr size={12} aria-label="Payment due" className="shrink-0" />
    );
  return <Suitcase size={12} aria-label="Trip" className="shrink-0" />;
}

function Chip({ item }: { item: CalItem }) {
  return (
    <Link
      href={item.href}
      title={item.label}
      className={`flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-tt-xs hover:underline ${
        item.overdue ? "bg-tt-red/10 text-tt-red" : CHIP[item.kind]
      }`}
    >
      <ItemIcon kind={item.kind} />
      {item.time && <span className="font-mono">{item.time}</span>}
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

/** Month grid of flights, trip start/end days, payments still owing and open
 *  pre-trip tasks.
 *  RLS scopes bookings (sales: own); trips and tasks show to every role,
 *  as on the Trips and Tasks pages. */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const session = await getSessionProfile();
  const role = session?.profile.role_key;
  if (role === "hr")
    return (
      <Card>
        <EmptyState title="No calendar for HR in v1">
          HR has no module access yet.
        </EmptyState>
      </Card>
    );
  const isSales = role === "sales";

  const today = todayIST();
  const asked = (await searchParams).month ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked)
    ? asked
    : today.slice(0, 7);
  const grid = monthGrid(month);
  const from = grid[0]!;
  const to = grid.at(-1)!;

  const supabase = await createClient();
  const [owing, trips, flights, tasks, followUps] = await Promise.all([
    supabase
      .from("bookings")
      .select(OWING_SELECT)
      .eq("status", "active")
      .in("payment_status", ["unpaid", "partial"]),
    supabase
      .from("trips")
      .select("id, name, start_date, end_date, status")
      .or(
        `and(start_date.gte.${from},start_date.lte.${to}),and(end_date.gte.${from},end_date.lte.${to})`,
      ),
    supabase
      .from("booking_flight_segments")
      .select(FLIGHT_SELECT)
      .gte("depart_date", from)
      .lte("depart_date", to),
    // trip tasks of live trips + to-dos / lead tasks (065); RLS: sales see trip tasks and their own
    supabase
      .from("pre_trip_tasks")
      .select("id, title, due_date, trip_id, enquiry_id, trip:trips(name, status), lead:enquiries(name)")
      .eq("status", "open")
      .gte("due_date", from)
      .lte("due_date", to),
    // RLS: sales see their own and unassigned leads
    supabase
      .from("enquiries")
      .select("id, name, next_follow_up_on")
      .in("status", ["new", "contacted", "quoted"])
      .gte("next_follow_up_on", from)
      .lte("next_follow_up_on", to),
  ]);
  const error =
    owing.error ?? trips.error ?? flights.error ?? tasks.error ?? followUps.error;

  const items = calendarItems(
    trips.data ?? [],
    toDepartureFlights(flights.data ?? []),
    paymentsDue((owing.data ?? []).map(toDueBooking), today, to),
    from,
    to,
    (tasks.data ?? []).flatMap((k) => {
      const trip = Array.isArray(k.trip) ? k.trip[0] : k.trip;
      const lead = Array.isArray(k.lead) ? k.lead[0] : k.lead;
      if (k.trip_id && !["planning", "confirmed"].includes(trip?.status ?? "")) return [];
      return [
        {
          id: k.id,
          title: k.title,
          due_date: k.due_date,
          on: k.trip_id ? (trip?.name ?? "Trip") : (lead?.name ?? null),
          href: k.trip_id ? `/trips/${k.trip_id}` : k.enquiry_id ? `/leads/${k.enquiry_id}` : "/tasks?view=mine",
        },
      ];
    }),
    today,
    followUps.data ?? [],
  );
  const byDay = new Map<string, CalItem[]>();
  for (const i of items) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  const monthDays = [...byDay.entries()].filter(([d]) => d.startsWith(month));

  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const NAV =
    "rounded-tt-sm border border-tt-line px-2.5 py-1 text-tt-sm hover:border-tt-navy";

  return (
    <>
      <div className="mb-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-tt-h1 font-semibold">Calendar</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {isSales ? "Your flights" : "Flights"}, trip start and end days,
            payments still owing, tasks and lead follow-ups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`?month=${shiftMonth(month, -1)}`}
            className={NAV}
            aria-label="Previous month"
          >
            ‹
          </Link>
          <span className="min-w-[140px] text-center font-semibold">
            {title}
          </span>
          <Link
            href={`?month=${shiftMonth(month, 1)}`}
            className={NAV}
            aria-label="Next month"
          >
            ›
          </Link>
          {month !== today.slice(0, 7) && (
            <Link href="?" className={NAV}>
              Today
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load the calendar">
            {error.message}
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="mb-4 overflow-x-auto rounded-tt border border-tt-line bg-tt-card">
            <div className="grid min-w-[760px] grid-cols-7">
              {WEEKDAYS.map((w) => (
                <div
                  key={w}
                  className="border-b border-tt-line px-2 py-1.5 text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase"
                >
                  {w}
                </div>
              ))}
              {grid.map((day) => {
                const list = byDay.get(day) ?? [];
                const inMonth = day.startsWith(month);
                return (
                  <div
                    key={day}
                    className={`min-h-[104px] border-b border-l border-tt-line-soft p-1.5 first:border-l-0 [&:nth-child(7n+1)]:border-l-0 ${
                      inMonth ? "" : "bg-tt-cream/50"
                    }`}
                  >
                    <div
                      className={`mb-1 inline-block rounded-full px-1.5 text-tt-sm ${
                        day === today
                          ? "bg-tt-navy font-semibold text-white"
                          : inMonth
                            ? "text-tt-ink"
                            : "text-tt-muted"
                      }`}
                    >
                      {Number(day.slice(8))}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {list.slice(0, PER_DAY).map((i) => (
                        <Chip
                          key={`${i.kind}-${i.href}-${i.time}-${i.label}`}
                          item={i}
                        />
                      ))}
                      {list.length > PER_DAY && (
                        <a
                          href={`#day-${day}`}
                          className="px-1.5 text-tt-xs text-tt-muted hover:underline"
                        >
                          +{list.length - PER_DAY} more
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <Card title={`Everything in ${title}`}>
            {monthDays.length === 0 ? (
              <EmptyState title="Nothing this month">
                No flights, trip days, payments owing or tasks in {title}.
              </EmptyState>
            ) : (
              <div className="flex flex-col gap-3">
                {monthDays.map(([day, list]) => (
                  <div key={day} id={`day-${day}`} className="scroll-mt-4">
                    <div className="mb-1 text-tt-sm font-semibold">
                      {formatDate(day)}
                    </div>
                    <div className="flex flex-col gap-0.5 sm:max-w-[480px]">
                      {list.map((i) => (
                        <Chip
                          key={`${i.kind}-${i.href}-${i.time}-${i.label}`}
                          item={i}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
