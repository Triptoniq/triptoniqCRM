import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { getSessionProfile } from "@/lib/auth";
import {
  departures,
  FLIGHT_SELECT,
  OWING_SELECT,
  paymentsDue,
  toDepartureFlights,
  toDueBooking,
} from "@/lib/dashboard";
import { formatDate, formatPaise, todayIST } from "../bookings/format";

export const metadata: Metadata = { title: "Dashboard — Travis" };
export const dynamic = "force-dynamic";

const DUE_WINDOW_DAYS = 7;
const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";

const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
const one = <T,>(x: T | T[] | null): T | null =>
  Array.isArray(x) ? (x[0] ?? null) : x;

/** Live counts only, through the user's client: RLS scopes every number
 *  (sales see their own bookings, proposals and leads). The role only picks
 *  which cards show and in what order. */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const session = await getSessionProfile();
  const role = session?.profile.role_key;
  if (role === "hr")
    return (
      <Card>
        <EmptyState title="No dashboard for HR in v1">
          HR has no module access yet.
        </EmptyState>
      </Card>
    );
  const isSales = role === "sales";
  const isOps = role === "ops";
  const depDays = (await searchParams).days === "30" ? 30 : 14;

  const today = todayIST();
  const until = addDays(today, DUE_WINDOW_DAYS);
  const depUntil = addDays(today, depDays);
  const startOfToday = `${today}T00:00:00+05:30`;
  const startOfMonth = `${today.slice(0, 8)}01T00:00:00+05:30`;

  const supabase = await createClient();
  const [
    owing,
    enquiries,
    proposals,
    bookings,
    openEnquiries,
    trips,
    flights,
    followUps,
  ] = await Promise.all([
    supabase
      .from("bookings")
      .select(OWING_SELECT)
      .eq("status", "active")
      .in("payment_status", ["unpaid", "partial"]),
    supabase
      .from("enquiries")
      .select("id", { count: "exact", head: true })
      .gte("created_at", startOfToday),
    supabase
      .from("proposals")
      .select("total_price")
      .in("status", ["sent", "viewed"]),
    supabase
      .from("bookings")
      .select("total_amount")
      .neq("status", "cancelled")
      .gte("created_at", startOfMonth),
    supabase
      .from("enquiries")
      .select("id", { count: "exact", head: true })
      .in("status", ["new", "contacted", "quoted"]),
    supabase
      .from("trips")
      .select(
        "id, name, destination, start_date, status, capacity, trip_travellers(count)",
      )
      .gte("start_date", today)
      .lte("start_date", depUntil),
    supabase
      .from("booking_flight_segments")
      .select(FLIGHT_SELECT)
      .gte("depart_date", today)
      .lte("depart_date", depUntil),
    // follow-ups due today or missed (055); RLS scopes sales to their leads
    supabase
      .from("enquiries")
      .select("next_follow_up_on")
      .in("status", ["new", "contacted", "quoted"])
      .lte("next_follow_up_on", today),
  ]);
  const error =
    followUps.error ??
    owing.error ??
    enquiries.error ??
    proposals.error ??
    bookings.error ??
    openEnquiries.error ??
    trips.error ??
    flights.error;

  const due = paymentsDue((owing.data ?? []).map(toDueBooking), today, until);
  const overdue = due.filter((d) => d.overdue);
  const upcoming = due.filter((d) => !d.overdue);
  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

  const leaving = departures(
    (trips.data ?? []).map((t) => ({
      ...t,
      travellers: Number(
        one(t.trip_travellers as { count: number }[])?.count ?? 0,
      ),
    })),
    toDepartureFlights(flights.data ?? []),
    today,
    depUntil,
  );
  const openValue = sum(
    (proposals.data ?? []).map((p) => Number(p.total_price ?? 0)),
  );

  const your = isSales ? "Your " : "";
  const tiles: {
    label: string;
    value: string;
    sub: string;
    href: string;
    tone?: string;
    sales?: boolean;
  }[] = [
    {
      label: "Overdue payments",
      value: formatPaise(sum(overdue.map((d) => d.outstanding))),
      sub: `${overdue.length} milestone${overdue.length === 1 ? "" : "s"}`,
      href: "#payments-due",
      tone: overdue.length ? "text-tt-red" : undefined,
    },
    {
      label: `Due in ${DUE_WINDOW_DAYS} days`,
      value: formatPaise(sum(upcoming.map((d) => d.outstanding))),
      sub: `${upcoming.length} milestone${upcoming.length === 1 ? "" : "s"}`,
      href: "#payments-due",
    },
    {
      label: `${your}Pipeline value`,
      value: formatPaise(openValue),
      sub: `${plural(proposals.data?.length ?? 0, "open proposal")} · ${plural(openEnquiries.count ?? 0, "open enquiry", "open enquiries")}`,
      href: "/proposals",
      sales: true,
    },
    {
      label: `${your}Follow-ups due`,
      value: String(followUps.data?.length ?? 0),
      sub: `${followUps.data?.filter((f) => f.next_follow_up_on! < today).length ?? 0} missed · rest due today`,
      href: "/calendar",
      tone: followUps.data?.length ? "text-tt-red" : undefined,
    },
    {
      label: "New enquiries today",
      value: String(enquiries.count ?? 0),
      sub: "added since midnight",
      href: "/leads",
      sales: true,
    },
    {
      label: `${your}Departures`,
      value: String(leaving.length),
      sub: `trips and flights in ${depDays} days`,
      href: "#departures",
    },
    {
      label: `${your}Bookings this month`,
      value: String(bookings.data?.length ?? 0),
      sub: `${formatPaise(sum((bookings.data ?? []).map((b) => Number(b.total_amount))))} booked`,
      href: "/bookings",
      sales: true,
    },
  ].filter((t) => !(isOps && t.sales));

  const departuresCard = (
    <div id="departures" className="mb-4">
      <Card title={`${your}Upcoming departures`}>
        <div className="mb-3 flex gap-2 text-tt-sm">
          {[14, 30].map((n) => (
            <Link
              key={n}
              href={n === 14 ? "?" : `?days=${n}`}
              aria-current={n === depDays ? "true" : undefined}
              className={`rounded-tt-sm border px-2 py-0.5 ${
                n === depDays
                  ? "border-tt-navy bg-tt-navy text-white"
                  : "border-tt-line text-tt-muted hover:border-tt-navy"
              }`}
            >
              {n} days
            </Link>
          ))}
        </div>
        {leaving.length === 0 ? (
          <EmptyState title="No departures">
            {`No trips start and no flights leave in the next ${depDays} days.`}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-tt-md">
              <thead>
                <tr>
                  <th className={TH}>DATE</th>
                  <th className={TH}>TYPE</th>
                  <th className={TH}>WHAT</th>
                  <th className={TH}>DETAILS</th>
                </tr>
              </thead>
              <tbody>
                {leaving.map((d) => (
                  <tr key={`${d.href}-${d.date}-${d.time}-${d.title}`}>
                    <td className={`${TD} whitespace-nowrap`}>
                      {formatDate(d.date)}
                      {d.time && (
                        <span className="ml-1 font-mono text-tt-sm text-tt-muted">
                          {d.time}
                        </span>
                      )}
                    </td>
                    <td className={TD}>
                      {d.kind === "trip" ? "Trip" : "Flight"}
                    </td>
                    <td className={TD}>
                      <Link
                        href={d.href}
                        className="font-semibold text-tt-navy hover:underline"
                      >
                        {d.title}
                      </Link>
                    </td>
                    <td className={`${TD} text-tt-muted`}>{d.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
  const paymentsCard = (
    <div id="payments-due" className="mb-4">
      <Card title="Payments due">
        {due.length === 0 ? (
          <EmptyState title="Nothing due">
            {`No overdue milestones and nothing due in the next ${DUE_WINDOW_DAYS} days. Milestones without a due date don't show here.`}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-tt-md">
              <thead>
                <tr>
                  <th className={TH}>BOOKING</th>
                  <th className={TH}>CUSTOMER</th>
                  <th className={TH}>MILESTONE</th>
                  <th className={TH}>DUE</th>
                  <th className={`${TH} text-right`}>OUTSTANDING ₹</th>
                  <th className={TH}>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {due.map((d) => (
                  <tr key={`${d.bookingId}-${d.label}-${d.due_date}`}>
                    <td
                      className={`${TD} font-mono text-tt-sm whitespace-nowrap`}
                    >
                      <Link
                        href={`/bookings/${d.bookingId}`}
                        className="text-tt-navy hover:underline"
                      >
                        {d.booking_no}
                      </Link>
                    </td>
                    <td className={TD}>
                      <b className="text-tt-navy">{d.customer}</b>
                    </td>
                    <td className={TD}>{d.label}</td>
                    <td className={`${TD} whitespace-nowrap`}>
                      {formatDate(d.due_date)}
                    </td>
                    <td
                      className={`${TD} text-right font-mono text-tt-sm font-semibold`}
                    >
                      {formatPaise(d.outstanding)}
                    </td>
                    <td className={TD}>
                      <StatusChip status={d.overdue ? "Overdue" : "Upcoming"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );

  return (
    <>
      <div className="mb-[18px]">
        <h1 className="text-tt-h1 font-semibold">Dashboard</h1>
        <p className="mt-[2px] text-tt-md text-tt-muted">
          {formatDate(startOfToday)} ·{" "}
          {isOps
            ? "departures and payments due."
            : isSales
              ? "your pipeline, payments due and departures."
              : "pipeline, payments due and departures."}
        </p>
      </div>

      {error ? (
        <Card>
          <EmptyState title="Could not load the dashboard">
            {error.message}
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7">
            {tiles.map((t) => (
              <Link
                key={t.label}
                href={t.href}
                className="rounded-tt border border-tt-line bg-tt-card p-4 hover:border-tt-navy"
              >
                <div className="text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase">
                  {t.label}
                </div>
                <div
                  className={`mt-1 text-[22px] font-semibold tabular-nums ${t.tone ?? "text-tt-ink"}`}
                >
                  {t.value}
                </div>
                <div className="text-tt-sm text-tt-muted">{t.sub}</div>
              </Link>
            ))}
          </div>

          {isOps ? departuresCard : paymentsCard}
          {isOps ? paymentsCard : departuresCard}
        </>
      )}
    </>
  );
}
