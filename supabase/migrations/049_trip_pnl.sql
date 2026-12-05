-- 049: M10 trip P&L (Sprint 3 Days 32–34). Founder 2026-10-07: admin + ops
-- only — sales see neither expenses nor P&L.
--   * trip_expenses: actual costs per trip (category, optional vendor,
--     optional link to an M8 vendor payment — each payment counted once),
--     recorded_by = caller. Locked once the trip is closed.
--   * trip_pnl(trip ids): one place that computes the P&L, used by the trip
--     page, the trips list and the close-out snapshot:
--       revenue      = bookings not cancelled, net of tax:
--                      tour with a proposal snapshot → totalNetRevenue,
--                      otherwise total_amount - gst_amount
--       planned_cost = tour snapshot totalCost; flight fare_amount;
--                      unknown for others (planned_complete = false)
--       actual_cost  = sum(trip_expenses)
--   * close_trip_pnl(trip): status completed + trips.closed_at/by, and the
--     frozen numbers in trip_pnl_snapshots (admin + ops only: trips rows are
--     readable by sales, so the snapshot can't live there). closed_at/by and
--     the status of a closed trip change only through close/reopen.
--     reopen_trip_pnl(trip): admins only, clears the close.
-- Idempotent.

alter table public.trips add column if not exists closed_at timestamptz;
alter table public.trips add column if not exists closed_by uuid references public.profiles(id);

create table if not exists public.trip_pnl_snapshots (
  trip_id    uuid primary key references public.trips(id),
  pnl        jsonb not null,
  closed_at  timestamptz not null default now(),
  closed_by  uuid references public.profiles(id)
);
alter table public.trip_pnl_snapshots enable row level security;
drop policy if exists trip_pnl_snapshots_select on public.trip_pnl_snapshots;
create policy trip_pnl_snapshots_select on public.trip_pnl_snapshots for select
  using (app.has_role(array['super_admin','admin','ops']));
revoke all on public.trip_pnl_snapshots from anon, public;
revoke insert, update, delete on public.trip_pnl_snapshots from authenticated;

-- Direct trip edits (sales/ops/admin via RLS 042) can't touch the close:
-- only close_trip_pnl / reopen_trip_pnl (security definer, run as owner) can.
create or replace function public.guard_trip_close()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.closed_at is distinct from old.closed_at or new.closed_by is distinct from old.closed_by then
      raise exception 'use Close trip / Reopen to change that';
    end if;
    if old.closed_at is not null and new.status is distinct from old.status then
      raise exception 'trip is closed — reopen it first';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_trip_close() from public, anon, authenticated;

drop trigger if exists trg_trips_close_guard on public.trips;
create trigger trg_trips_close_guard
  before update on public.trips
  for each row execute function public.guard_trip_close();

create table if not exists public.trip_expenses (
  id                uuid primary key default gen_random_uuid(),
  trip_id           uuid not null references public.trips(id),
  category          text not null
                      check (category in ('hotel','transport','activity','flights','visa','guide','other')),
  vendor_id         uuid references public.vendors(id),
  vendor_payment_id uuid unique references public.vendor_payments(id),
  amount            numeric(12,2) not null check (amount > 0),
  spent_on          date not null default ((now() at time zone 'Asia/Kolkata')::date),
  note              text check (note is null or length(note) <= 500),
  recorded_by       uuid not null references public.profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_trip_expenses_trip on public.trip_expenses (trip_id);

drop trigger if exists trg_trip_expenses_updated_at on public.trip_expenses;
create trigger trg_trip_expenses_updated_at
  before update on public.trip_expenses
  for each row execute function public.set_updated_at();

-- Closed trips: no expense changes. Rows can't move between trips.
create or replace function public.guard_trip_expense()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid := case when tg_op = 'DELETE' then old.trip_id else new.trip_id end;
begin
  if tg_op = 'UPDATE' and new.trip_id <> old.trip_id then
    raise exception 'an expense cannot move to another trip';
  end if;
  if exists (select 1 from trips where id = v_trip and closed_at is not null) then
    raise exception 'trip is closed — reopen it to change expenses';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.guard_trip_expense() from public, anon, authenticated;

drop trigger if exists trg_trip_expenses_guard on public.trip_expenses;
create trigger trg_trip_expenses_guard
  before insert or update or delete on public.trip_expenses
  for each row execute function public.guard_trip_expense();

alter table public.trip_expenses enable row level security;
drop policy if exists trip_expenses_select on public.trip_expenses;
create policy trip_expenses_select on public.trip_expenses for select
  using (app.has_role(array['super_admin','admin','ops']));
drop policy if exists trip_expenses_insert on public.trip_expenses;
create policy trip_expenses_insert on public.trip_expenses for insert
  with check (app.has_role(array['super_admin','admin','ops']) and recorded_by = app.current_profile_id());
drop policy if exists trip_expenses_update on public.trip_expenses;
create policy trip_expenses_update on public.trip_expenses for update
  using (app.has_role(array['super_admin','admin','ops']))
  with check (app.has_role(array['super_admin','admin','ops']));
drop policy if exists trip_expenses_delete on public.trip_expenses;
create policy trip_expenses_delete on public.trip_expenses for delete
  using (app.has_role(array['super_admin','admin','ops']));
revoke all on public.trip_expenses from anon, public;

-- ------------------------------------------------------------
-- P&L per trip. Security definer so it sees every booking on the trip; the
-- role check keeps it admin + ops.
-- ------------------------------------------------------------
create or replace function public.trip_pnl(p_trip_ids uuid[])
returns table (trip_id uuid, pnl jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.has_role(array['super_admin','admin','ops']) then
    raise exception 'not permitted';
  end if;
  return query
  with b as (
    select bk.trip_id,
           case when bk.type = 'tour' and (p.pricing_snapshot ? 'totalNetRevenue')
                then (p.pricing_snapshot->>'totalNetRevenue')::numeric
                else bk.total_amount - coalesce(bk.gst_amount, 0) end as revenue,
           case when bk.type = 'tour' and (p.pricing_snapshot ? 'totalCost')
                  then (p.pricing_snapshot->>'totalCost')::numeric
                when bk.type = 'flight' then bk.fare_amount
                else null end as planned
      from bookings bk
      left join proposals p on p.id = bk.proposal_id
     where bk.trip_id = any(p_trip_ids) and bk.status <> 'cancelled'
  ),
  bs as (
    select b.trip_id,
           count(*)::int as n,
           round(sum(b.revenue), 2) as revenue,
           round(sum(coalesce(b.planned, 0)), 2) as planned,
           bool_and(b.planned is not null) as planned_complete
      from b group by b.trip_id
  ),
  es as (
    select e.trip_id, round(sum(e.cat_total), 2) as actual,
           jsonb_object_agg(e.category, e.cat_total) as by_category
      from (select x.trip_id, x.category, sum(x.amount) as cat_total
              from trip_expenses x where x.trip_id = any(p_trip_ids)
             group by x.trip_id, x.category) e
     group by e.trip_id
  )
  select t.id,
         jsonb_build_object(
           'bookings',         coalesce(bs.n, 0),
           'revenue',          coalesce(bs.revenue, 0),
           'planned_cost',     coalesce(bs.planned, 0),
           'planned_complete', coalesce(bs.planned_complete, true),
           'actual_cost',      coalesce(es.actual, 0),
           'by_category',      coalesce(es.by_category, '{}'::jsonb),
           'planned_margin',   coalesce(bs.revenue, 0) - coalesce(bs.planned, 0),
           'actual_margin',    coalesce(bs.revenue, 0) - coalesce(es.actual, 0))
    from trips t
    left join bs on bs.trip_id = t.id
    left join es on es.trip_id = t.id
   where t.id = any(p_trip_ids);
end;
$$;
revoke all on function public.trip_pnl(uuid[]) from public, anon;
grant execute on function public.trip_pnl(uuid[]) to authenticated;

-- ------------------------------------------------------------
-- Close-out: freeze the numbers, mark completed, lock expenses.
-- ------------------------------------------------------------
create or replace function public.close_trip_pnl(p_trip_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t trips;
  v jsonb;
begin
  if not app.has_role(array['super_admin','admin','ops']) then
    raise exception 'not permitted';
  end if;
  select * into t from trips where id = p_trip_id for update;
  if not found then raise exception 'trip not found'; end if;
  if t.status = 'cancelled' then raise exception 'trip is cancelled'; end if;
  if t.closed_at is not null then raise exception 'trip is already closed'; end if;
  select x.pnl into v from trip_pnl(array[p_trip_id]) x;
  update trips set status = 'completed', closed_at = now(), closed_by = app.current_profile_id()
   where id = p_trip_id;
  insert into trip_pnl_snapshots (trip_id, pnl, closed_by) values (p_trip_id, v, app.current_profile_id())
  on conflict (trip_id) do update set pnl = excluded.pnl, closed_at = now(), closed_by = excluded.closed_by;
  return v;
end;
$$;
revoke all on function public.close_trip_pnl(uuid) from public, anon;
grant execute on function public.close_trip_pnl(uuid) to authenticated;

create or replace function public.reopen_trip_pnl(p_trip_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not app.has_role(array['super_admin','admin']) then
    raise exception 'not permitted';
  end if;
  update trips set closed_at = null, closed_by = null, status = 'confirmed'
   where id = p_trip_id and closed_at is not null;
  if not found then raise exception 'trip is not closed'; end if;
  delete from trip_pnl_snapshots where trip_id = p_trip_id;
end;
$$;
revoke all on function public.reopen_trip_pnl(uuid) from public, anon;
grant execute on function public.reopen_trip_pnl(uuid) to authenticated;
