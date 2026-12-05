-- 040: M8 vendors (Sprint 2). Numbered from 040 so go-live fixes on
-- Auth/Employees can use 028–039 without colliding.
--   * vendors: hotel / transport / activity / airline / visa / guide / other.
--     Soft delete only (deleted_at), like members.
--   * vendor_contacts: people at a vendor; one may be primary.
--   * vendor_payments: money paid OUT to vendors, optionally against a
--     booking. recorded_by is always the caller (anti-spoof, as payments).
--   * RLS: admins + ops read/write; sales read vendors and contacts (for
--     quoting) but not payments; hr nothing. No hard DELETE on vendors or
--     payments; payment corrections are admin only.
--   Rate cards come in their own migration (Day 16).
-- Idempotent.

create table if not exists public.vendors (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 160),
  category    text not null
                check (category in ('hotel','transport','activity','airline','visa','guide','other')),
  city        text,
  phone       text,
  email       text,
  gstin       text check (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$' or gstin is null),
  notes       text,
  deleted_at  timestamptz,
  created_by  uuid references public.profiles(id) default app.current_profile_id(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_vendors_category on public.vendors (category) where deleted_at is null;
create index if not exists idx_vendors_name_lower on public.vendors (lower(name)) where deleted_at is null;

drop trigger if exists trg_vendors_updated_at on public.vendors;
create trigger trg_vendors_updated_at
  before update on public.vendors
  for each row execute function public.set_updated_at();

create table if not exists public.vendor_contacts (
  id          uuid primary key default gen_random_uuid(),
  vendor_id   uuid not null references public.vendors(id),
  name        text not null check (length(trim(name)) between 1 and 120),
  role        text,
  phone       text,
  email       text,
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_vendor_contacts_vendor on public.vendor_contacts (vendor_id);
-- at most one primary contact per vendor
create unique index if not exists uq_vendor_contacts_primary
  on public.vendor_contacts (vendor_id) where is_primary;

drop trigger if exists trg_vendor_contacts_updated_at on public.vendor_contacts;
create trigger trg_vendor_contacts_updated_at
  before update on public.vendor_contacts
  for each row execute function public.set_updated_at();

create table if not exists public.vendor_payments (
  id          uuid primary key default gen_random_uuid(),
  vendor_id   uuid not null references public.vendors(id),
  booking_id  uuid references public.bookings(id),
  amount      numeric(12,2) not null check (amount > 0),
  method      text not null check (method in ('upi','bank','cash','cheque')),
  paid_at     timestamptz not null default now(),
  reference   text,
  notes       text,
  recorded_by uuid not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_vendor_payments_vendor  on public.vendor_payments (vendor_id);
create index if not exists idx_vendor_payments_booking on public.vendor_payments (booking_id);

drop trigger if exists trg_vendor_payments_updated_at on public.vendor_payments;
create trigger trg_vendor_payments_updated_at
  before update on public.vendor_payments
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
alter table public.vendors         enable row level security;
alter table public.vendor_contacts enable row level security;
alter table public.vendor_payments enable row level security;

-- vendors: sa/admin/ops S,I,U · sales S · soft delete = update deleted_at
drop policy if exists vendors_select on public.vendors;
create policy vendors_select on public.vendors for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists vendors_insert on public.vendors;
create policy vendors_insert on public.vendors for insert
  with check (app.has_role(array['super_admin','admin','ops']));
drop policy if exists vendors_update on public.vendors;
create policy vendors_update on public.vendors for update
  using (app.has_role(array['super_admin','admin','ops']))
  with check (app.has_role(array['super_admin','admin','ops']));

-- contacts: same as vendors, plus hard delete (not financial)
drop policy if exists vendor_contacts_select on public.vendor_contacts;
create policy vendor_contacts_select on public.vendor_contacts for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists vendor_contacts_write on public.vendor_contacts;
create policy vendor_contacts_write on public.vendor_contacts for all
  using (app.has_role(array['super_admin','admin','ops']))
  with check (app.has_role(array['super_admin','admin','ops']));

-- payments: sa/admin/ops S · sa/admin/ops I as themselves · sa/admin U
drop policy if exists vendor_payments_select on public.vendor_payments;
create policy vendor_payments_select on public.vendor_payments for select
  using (app.has_role(array['super_admin','admin','ops']));
drop policy if exists vendor_payments_insert on public.vendor_payments;
create policy vendor_payments_insert on public.vendor_payments for insert
  with check (app.has_role(array['super_admin','admin','ops'])
              and recorded_by = app.current_profile_id());
drop policy if exists vendor_payments_update on public.vendor_payments;
create policy vendor_payments_update on public.vendor_payments for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

revoke all on public.vendors, public.vendor_contacts, public.vendor_payments from anon, public;
revoke delete on public.vendors, public.vendor_payments from authenticated;
