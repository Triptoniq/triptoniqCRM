-- 056: assign a lead by hand (founder 2026-10-21).
--   * Sales: "Assign to me" on an UNASSIGNED lead only. A lead someone already
--     owns can't be taken, and sales can't hand a lead to someone else here.
--   * Super admin, admin, ops: assign or reassign any lead to any active
--     super_admin / admin / sales / ops person (not hr: they don't work leads).
--   * Visibility unchanged (sales: own + unassigned, 003).
--   * Every change is written to audit_log (old and new owner).
-- SECURITY DEFINER because the sales case can't pass enquiries_update RLS
-- (sales may only update leads they already own). Idempotent.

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
end;
$$;
revoke all on function public.assign_enquiry(uuid, uuid) from public, anon;
grant execute on function public.assign_enquiry(uuid, uuid) to authenticated;
