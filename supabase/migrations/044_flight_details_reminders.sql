-- 044: M6 full (Sprint 2 Day 22).
--   * booking_flight_segments: sectors of a flight booking — airline, flight
--     no., from/to airport (IATA), date, departure/arrival time, PNR, baggage.
--   * booking_passengers: who flies — name as on ID, ticket no., seat.
--   * payment_reminders: log of "Send reminder" (WhatsApp, sent by a person —
--     no automatic sending in v1). Insert-only; sent_by is always the caller.
--   * Access: whoever works the booking — admin/ops, or the sales owner
--     (app.can_trip_booking from 042). hr/anon nothing.
-- Idempotent.

create table if not exists public.booking_flight_segments (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references public.bookings(id),
  position      integer not null default 0,
  airline       text,
  flight_no     text check (flight_no is null or flight_no ~ '^[A-Z0-9]{2}[ -]?[0-9]{1,4}[A-Z]?$'),
  from_airport  text not null check (from_airport ~ '^[A-Z]{3}$'),
  to_airport    text not null check (to_airport ~ '^[A-Z]{3}$'),
  depart_date   date,
  depart_time   text check (depart_time is null or depart_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  arrive_time   text check (arrive_time is null or arrive_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  pnr           text check (pnr is null or pnr ~ '^[A-Z0-9]{5,8}$'),
  baggage       text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_flight_segments_booking on public.booking_flight_segments (booking_id, position);

drop trigger if exists trg_flight_segments_updated_at on public.booking_flight_segments;
create trigger trg_flight_segments_updated_at
  before update on public.booking_flight_segments
  for each row execute function public.set_updated_at();

create table if not exists public.booking_passengers (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings(id),
  full_name   text not null check (length(trim(full_name)) between 1 and 160),
  ticket_no   text,
  seat        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_booking_passengers_booking on public.booking_passengers (booking_id);

drop trigger if exists trg_booking_passengers_updated_at on public.booking_passengers;
create trigger trg_booking_passengers_updated_at
  before update on public.booking_passengers
  for each row execute function public.set_updated_at();

create table if not exists public.payment_reminders (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references public.bookings(id),
  milestone_id  uuid references public.payment_milestones(id) on delete set null,
  amount        numeric(12,2) not null check (amount > 0),
  channel       text not null default 'whatsapp' check (channel in ('whatsapp')),
  sent_by       uuid not null references public.profiles(id),
  created_at    timestamptz not null default now()
);
create index if not exists idx_payment_reminders_booking on public.payment_reminders (booking_id, created_at desc);

alter table public.booking_flight_segments enable row level security;
alter table public.booking_passengers      enable row level security;
alter table public.payment_reminders       enable row level security;

drop policy if exists flight_segments_all on public.booking_flight_segments;
create policy flight_segments_all on public.booking_flight_segments for all
  using (app.can_trip_booking(booking_id))
  with check (app.can_trip_booking(booking_id));

drop policy if exists booking_passengers_all on public.booking_passengers;
create policy booking_passengers_all on public.booking_passengers for all
  using (app.can_trip_booking(booking_id))
  with check (app.can_trip_booking(booking_id));

drop policy if exists payment_reminders_select on public.payment_reminders;
create policy payment_reminders_select on public.payment_reminders for select
  using (app.can_trip_booking(booking_id));
drop policy if exists payment_reminders_insert on public.payment_reminders;
create policy payment_reminders_insert on public.payment_reminders for insert
  with check (app.can_trip_booking(booking_id) and sent_by = app.current_profile_id());

revoke all on public.booking_flight_segments, public.booking_passengers, public.payment_reminders
  from anon, public;
revoke update, delete on public.payment_reminders from authenticated;
