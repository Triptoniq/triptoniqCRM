-- 042: M3 trips (Sprint 2). Founder decisions 2026-10-06: sales, ops and
-- admins edit trips; no trip numbers; travellers' DOB + passport for
-- international trips, visible to admin/ops only.
--   * trips: fixed departure (seat capacity) or custom (one party).
--   * bookings.trip_id: bookings join a trip. Bookings have no direct UPDATE
--     since 027, so linking goes through link_booking_to_trip() /
--     create_trip_from_booking(). Sales may link only their own bookings.
--   * itinerary_items: one table, day_no + position (no separate days table).
--   * trip_travellers: who is going. A fixed departure can't hold more
--     travellers than its capacity (trigger, trip row locked).
--   * trip_traveller_documents: DOB / passport per traveller, admin + ops
--     only (sales edit travellers but never see these). Deleted with the
--     traveller.
--   * No hard delete of trips: cancel them (status).
-- Idempotent.

create table if not exists public.trips (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 160),
  destination    text,
  kind           text not null default 'custom' check (kind in ('fixed','custom')),
  international  boolean not null default false,
  start_date     date,
  end_date       date,
  capacity       integer check (capacity is null or capacity between 1 and 999),
  status         text not null default 'planning'
                   check (status in ('planning','confirmed','completed','cancelled')),
  notes          text,
  created_by     uuid references public.profiles(id) default app.current_profile_id(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date),
  check (kind = 'custom' or capacity is not null)
);

create index if not exists idx_trips_start on public.trips (start_date);

drop trigger if exists trg_trips_updated_at on public.trips;
create trigger trg_trips_updated_at
  before update on public.trips
  for each row execute function public.set_updated_at();

alter table public.bookings add column if not exists trip_id uuid references public.trips(id);
create index if not exists idx_bookings_trip on public.bookings (trip_id);

