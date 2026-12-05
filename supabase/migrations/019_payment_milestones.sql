-- 019_payment_milestones.sql — advance/balance/custom milestones per booking
-- (brief §1.16, deferred from 008) + optional payments.milestone_id (§1.17).
--   * sum(milestones.amount) per booking <= booking.total_amount, enforced here
--     with the same booking row lock as guard_payment_total() (008)
--   * booking total can't drop below the milestone sum either
--   * a payment's milestone must belong to the payment's booking; no
--     per-milestone cap — the booking-level payment cap already stops overpaying
--   * RLS per brief §4: super_admin/admin all · sales S,I (own bookings) · ops S
-- Idempotent.

create table if not exists public.payment_milestones (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings(id) on delete cascade,
  label       text not null check (length(trim(label)) > 0),
  amount      numeric(12,2) not null check (amount > 0),
  due_date    date,
  position    integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_payment_milestones_booking
  on public.payment_milestones (booking_id, position);

drop trigger if exists trg_payment_milestones_updated_at on public.payment_milestones;
create trigger trg_payment_milestones_updated_at
  before update on public.payment_milestones
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Invariant: sum(milestones) per booking <= booking.total_amount.
-- ------------------------------------------------------------
create or replace function public.guard_milestone_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_total numeric(12,2);
  v_sum   numeric(12,2);
begin
  if tg_op = 'UPDATE' and new.booking_id <> old.booking_id then
    raise exception 'a milestone cannot move to another booking';
  end if;

  select total_amount into v_total
    from bookings where id = new.booking_id
    for update;                       -- serialize concurrent milestone writes per booking
  if not found then
    raise exception 'booking not found';
  end if;

  select coalesce(sum(amount), 0) into v_sum
    from payment_milestones
   where booking_id = new.booking_id
     and id <> new.id;

  if v_sum + new.amount > v_total then
    raise exception 'milestones would total % but the booking total is %',
      v_sum + new.amount, v_total;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_milestone_total() from public, anon, authenticated;

drop trigger if exists trg_payment_milestones_guard_total on public.payment_milestones;
create trigger trg_payment_milestones_guard_total
  before insert or update on public.payment_milestones
  for each row execute function public.guard_milestone_total();

-- booking totals can never drop below payments received (008) or milestones (019)
create or replace function public.guard_booking_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_paid       numeric(12,2);
  v_milestones numeric(12,2);
begin
  if new.total_amount < old.total_amount then
    select coalesce(sum(amount), 0) into v_paid
      from payments where booking_id = new.id;
    if new.total_amount < v_paid then
      raise exception 'booking total % cannot drop below payments already received (%)',
        new.total_amount, v_paid;
    end if;

    select coalesce(sum(amount), 0) into v_milestones
      from payment_milestones where booking_id = new.id;
    if new.total_amount < v_milestones then
      raise exception 'booking total % cannot drop below its milestones (%)',
        new.total_amount, v_milestones;
    end if;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- payments.milestone_id — optional, must be on the same booking.
-- on delete set null: removing a milestone never removes money received.
-- ------------------------------------------------------------
alter table public.payments
  add column if not exists milestone_id uuid
  references public.payment_milestones(id) on delete set null;

create index if not exists idx_payments_milestone on public.payments (milestone_id);

create or replace function public.guard_payment_milestone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.milestone_id is not null and not exists (
    select 1 from payment_milestones
     where id = new.milestone_id and booking_id = new.booking_id
  ) then
    raise exception 'milestone does not belong to this booking';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_payment_milestone() from public, anon, authenticated;

drop trigger if exists trg_payments_guard_milestone on public.payments;
create trigger trg_payments_guard_milestone
  before insert or update of milestone_id, booking_id on public.payments
  for each row execute function public.guard_payment_milestone();

-- ------------------------------------------------------------
-- RLS (brief §4): super_admin/admin all · sales S,I on own bookings · ops S.
-- Visibility goes through the parent booking, like payments (011).
-- ------------------------------------------------------------
alter table public.payment_milestones enable row level security;

drop policy if exists payment_milestones_select on public.payment_milestones;
create policy payment_milestones_select on public.payment_milestones for select
  using (exists (
    select 1 from public.bookings b
     where b.id = booking_id
       and (app.has_role(array['super_admin','admin','ops'])
            or (app.has_role(array['sales'])
                and b.owner_profile_id = app.current_profile_id()))));

drop policy if exists payment_milestones_insert on public.payment_milestones;
create policy payment_milestones_insert on public.payment_milestones for insert
  with check (exists (
    select 1 from public.bookings b
     where b.id = booking_id
       and b.status = 'active'
       and (app.has_role(array['super_admin','admin'])
            or (app.has_role(array['sales'])
                and b.owner_profile_id = app.current_profile_id()))));

drop policy if exists payment_milestones_update on public.payment_milestones;
create policy payment_milestones_update on public.payment_milestones for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

drop policy if exists payment_milestones_delete on public.payment_milestones;
create policy payment_milestones_delete on public.payment_milestones for delete
  using (app.has_role(array['super_admin','admin']));

revoke all on public.payment_milestones from anon, public;
