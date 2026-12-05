-- 009_calc_write_integrity.sql — Travis CRM calculator review fixes.
-- Problem: direct PostgREST INSERT/UPDATE on calc_scenarios bypassed the
-- server action's sanitize + recompute (a client could store forged outputs /
-- per_pax_price, rewrite scenario_no, or resurrect soft-deleted rows).
-- Fix: writes become RPC-only. INSERT/UPDATE grants are revoked from
-- authenticated (SELECT stays on RLS) and two narrow SECURITY DEFINER RPCs
-- (006 conventions: trusted-context test, role checks mirroring the old RLS,
-- search_path pinned) are the only write paths:
--   save_calc_scenario(p_payload)  — insert; validates shape/limits, stamps
--                                    created_by from the caller's profile.
--   delete_calc_scenario(p_id)     — soft delete only; sales own rows,
--                                    super_admin/admin any.
-- The derived columns (outputs, per_pax_price, total_price, margin_percent)
-- still come from the server action's engine recompute — the RPC enforces
-- internal consistency (total = per_pax × pax, bounds) but the TS engine
-- remains the source of truth. Also: CHECK on tax_rules.fy format (table is
-- empty pre-CA-confirmation — safe). Idempotent.

-- ============================================================
-- 1. calc_scenarios: writes are RPC-only
-- ============================================================
revoke insert, update, delete on public.calc_scenarios from authenticated;

-- write policies are unreachable without grants — drop so the RPCs are
-- visibly the only write path (SELECT policy from 007 stays)
drop policy if exists calc_scenarios_insert on public.calc_scenarios;
drop policy if exists calc_scenarios_update on public.calc_scenarios;

-- ============================================================
-- 2. save_calc_scenario — the single insert path
-- ============================================================
create or replace function public.save_calc_scenario(p_payload jsonb)
returns table (
  id             uuid,
  scenario_no    text,
  name           text,
  inputs         jsonb,
  pax            integer,
  per_pax_price  numeric,
  margin_percent numeric,
  created_at     timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  v_name    text;
  v_inputs  jsonb;
  v_outputs jsonb;
  v_pax     integer;
  v_per_pax numeric;
  v_total   numeric;
  v_margin  numeric;
  v_fy      text;
  v_enquiry uuid;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role (004/005 pattern).
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  -- mirrors the old calc_scenarios_insert RLS: super_admin/admin/sales
  if not v_trusted and not app.has_role(array['super_admin','admin','sales']) then
    raise exception 'not permitted to save scenarios';
  end if;

  v_name := btrim(coalesce(p_payload->>'name', ''));
  if v_name = '' or char_length(v_name) > 200 then
    raise exception 'invalid scenario name';
  end if;

  -- minimal server-side shape check; deep sanitize + recompute live in TS
  v_inputs  := p_payload->'inputs';
  v_outputs := p_payload->'outputs';
  if jsonb_typeof(v_inputs) is distinct from 'object'
     or jsonb_typeof(v_inputs->'engine') is distinct from 'object'
     or jsonb_typeof(v_outputs) is distinct from 'object' then
    raise exception 'invalid scenario payload shape';
  end if;

  v_fy := p_payload->>'tax_rules_fy';
  if v_fy is null or v_fy !~ '^\d{2}-\d{2}$' then
    raise exception 'invalid tax_rules fy';
  end if;

  v_pax     := (p_payload->>'pax')::integer;
  v_per_pax := (p_payload->>'per_pax_price')::numeric;
  v_total   := (p_payload->>'total_price')::numeric;
  v_margin  := (p_payload->>'margin_percent')::numeric;  -- nullable
  if v_pax is null or v_pax < 1 or v_pax > 999 then
    raise exception 'invalid pax';
  end if;
  if v_per_pax is null or v_per_pax < 0 or v_per_pax > 9999999999.99
     or v_total is distinct from v_per_pax * v_pax
     or v_total > 9999999999.99 then
    raise exception 'invalid price columns';
  end if;
  if v_margin is not null and abs(v_margin) > 999.999 then
    raise exception 'invalid margin';
  end if;
  v_enquiry := nullif(p_payload->>'enquiry_id', '')::uuid;

  return query
  insert into calc_scenarios
    (name, inputs, outputs, per_pax_price, pax, total_price, margin_percent,
     tax_rules_fy, enquiry_id, created_by)
  values
    (v_name, v_inputs, v_outputs, v_per_pax, v_pax, v_per_pax * v_pax,
     v_margin, v_fy, v_enquiry, app.current_profile_id())
  returning calc_scenarios.id, calc_scenarios.scenario_no, calc_scenarios.name,
            calc_scenarios.inputs, calc_scenarios.pax, calc_scenarios.per_pax_price,
            calc_scenarios.margin_percent, calc_scenarios.created_at;
end;
$$;

revoke all on function public.save_calc_scenario(jsonb) from public, anon;
grant execute on function public.save_calc_scenario(jsonb) to authenticated;

-- ============================================================
-- 3. delete_calc_scenario — soft delete only, creator-scoped for sales
-- ============================================================
create or replace function public.delete_calc_scenario(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  v_row     record;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  if not v_trusted and not app.has_role(array['super_admin','admin','sales']) then
    raise exception 'not permitted to delete scenarios';
  end if;

  select s.created_by, s.deleted_at into v_row
    from calc_scenarios s where s.id = p_id for update;
  if not found or v_row.deleted_at is not null then
    return false;  -- gone already (idempotent from the UI's point of view)
  end if;

  if not v_trusted
     and not app.has_role(array['super_admin','admin'])
     and v_row.created_by is distinct from app.current_profile_id() then
    raise exception 'not permitted to delete this scenario';
  end if;

  update calc_scenarios s set deleted_at = now() where s.id = p_id;
  return true;
end;
$$;

revoke all on function public.delete_calc_scenario(uuid) from public, anon;
grant execute on function public.delete_calc_scenario(uuid) to authenticated;

-- ============================================================
-- 4. tax_rules.fy format guard (table is empty — safe to add)
-- ============================================================
alter table public.tax_rules drop constraint if exists chk_tax_rules_fy_format;
alter table public.tax_rules add constraint chk_tax_rules_fy_format
  check (fy ~ '^\d{2}-\d{2}$');
