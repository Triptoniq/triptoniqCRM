-- 063: "task assigned" notifications.
--   * Giving someone an open task on a live trip notifies them at once (until
--     now they only heard when it was overdue, 048). Covers the Tasks tab and
--     the trip checklist, new tasks and reassigned ones.
--   * One notification per person per save: assigning five tasks together
--     says "5 new tasks assigned to you". Assigning yourself says nothing.
--   * Statement triggers, because the app saves one UPDATE per assignee.
-- Idempotent.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('proposal_viewed','proposal_accepted','proposal_declined','payment_due',
                  'task_overdue','follow_up_due','lead_assigned','task_assigned'));

create or replace function public.notify_task_assigned()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me  uuid := app.current_profile_id();
  v_ids uuid[];
begin
  if tg_op = 'INSERT' then
    select array_agg(n.id) into v_ids from new_tasks n where n.assignee_id is not null;
  else
    select array_agg(n.id) into v_ids
      from new_tasks n join old_tasks o on o.id = n.id
     where n.assignee_id is not null and n.assignee_id is distinct from o.assignee_id;
  end if;
  if v_ids is null then return null; end if;

  insert into notifications (recipient_id, kind, title, body, href, dedupe_key)
  select k.assignee_id,
         'task_assigned',
         case when count(*) = 1 then 'New task assigned to you'
              else count(*) || ' new tasks assigned to you' end,
         case when count(*) = 1 then min(k.title) || ' · ' || min(t.name)
              else min(k.title) || ' and ' || (count(*) - 1) || ' more' end,
         '/tasks?view=mine',
         'task_assigned:' || gen_random_uuid()
    from pre_trip_tasks k
    join trips t on t.id = k.trip_id and t.status in ('planning','confirmed')
    join profiles p on p.id = k.assignee_id and p.active
   where k.id = any (v_ids)
     and k.status = 'open'
     and k.assignee_id is distinct from v_me
   group by k.assignee_id;
  return null;
end;
$$;
revoke all on function public.notify_task_assigned() from public, anon, authenticated;

drop trigger if exists trg_task_assigned_insert on public.pre_trip_tasks;
create trigger trg_task_assigned_insert
  after insert on public.pre_trip_tasks
  referencing new table as new_tasks
  for each statement execute function public.notify_task_assigned();

drop trigger if exists trg_task_assigned_update on public.pre_trip_tasks;
create trigger trg_task_assigned_update
  after update on public.pre_trip_tasks
  referencing old table as old_tasks new table as new_tasks
  for each statement execute function public.notify_task_assigned();
