-- 007_calc_scenarios.sql — Travis CRM Calculator slice (brief §1.11)
-- calc_scenarios: saved profitability-calculator scenarios. Cost lines live in
-- the inputs jsonb (calc_scenario_lines is Sprint 2); outputs are a server-side
-- engine snapshot (never trusted from the client). scenario_no defaults to
-- next_internal_id('calc_scenario') → 'TTC-25XXXXXX' — blocked until the owner
-- seeds the sequence. Soft delete via deleted_at. RLS per the 5-role matrix:
-- super_admin/admin all · sales creator-scoped S,I,U · ops S · hr/anon nothing.
-- Hardening conventions from 004/006: deny-by-default RLS, WITH CHECK on every
-- write path, zero anon grants. Idempotent.

create table if not exists public.calc_scenarios (
  id             uuid primary key default gen_random_uuid(),
  scenario_no    text not null unique default public.next_internal_id('calc_scenario'),
  enquiry_id     uuid references public.enquiries(id),
  name           text not null,
  inputs         jsonb not null,   -- engine CalcV2Inputs + display meta (route, travellers, dates)
  outputs        jsonb not null,   -- server-recomputed CalcV2Result snapshot
  per_pax_price  numeric(12,2) not null,  -- customerPaysPerHead rounded to whole rupee (rule 7)
  pax            integer not null check (pax > 0),
  total_price    numeric(12,2) not null,  -- rounded per-pax × pax (rule 7)
  margin_percent numeric(6,3),
  tax_rules_fy   text not null,    -- FY whose tax_rules were resolved (audit trail)
  created_by     uuid not null references public.profiles(id),
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists idx_calc_scenarios_created_by on public.calc_scenarios (created_by);
create index if not exists idx_calc_scenarios_enquiry    on public.calc_scenarios (enquiry_id);
create index if not exists idx_calc_scenarios_live       on public.calc_scenarios (created_at desc)
  where deleted_at is null;

drop trigger if exists trg_calc_scenarios_updated_at on public.calc_scenarios;
create trigger trg_calc_scenarios_updated_at
  before update on public.calc_scenarios
  for each row execute function public.set_updated_at();

-- ============================================================
-- RLS — matrix row: super_admin all · admin all · sales S,I,U (own via
-- created_by) · ops S · hr — · anon —. Deny by default; no DELETE policy at
-- all (soft delete is an UPDATE of deleted_at).
-- ============================================================
alter table public.calc_scenarios enable row level security;

-- creator-or-elevated visibility: sales see only their own scenarios
drop policy if exists calc_scenarios_select on public.calc_scenarios;
create policy calc_scenarios_select on public.calc_scenarios for select
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales'])
             and created_by = app.current_profile_id()));

-- writes always stamp the caller as creator (WITH CHECK, never client-set)
drop policy if exists calc_scenarios_insert on public.calc_scenarios;
create policy calc_scenarios_insert on public.calc_scenarios for insert
  with check (app.has_role(array['super_admin','admin','sales'])
              and created_by = app.current_profile_id());

drop policy if exists calc_scenarios_update on public.calc_scenarios;
create policy calc_scenarios_update on public.calc_scenarios for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales'])
             and created_by = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales'])
                  and created_by = app.current_profile_id()));

-- anon: zero grants (belt and braces per 004)
revoke all on public.calc_scenarios from anon, public;
