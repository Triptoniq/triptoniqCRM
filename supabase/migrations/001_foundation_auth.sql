-- 001_foundation_auth.sql — Travis CRM Sprint 1, Foundation/Auth slice
-- Per docs/briefs/db-sprint1.md §1.1–1.3, §1.10, §2, §4.
-- Idempotent. Postgres 17 / Supabase.

-- app.* SQL helpers reference public.profiles, created later in this file
set local check_function_bodies = off;

-- ============================================================
-- Extensions
-- ============================================================
create extension if not exists pgcrypto with schema extensions;

-- ============================================================
-- app schema + auth helpers (brief §4)
-- ============================================================
create schema if not exists app;
grant usage on schema app to authenticated;

create or replace function app.current_profile_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from profiles where id = auth.uid() and active
$$;

create or replace function app.is_active_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;

create or replace function app.has_role(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                  where id = auth.uid() and active and role_key = any(p_roles))
$$;

revoke all on function app.current_profile_id() from public, anon;
revoke all on function app.is_active_staff() from public, anon;
revoke all on function app.has_role(text[]) from public, anon;
grant execute on function app.current_profile_id() to authenticated;
grant execute on function app.is_active_staff() to authenticated;
grant execute on function app.has_role(text[]) to authenticated;

-- ============================================================
-- Shared updated_at trigger
-- ============================================================
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- roles (brief §1.1) — seeded lookup, 5 roles
-- ============================================================
create table if not exists public.roles (
  key   text primary key check (key in ('super_admin','admin','sales','ops','hr')),
  label text not null
);

insert into public.roles (key, label) values
  ('super_admin', 'Super Admin'),
  ('admin',       'Admin'),
  ('sales',       'Sales'),
  ('ops',         'Operations'),
  ('hr',          'HR')
on conflict (key) do nothing;

-- ============================================================
-- profiles (brief §1.2) — one row per staff user
-- ============================================================
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete restrict,
  role_key   text not null references public.roles(key),
  name       text not null,
  email      text not null unique,
  phone      text,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Only super_admin may change role_key (brief §1.2 / policy matrix "admin: not role_key")
create or replace function public.guard_profile_role_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role_key is distinct from old.role_key
     and not app.has_role(array['super_admin']) then
    raise exception 'only super_admin may change role_key';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard
  before update on public.profiles
  for each row execute function public.guard_profile_role_change();

