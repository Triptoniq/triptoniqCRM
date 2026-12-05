-- 061: lead-assigned notifications also for auto-routed leads.
--   * 060 only notified when someone assigned a lead by hand
--     (assign_enquiry). New leads from CSV import, the Meta webhook and the
--     New lead form are routed by assign_enquiry_owner() (round-robin), which
--     wrote no audit row and sent nothing.
--   * The notify step moves into app.notify_lead_assigned() and both paths
--     call it. Same rules as 060: assignee + active admins, never the person
--     who triggered it, one running-count row per assignee per IST day.
--   * assign_enquiry_owner() now also writes the 'enquiry.assigned' audit row
--     (detail.auto = true) — that row is what the daily count reads.
--   * assign_enquiry is 060's body with the notify block swapped for the
--     helper call; assign_enquiry_owner is copied verbatim from 054 plus the
--     log + notify block.
-- Idempotent.

create or replace function app.notify_lead_assigned(p_enquiry_id uuid, p_assignee uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.today_ist();
  v_n     int;
  v_who   text;
  v_lead  text;
begin
  -- ponytail: scans today's audit_log per assignment; add an index on
  -- (action, created_at) if big imports get slow
  select count(distinct a.entity_id) into v_n
    from audit_log a
    join enquiries e on e.id = a.entity_id and e.owner_profile_id = p_assignee
   where a.action = 'enquiry.assigned'
     and a.detail->>'to' = p_assignee::text
     and (a.created_at at time zone 'Asia/Kolkata')::date = v_today;
  select name into v_who from profiles where id = p_assignee;
  select name into v_lead from enquiries where id = p_enquiry_id;

  insert into notifications (recipient_id, kind, title, body, href, dedupe_key)
  select r.id,
         'lead_assigned',
         case when r.id = p_assignee
              then case when v_n = 1 then 'New lead assigned to you'
                        else v_n || ' new leads assigned to you' end
              else v_n || case when v_n = 1 then ' lead' else ' leads' end
                   || ' assigned to ' || v_who end,
         'Latest: ' || v_lead,
         case when v_n = 1 then '/leads/' || p_enquiry_id else '/leads' end,
         'lead_assigned:' || p_assignee || ':' || v_today
    from (select id from profiles where id = p_assignee and active
          union
          select id from profiles where active and role_key in ('super_admin','admin')) r
   where r.id is distinct from p_actor
  on conflict (recipient_id, dedupe_key) do update
    set title = excluded.title, body = excluded.body, href = excluded.href,
        read_at = null, created_at = now();
end;
$$;
revoke all on function app.notify_lead_assigned(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.assign_enquiry(p_enquiry_id uuid, p_assignee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me    uuid := app.current_profile_id();
  v_owner uuid;
begin
  if not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to assign leads';
  end if;
  if not exists (select 1 from profiles p
                  where p.id = p_assignee and p.active
                    and p.role_key in ('super_admin','admin','sales','ops')) then
    raise exception 'assignee is not active staff who work leads';
  end if;

  select owner_profile_id into v_owner from enquiries where id = p_enquiry_id for update;
  if not found then
    raise exception 'lead not found';
  end if;

  if not app.has_role(array['super_admin','admin','ops']) then
    -- sales: only themselves, only while nobody owns it
    if p_assignee is distinct from v_me then
      raise exception 'not permitted: sales may only assign leads to themselves';
    end if;
    if v_owner is not null then
      raise exception 'lead already assigned';
    end if;
  end if;

  if v_owner is not distinct from p_assignee then
    return;   -- no change, nothing to log
  end if;

  update enquiries set owner_profile_id = p_assignee where id = p_enquiry_id;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (v_me, 'enquiry.assigned', 'enquiries', p_enquiry_id,
          jsonb_build_object('from', v_owner, 'to', p_assignee));

  perform app.notify_lead_assigned(p_enquiry_id, p_assignee, v_me);
end;
$$;
revoke all on function public.assign_enquiry(uuid, uuid) from public, anon;
grant execute on function public.assign_enquiry(uuid, uuid) to authenticated;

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
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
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
     and not app.has_role(array['super_admin','admin','ops']) then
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

  -- 061: log + notify like a hand assignment (actor is null for the webhook)
  if v_owner is distinct from v_assignee then
    insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
    values (app.current_profile_id(), 'enquiry.assigned', 'enquiries', p_enquiry_id,
            jsonb_build_object('from', v_owner, 'to', v_assignee, 'auto', true));
    perform app.notify_lead_assigned(p_enquiry_id, v_assignee, app.current_profile_id());
  end if;
  return v_assignee;
end;
$$;
revoke all on function public.assign_enquiry_owner(uuid) from public, anon;
grant execute on function public.assign_enquiry_owner(uuid) to authenticated;
