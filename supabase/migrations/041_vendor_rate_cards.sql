-- 041: M8 vendor rate cards (Sprint 2, Day 16).
--   * One row per priced item and season: "Deluxe room, breakfast"
--     ₹6,500 per_night, valid 1 Oct – 31 Mar. Open-ended when valid_to is null.
--   * Units: per_night / per_person / per_vehicle_day / per_trip. The
--     calculator turns rate × quantity into a cost line (per_person → per-head
--     line, others → group line); the engine is unchanged.
--   * RLS as vendors (040): admin + ops write; sales read (they quote with
--     these); hr/anon nothing. Not financial, so hard delete is allowed.
-- Idempotent.

create table if not exists public.vendor_rate_cards (
  id          uuid primary key default gen_random_uuid(),
  vendor_id   uuid not null references public.vendors(id),
  item        text not null check (length(trim(item)) between 1 and 160),
  unit        text not null check (unit in ('per_night','per_person','per_vehicle_day','per_trip')),
  rate        numeric(12,2) not null check (rate > 0),
  valid_from  date,
  valid_to    date,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);

create index if not exists idx_vendor_rate_cards_vendor on public.vendor_rate_cards (vendor_id);

drop trigger if exists trg_vendor_rate_cards_updated_at on public.vendor_rate_cards;
create trigger trg_vendor_rate_cards_updated_at
  before update on public.vendor_rate_cards
  for each row execute function public.set_updated_at();

alter table public.vendor_rate_cards enable row level security;

drop policy if exists vendor_rate_cards_select on public.vendor_rate_cards;
create policy vendor_rate_cards_select on public.vendor_rate_cards for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists vendor_rate_cards_write on public.vendor_rate_cards;
create policy vendor_rate_cards_write on public.vendor_rate_cards for all
  using (app.has_role(array['super_admin','admin','ops']))
  with check (app.has_role(array['super_admin','admin','ops']));

revoke all on public.vendor_rate_cards from anon, public;
