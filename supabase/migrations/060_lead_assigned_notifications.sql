-- 060: "lead assigned" notifications with a running count.
--   * assign_enquiry() (056) now notifies the assignee and every active admin
--     (same audience as 045's notify()). The person who did the assigning is
--     left out, so assigning a lead to yourself notifies nobody but admins.
--   * One row per recipient per assignee per IST day: each new assignment
--     updates it ("5 new leads assigned to you"), marks it unread and moves it
--     to the top, instead of five separate bells.
--   * The count is the leads assigned to that person today (audit_log,
--     'enquiry.assigned') that they still own.
--   * assign_enquiry is copied verbatim from 056; only the notify block is new.
-- Idempotent.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('proposal_viewed','proposal_accepted','proposal_declined','payment_due',
                  'task_overdue','follow_up_due','lead_assigned'));

create or replace function public.assign_enquiry(p_enquiry_id uuid, p_assignee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me    uuid := app.current_profile_id();
  v_owner uuid;
  v_today date := public.today_ist();
  v_n     int;
  v_who   text;
  v_lead  text;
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

  -- 060: notify the assignee + admins, one running-count row per day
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
   where r.id is distinct from v_me
  on conflict (recipient_id, dedupe_key) do update
    set title = excluded.title, body = excluded.body, href = excluded.href,
        read_at = null, created_at = now();
end;
$$;
revoke all on function public.assign_enquiry(uuid, uuid) from public, anon;
grant execute on function public.assign_enquiry(uuid, uuid) to authenticated;
