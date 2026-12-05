-- 062: a read "lead assigned" notification stays read.
--   * 060/061 kept one row per recipient per assignee per IST day and set it
--     back to unread on every new assignment, so after "Mark all read" the
--     same row came straight back unread — it looked like the button failed.
--   * Now: an assignment updates the recipient's UNREAD row for that assignee
--     today if there is one; otherwise it starts a new unread row. Read rows
--     are never touched.
--   * The count is the leads assigned since that recipient last read one of
--     these rows for this assignee today (start of the IST day if never), so a
--     fresh row starts again at "New lead assigned to you".
--   * Same audience as 060: assignee + active admins, never the actor.
--   * Only app.notify_lead_assigned() changes; both callers (061) are untouched.
-- Idempotent.

create or replace function app.notify_lead_assigned(p_enquiry_id uuid, p_assignee uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.today_ist();
  v_start timestamptz := v_today::timestamp at time zone 'Asia/Kolkata';
  v_base  text := 'lead_assigned:' || p_assignee || ':' || v_today;
  v_who   text;
  v_lead  text;
  v_since timestamptz;
  v_n     int;
  v_title text;
  r       record;
begin
  select name into v_who from profiles where id = p_assignee;
  select name into v_lead from enquiries where id = p_enquiry_id;

  for r in select id from profiles where id = p_assignee and active
           union
           select id from profiles where active and role_key in ('super_admin','admin')
  loop
    continue when r.id is not distinct from p_actor;

    select max(read_at) into v_since
      from notifications
     where recipient_id = r.id and kind = 'lead_assigned'
       and left(dedupe_key, length(v_base)) = v_base and read_at is not null;

    -- ponytail: scans today's audit_log per recipient; add an index on
    -- (action, created_at) if big imports get slow
    select count(distinct a.entity_id) into v_n
      from audit_log a
      join enquiries e on e.id = a.entity_id and e.owner_profile_id = p_assignee
     where a.action = 'enquiry.assigned'
       and a.detail->>'to' = p_assignee::text
       and a.created_at > coalesce(v_since, v_start);
    v_n := greatest(v_n, 1);

    v_title := case when r.id = p_assignee
                    then case when v_n = 1 then 'New lead assigned to you'
                              else v_n || ' new leads assigned to you' end
                    else v_n || case when v_n = 1 then ' lead' else ' leads' end
                         || ' assigned to ' || v_who end;

    update notifications
       set title = v_title, body = 'Latest: ' || v_lead,
           href = case when v_n = 1 then '/leads/' || p_enquiry_id else '/leads' end,
           created_at = now()
     where recipient_id = r.id and kind = 'lead_assigned'
       and left(dedupe_key, length(v_base)) = v_base and read_at is null;

    if not found then
      insert into notifications (recipient_id, kind, title, body, href, dedupe_key)
      values (r.id, 'lead_assigned', v_title, 'Latest: ' || v_lead,
              case when v_n = 1 then '/leads/' || p_enquiry_id else '/leads' end,
              v_base || ':' || to_char(clock_timestamp(), 'HH24MISSUS'));
    end if;
  end loop;
end;
$$;
revoke all on function app.notify_lead_assigned(uuid, uuid, uuid) from public, anon, authenticated;
