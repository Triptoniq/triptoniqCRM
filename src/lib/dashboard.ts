// Payments due, worked out the same way as the booking page: money received
// fills a booking's milestones in order (allocateToMilestones), and a
// milestone with money still owing past its due date is overdue.

import { allocateToMilestones } from "../app/(app)/bookings/format.ts";

export type DueBooking = {
  id: string;
  booking_no: string;
  customer: string;
  received: number;
  milestones: { label: string; amount: number; due_date: string | null }[]; // in schedule order
};

export type DueItem = {
  bookingId: string;
  booking_no: string;
  customer: string;
  label: string;
  due_date: string;
  outstanding: number;
  overdue: boolean;
};

/** Unpaid milestones due on or before `until` (YYYY-MM-DD), oldest first.
 *  Milestones without a due date are left out: they can't be late. */
export function paymentsDue(
  bookings: DueBooking[],
  today: string,
  until: string,
): DueItem[] {
  const items: DueItem[] = [];
  for (const b of bookings) {
    const got = allocateToMilestones(
      b.milestones.map((m) => m.amount),
      b.received,
    );
    b.milestones.forEach((m, i) => {
      const outstanding = Math.round((m.amount - got[i]!) * 100) / 100;
      if (outstanding > 0 && m.due_date && m.due_date <= until)
        items.push({
          bookingId: b.id,
          booking_no: b.booking_no,
          customer: b.customer,
          label: m.label,
          due_date: m.due_date,
          outstanding,
          overdue: m.due_date < today,
        });
    });
  }
  return items.sort((a, b) => a.due_date.localeCompare(b.due_date));
}

export type DepartureTrip = {
  id: string;
  name: string;
  destination: string | null;
  start_date: string | null;
  status: string;
  capacity: number | null;
  travellers: number;
};

export type DepartureFlight = {
  bookingId: string;
  booking_no: string;
  customer: string;
  from: string;
  to: string;
  flight_no: string | null;
  pnr: string | null;
  depart_date: string | null;
  depart_time: string | null;
};

export type Departure = {
  kind: "trip" | "flight";
  date: string;
  time: string | null;
  title: string;
  detail: string;
  href: string;
};

/** Trips and flights leaving between `today` and `until` (inclusive), soonest
 *  first. Every role sees all trips; flights arrive already scoped by RLS. */
export function departures(
  trips: DepartureTrip[],
  flights: DepartureFlight[],
  today: string,
  until: string,
): Departure[] {
  const inWindow = (d: string | null): d is string =>
    !!d && d >= today && d <= until;
  const out: Departure[] = [];
  for (const t of trips) {
    if (
      !inWindow(t.start_date) ||
      t.status === "cancelled" ||
      t.status === "completed"
    )
      continue;
    out.push({
      kind: "trip",
      date: t.start_date,
      time: null,
      title: t.name,
      detail: [
        t.destination,
        `${t.travellers}${t.capacity ? ` / ${t.capacity}` : ""} travellers`,
      ]
        .filter(Boolean)
        .join(" · "),
      href: `/trips/${t.id}`,
    });
  }
  for (const f of flights) {
    if (!inWindow(f.depart_date)) continue;
    out.push({
      kind: "flight",
      date: f.depart_date,
      time: f.depart_time,
      title: `${f.from} → ${f.to}${f.flight_no ? ` · ${f.flight_no}` : ""}`,
      detail: [f.booking_no, f.customer, f.pnr && `PNR ${f.pnr}`]
        .filter(Boolean)
        .join(" · "),
      href: `/bookings/${f.bookingId}`,
    });
  }
  return out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? "").localeCompare(b.time ?? ""),
  );
}

// ---- Row mappers shared by the dashboard and the calendar ----------------

const one = <T>(x: T | T[] | null | undefined): T | null =>
  Array.isArray(x) ? (x[0] ?? null) : (x ?? null);

/** Active bookings with money owing; map rows with toDueBooking(). */
export const OWING_SELECT =
  "id, booking_no, member:members!bookings_member_id_fkey(name), payments(amount), payment_milestones(label, amount, due_date, position, created_at)";

type OwingRow = {
  id: string;
  booking_no: string;
  member: { name: string } | { name: string }[] | null;
  payments: { amount: number | string }[];
  payment_milestones: {
    label: string;
    amount: number | string;
    due_date: string | null;
    position: number;
    created_at: string;
  }[];
};

export function toDueBooking(b: OwingRow): DueBooking {
  return {
    id: b.id,
    booking_no: b.booking_no,
    customer: one(b.member)?.name ?? "—",
    received: b.payments.reduce((s, p) => s + Number(p.amount), 0),
    milestones: [...b.payment_milestones]
      .sort(
        (x, y) =>
          x.position - y.position || x.created_at.localeCompare(y.created_at),
      )
      .map((x) => ({
        label: x.label,
        amount: Number(x.amount),
        due_date: x.due_date,
      })),
  };
}

/** Flight sectors with their booking; map rows with toDepartureFlights(). */
export const FLIGHT_SELECT =
  "booking_id, from_airport, to_airport, flight_no, pnr, depart_date, depart_time, booking:bookings(booking_no, status, member:members!bookings_member_id_fkey(name))";

type FlightRow = {
  booking_id: string;
  from_airport: string;
  to_airport: string;
  flight_no: string | null;
  pnr: string | null;
  depart_date: string | null;
  depart_time: string | null;
  booking: OneOrMany<{
    booking_no: string;
    status: string;
    member: OneOrMany<{ name: string }>;
  }>;
};
type OneOrMany<T> = T | T[] | null;

/** Flights on active bookings only. */
export function toDepartureFlights(rows: FlightRow[]): DepartureFlight[] {
  return rows.flatMap((f) => {
    const b = one(f.booking);
    if (!b || b.status !== "active") return [];
    return [
      {
        bookingId: f.booking_id,
        booking_no: b.booking_no,
        customer: one(b.member)?.name ?? "—",
        from: f.from_airport,
        to: f.to_airport,
        flight_no: f.flight_no,
        pnr: f.pnr,
        depart_date: f.depart_date,
        depart_time: f.depart_time,
      },
    ];
  });
}