-- Auto-create profile on auth.users insert (default role 'sales')
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role_key, name, email)
  values (
    new.id,
    'sales',
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), 'Unnamed'),
    new.email
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- trigger-only functions: not callable via PostgREST RPC
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.guard_profile_role_change() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- id_sequences (brief §1.3) + generator functions (brief §2, exact SQL)
-- ============================================================
create table if not exists public.id_sequences (
  kind          text primary key check (kind in ('member','enquiry','proposal','calc_scenario','booking')),
  prefix        text not null,
  current_value bigint,               -- null = unseeded → generation blocked
  seeded_at     timestamptz,
  seeded_by     uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists trg_id_sequences_updated_at on public.id_sequences;
create trigger trg_id_sequences_updated_at
  before update on public.id_sequences
  for each row execute function public.set_updated_at();

insert into public.id_sequences (kind, prefix, current_value) values
  ('member',        'MEM', null),
  ('enquiry',       'ENQ', null),
  ('proposal',      'TTP', null),
  ('calc_scenario', 'TTC', null),
  ('booking',       'TTB', null)
on conflict (kind) do nothing;

-- Seeding: super_admin only, one-time per kind (refuses re-seed once live)
create or replace function public.seed_id_sequence(p_kind text, p_current_max bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not app.has_role(array['super_admin']) then
    raise exception 'only super_admin may seed id sequences';
  end if;
  if p_current_max < 0 then
    raise exception 'seed value must be >= 0';
  end if;

  update id_sequences
     set current_value = p_current_max,
         seeded_at = now(),
         seeded_by = app.current_profile_id()
   where kind = p_kind
     and current_value is null;      -- refuse overwrite once live

  if not found then
    raise exception 'id sequence "%" unknown or already seeded', p_kind;
  end if;
end;
$$;

-- The generator. Called inside the same transaction as the row insert.
create or replace function public.next_internal_id(p_kind text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_next   bigint;
begin
  -- UPDATE takes the row lock: concurrent callers serialize per kind.
  update id_sequences
     set current_value = current_value + 1,
         updated_at = now()
   where kind = p_kind
     and current_value is not null
   returning prefix, current_value
    into v_prefix, v_next;

  if v_next is null then
    -- distinguish unknown kind from unseeded
    if not exists (select 1 from id_sequences where kind = p_kind) then
      raise exception 'unknown internal id kind: %', p_kind;
    end if;
    raise exception 'id sequence "%" is NOT SEEDED — owner must call seed_id_sequence() with the current max before any % id can be generated', p_kind, p_kind;
  end if;

  -- 'MEM' || '-25' || zero-padded counter (min 6 digits, grows without reset)
  return v_prefix || '-25' || lpad(v_next::text, 6, '0');
end;
$$;

revoke all on function public.next_internal_id(text) from public, anon;
grant execute on function public.next_internal_id(text) to authenticated;
revoke all on function public.seed_id_sequence(text, bigint) from public, anon;
grant execute on function public.seed_id_sequence(text, bigint) to authenticated; -- role check inside

-- ============================================================
-- audit_log (brief §1.19) — append-only
-- ============================================================
create table if not exists public.audit_log (
  id               uuid primary key default gen_random_uuid(),
  actor_profile_id uuid references public.profiles(id),
  action           text not null,
  entity_table     text,
  entity_id        uuid,
  detail           jsonb not null default '{}',
  created_at       timestamptz not null default now()
);

create index if not exists idx_audit_log_entity on public.audit_log (entity_table, entity_id);
create index if not exists idx_audit_log_actor  on public.audit_log (actor_profile_id);

-- ============================================================
-- tax_rules (brief §1.10) — FY-versioned; NO seed rows (CA confirmation pending)
-- ============================================================
create table if not exists public.tax_rules (
  id            uuid primary key default gen_random_uuid(),
  rule_key      text not null,
  rate_percent  numeric(6,3) not null,
  threshold_min numeric(14,2),
  threshold_max numeric(14,2),
  tcs_base      text check (tcs_base in ('taxable','incl_gst')),
  fy            text not null,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists uq_tax_rules_key_fy_threshold
  on public.tax_rules (rule_key, fy, coalesce(threshold_min, -1));

drop trigger if exists trg_tax_rules_updated_at on public.tax_rules;
create trigger trg_tax_rules_updated_at
  before update on public.tax_rules
  for each row execute function public.set_updated_at();

-- ============================================================
-- RLS (brief §4 policy matrix) — deny by default, zero anon grants
-- ============================================================
alter table public.roles        enable row level security;
alter table public.profiles     enable row level security;
alter table public.id_sequences enable row level security;
alter table public.audit_log    enable row level security;
alter table public.tax_rules    enable row level security;

-- roles: S all staff; U super_admin
drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles for select
  using (app.is_active_staff());
drop policy if exists roles_update on public.roles;
create policy roles_update on public.roles for update
  using (app.has_role(array['super_admin']))
  with check (app.has_role(array['super_admin']));

-- profiles: super_admin all; admin S,I,U (role_key guarded by trigger); sales/ops/hr S
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select
  using (app.is_active_staff());
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert
  with check (app.has_role(array['super_admin','admin']));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles for delete
  using (app.has_role(array['super_admin']));

-- id_sequences: S super_admin/admin only; writes only via SECURITY DEFINER RPCs
drop policy if exists id_sequences_select on public.id_sequences;
create policy id_sequences_select on public.id_sequences for select
  using (app.has_role(array['super_admin','admin']));

-- audit_log: select super_admin/admin; insert any active staff; no update/delete
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select
  using (app.has_role(array['super_admin','admin']));
drop policy if exists audit_log_insert on public.audit_log;
create policy audit_log_insert on public.audit_log for insert
  with check (app.is_active_staff());

-- tax_rules: read super_admin/admin/sales/ops (hr excluded per matrix); write super_admin only
drop policy if exists tax_rules_read on public.tax_rules;
create policy tax_rules_read on public.tax_rules for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists tax_rules_admin on public.tax_rules;
create policy tax_rules_admin on public.tax_rules for all
  using (app.has_role(array['super_admin']))
  with check (app.has_role(array['super_admin']));

-- anon: zero table grants
revoke all on public.roles, public.profiles, public.id_sequences,
           public.audit_log, public.tax_rules from anon;
