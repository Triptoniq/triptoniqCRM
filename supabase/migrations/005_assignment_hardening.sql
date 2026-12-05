-- 005_assignment_hardening.sql — Travis CRM codex review fixes (round 2)
-- 1. assign_enquiry_owner: sales callers may only (re)assign enquiries that
--    are unassigned or already their own — closes the SECURITY DEFINER
--    bypass of the enquiries UPDATE RLS policy.
-- 2. find_member_match / assign_enquiry_owner: apply 004's hardened
--    trusted-context test — a NULL auth.uid() is only trusted when the
--    current role is NOT a PostgREST user role ('anon'/'authenticated').
--    (enquiries_normalize_phone has no uid check — nothing to harden there.)
-- Signatures unchanged. Idempotent.

-- ============================================================
-- find_member_match — hardened trusted-context test only.
-- ============================================================
create or replace function public.find_member_match(p_phone text, p_email text)
returns table (match_kind text, member_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_phone   text := public.normalize_phone_e164(p_phone);
  v_email   text := nullif(lower(trim(p_email)), '');
  v_phone_m uuid;
  v_email_hit boolean;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role; everything
  -- else needs a role with members read access (matrix: hr has none).
  if not (auth.uid() is null
          and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated'))
     and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to run member matching';
  end if;

  select m.id into v_phone_m
    from members m
   where m.deleted_at is null and m.phone = v_phone;

  v_email_hit := v_email is not null and exists (
    select 1 from members m
     where m.deleted_at is null and lower(m.email) = v_email);

  if v_phone_m is not null then
    if v_email_hit and exists (
         select 1 from members m
          where m.deleted_at is null and lower(m.email) = v_email and m.id <> v_phone_m) then
      -- phone and email point at different members → human review
      return query
        select 'conflict'::text, m.id from members m
         where m.deleted_at is null
           and (m.id = v_phone_m or lower(m.email) = v_email);
      return;
    end if;
    return query select 'exact'::text, v_phone_m;
    return;
  end if;

  if v_email_hit then
    -- secondary signal only — goes to review ('email_only_match'), never auto-link
    return query
      select 'email_only'::text, m.id from members m
       where m.deleted_at is null and lower(m.email) = v_email;
    return;
  end if;

  return query select 'none'::text, null::uuid;
end;
$$;

revoke all on function public.find_member_match(text, text) from public, anon;
grant execute on function public.find_member_match(text, text) to authenticated;

-- ============================================================
-- assign_enquiry_owner — hardened trusted-context test + sales callers
-- restricted to unassigned-or-own enquiries.
-- ============================================================
create or replace function public.assign_enquiry_owner(p_enquiry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted  boolean;
  v_dest     text;
  v_owner    uuid;
  v_rule_id  uuid;
  v_assignee uuid;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role.
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  -- roles with enquiry write access only
  if not v_trusted and not app.has_role(array['super_admin','admin','sales']) then
    raise exception 'not permitted to assign enquiries';
  end if;

  -- serialize all round-robin decisions
  perform pg_advisory_xact_lock(hashtext('routing_round_robin'));

  select destination_interest, owner_profile_id
    into v_dest, v_owner
    from enquiries where id = p_enquiry_id;
  if not found then
    raise exception 'enquiry % not found', p_enquiry_id;
  end if;

  -- Sales (non-admin) callers may only assign unassigned or their own
  -- enquiries — mirrors the enquiries UPDATE RLS policy this SECURITY
  -- DEFINER function would otherwise bypass.
  if not v_trusted
     and app.has_role(array['sales'])
     and not app.has_role(array['super_admin','admin']) then
    if v_owner is not null and v_owner is distinct from app.current_profile_id() then
      raise exception 'sales may only assign unassigned enquiries or their own';
    end if;
  end if;

  select rr.id, rr.assignee_profile_id
    into v_rule_id, v_assignee
    from routing_rules rr
    join profiles p on p.id = rr.assignee_profile_id and p.active
   where rr.active
     and v_dest is not null
     and v_dest ilike '%' || rr.destination_pattern || '%'
   order by rr.priority asc, rr.last_assigned_at asc nulls first, rr.id
   limit 1;

  if v_rule_id is not null then
    update routing_rules set last_assigned_at = now() where id = v_rule_id;
  else
    -- fallback: least-recently-loaded active salesperson
    select p.id into v_assignee
      from profiles p
     where p.active and p.role_key = 'sales'
     order by (select max(e.created_at) from enquiries e
                where e.owner_profile_id = p.id) asc nulls first, p.id
     limit 1;
  end if;

  if v_assignee is null then
    return null;   -- no rules, no active sales staff — stays unassigned
  end if;

  update enquiries set owner_profile_id = v_assignee where id = p_enquiry_id;
  return v_assignee;
end;
$$;

revoke all on function public.assign_enquiry_owner(uuid) from public, anon;
grant execute on function public.assign_enquiry_owner(uuid) to authenticated;