create table if not exists public.itinerary_items (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id),
  day_no      integer not null check (day_no between 1 and 90),
  position    integer not null default 0,
  kind        text not null default 'activity'
                check (kind in ('stay','transport','activity','meal','other')),
  time_text   text,                       -- "09:30", "Evening" — free text
  title       text not null check (length(trim(title)) between 1 and 200),
  details     text,
  vendor_id   uuid references public.vendors(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_itinerary_trip on public.itinerary_items (trip_id, day_no, position);

drop trigger if exists trg_itinerary_items_updated_at on public.itinerary_items;
create trigger trg_itinerary_items_updated_at
  before update on public.itinerary_items
  for each row execute function public.set_updated_at();

create table if not exists public.trip_travellers (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id),
  booking_id  uuid references public.bookings(id),
  member_id   uuid references public.members(id),
  full_name   text not null check (length(trim(full_name)) between 1 and 160),
  phone       text,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_trip_travellers_trip on public.trip_travellers (trip_id);

drop trigger if exists trg_trip_travellers_updated_at on public.trip_travellers;
create trigger trg_trip_travellers_updated_at
  before update on public.trip_travellers
  for each row execute function public.set_updated_at();

create table if not exists public.trip_traveller_documents (
  traveller_id     uuid primary key references public.trip_travellers(id) on delete cascade,
  date_of_birth    date,
  passport_no      text check (passport_no is null or passport_no ~ '^[A-Z0-9]{6,12}$'),
  passport_expiry  date,
  updated_at       timestamptz not null default now()
);

drop trigger if exists trg_trip_traveller_documents_updated_at on public.trip_traveller_documents;
create trigger trg_trip_traveller_documents_updated_at
  before update on public.trip_traveller_documents
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Capacity: a fixed departure never holds more travellers than seats.
-- Locks the trip row so two inserts can't both take the last seat.
-- ------------------------------------------------------------
create or replace function public.guard_trip_capacity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t trips;
  n integer;
begin
  if tg_op = 'UPDATE' and new.trip_id = old.trip_id then return new; end if;
  select * into t from trips where id = new.trip_id for update;
  if t.kind = 'fixed' then
    select count(*) into n from trip_travellers where trip_id = new.trip_id;
    if n >= t.capacity then
      raise exception 'trip is full (% of % seats)', n, t.capacity;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_trip_capacity() from public, anon, authenticated;

drop trigger if exists trg_trip_travellers_capacity on public.trip_travellers;
create trigger trg_trip_travellers_capacity
  before insert or update of trip_id on public.trip_travellers
  for each row execute function public.guard_trip_capacity();

-- capacity can't drop below the travellers already on the trip
create or replace function public.guard_trip_capacity_shrink()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  if new.kind = 'fixed' and (old.kind <> 'fixed' or new.capacity < old.capacity) then
    select count(*) into n from trip_travellers where trip_id = new.id;
    if n > new.capacity then
      raise exception 'trip already has % travellers — capacity can''t be %', n, new.capacity;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_trip_capacity_shrink() from public, anon, authenticated;

drop trigger if exists trg_trips_capacity_shrink on public.trips;
create trigger trg_trips_capacity_shrink
  before update of capacity, kind on public.trips
  for each row execute function public.guard_trip_capacity_shrink();

-- ------------------------------------------------------------
-- Linking bookings (bookings have no direct UPDATE since 027)
-- ------------------------------------------------------------
create or replace function app.can_trip_booking(p_booking_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select app.has_role(array['super_admin','admin','ops'])
      or (app.has_role(array['sales']) and exists (
            select 1 from bookings
             where id = p_booking_id and owner_profile_id = app.current_profile_id()));
$$;

-- p_trip_id null = unlink
create or replace function public.link_booking_to_trip(p_booking_id uuid, p_trip_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  b bookings;
begin
  select * into b from bookings where id = p_booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if not app.can_trip_booking(b.id) then raise exception 'not permitted'; end if;
  if b.status = 'cancelled' then raise exception 'booking is cancelled'; end if;
  if p_trip_id is not null and not exists (select 1 from trips where id = p_trip_id and status <> 'cancelled') then
    raise exception 'trip not found or cancelled';
  end if;
  update bookings set trip_id = p_trip_id where id = b.id;
  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'booking.trip_link', 'bookings', b.id,
          jsonb_build_object('booking_no', b.booking_no, 'trip_id', p_trip_id));
end;
$$;
revoke all on function public.link_booking_to_trip(uuid, uuid) from public, anon;
grant execute on function public.link_booking_to_trip(uuid, uuid) to authenticated;

-- one-click custom trip for a booking: name, dates from the booking
create or replace function public.create_trip_from_booking(p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b    bookings;
  v_id uuid;
begin
  select * into b from bookings where id = p_booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if not app.can_trip_booking(b.id) then raise exception 'not permitted'; end if;
  if b.status = 'cancelled' then raise exception 'booking is cancelled'; end if;
  if b.trip_id is not null then return b.trip_id; end if;  -- double click
  insert into trips (name, kind, start_date, end_date)
  values (left(b.description, 160), 'custom', b.travel_start, b.travel_end)
  returning id into v_id;
  update bookings set trip_id = v_id where id = b.id;
  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'trip.create_from_booking', 'trips', v_id,
          jsonb_build_object('booking_no', b.booking_no));
  return v_id;
end;
$$;
revoke all on function public.create_trip_from_booking(uuid) from public, anon;
grant execute on function public.create_trip_from_booking(uuid) to authenticated;

-- ------------------------------------------------------------
-- RLS: sales, ops, admins read + write trips, itinerary, travellers.
-- Documents: admin + ops only. No hard delete of trips.
-- ------------------------------------------------------------
alter table public.trips                    enable row level security;
alter table public.itinerary_items          enable row level security;
alter table public.trip_travellers          enable row level security;
alter table public.trip_traveller_documents enable row level security;

drop policy if exists trips_select on public.trips;
create policy trips_select on public.trips for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists trips_insert on public.trips;
create policy trips_insert on public.trips for insert
  with check (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists trips_update on public.trips;
create policy trips_update on public.trips for update
  using (app.has_role(array['super_admin','admin','ops','sales']))
  with check (app.has_role(array['super_admin','admin','ops','sales']));

drop policy if exists itinerary_items_all on public.itinerary_items;
create policy itinerary_items_all on public.itinerary_items for all
  using (app.has_role(array['super_admin','admin','ops','sales']))
  with check (app.has_role(array['super_admin','admin','ops','sales']));

drop policy if exists trip_travellers_all on public.trip_travellers;
create policy trip_travellers_all on public.trip_travellers for all
  using (app.has_role(array['super_admin','admin','ops','sales']))
  with check (app.has_role(array['super_admin','admin','ops','sales']));

drop policy if exists trip_traveller_documents_all on public.trip_traveller_documents;
create policy trip_traveller_documents_all on public.trip_traveller_documents for all
  using (app.has_role(array['super_admin','admin','ops']))
  with check (app.has_role(array['super_admin','admin','ops']));

revoke all on public.trips, public.itinerary_items, public.trip_travellers,
              public.trip_traveller_documents from anon, public;
revoke delete on public.trips from authenticated;
