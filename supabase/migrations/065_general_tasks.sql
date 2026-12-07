-- 065: tasks without a trip — sales to-dos, optionally on a lead.
--   * pre_trip_tasks.trip_id becomes optional; enquiry_id links a task to a
--     lead (deleted with the lead). Trip checklists work exactly as before.
--   * Who sees a task: admins all; ops and sales every trip task (as 047)
--     plus the tasks given to them or that they created.
--   * 063 "task assigned" and 051 "task overdue" notifications now cover
--     tasks without a trip too (they inner-joined trips).
-- Idempotent.

alter table public.pre_trip_tasks alter column trip_id drop not null;
alter table public.pre_trip_tasks
  add column if not exists enquiry_id uuid references public.enquiries(id) on delete cascade;
create index if not exists idx_pre_trip_tasks_enquiry
  on public.pre_trip_tasks (enquiry_id) where enquiry_id is not null;

drop policy if exists pre_trip_tasks_select on public.pre_trip_tasks;
create policy pre_trip_tasks_select on public.pre_trip_tasks for select
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['ops','sales'])
             and (trip_id is not null
                  or assignee_id = app.current_profile_id()
                  or created_by = app.current_profile_id())));

-- a lead task only on a lead the writer can see (enquiries RLS applies inside)
drop policy if exists pre_trip_tasks_insert on public.pre_trip_tasks;
create policy pre_trip_tasks_insert on public.pre_trip_tasks for insert
  with check (app.has_role(array['super_admin','admin','ops','sales'])
              and template_id is null
              and (enquiry_id is null
                   or exists (select 1 from public.enquiries e where e.id = enquiry_id)));

-- handing a task on is allowed, so the new row need not stay visible
drop policy if exists pre_trip_tasks_update on public.pre_trip_tasks;
create policy pre_trip_tasks_update on public.pre_trip_tasks for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['ops','sales'])
             and (trip_id is not null
                  or assignee_id = app.current_profile_id()
                  or created_by = app.current_profile_id())))
  with check (app.has_role(array['super_admin','admin','ops','sales']));

drop policy if exists pre_trip_tasks_delete on public.pre_trip_tasks;
create policy pre_trip_tasks_delete on public.pre_trip_tasks for delete
  using (template_id is null
         and (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['ops','sales'])
                  and (trip_id is not null
                       or assignee_id = app.current_profile_id()
                       or created_by = app.current_profile_id()))));

-- 063's body; trips now a left join, the lead's name when there is no trip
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
         case when count(*) = 1 then min(k.title) || coalesce(' · ' || min(coalesce(t.name, e.name)), '')
              else min(k.title) || ' and ' || (count(*) - 1) || ' more' end,
         '/tasks?view=mine',
         'task_assigned:' || gen_random_uuid()
    from pre_trip_tasks k
    left join trips t on t.id = k.trip_id
    left join enquiries e on e.id = k.enquiry_id
    join profiles p on p.id = k.assignee_id and p.active
   where k.id = any (v_ids)
     and k.status = 'open'
     and (k.trip_id is null or t.status in ('planning','confirmed'))
     and k.assignee_id is distinct from v_me
   group by k.assignee_id;
  return null;
end;
$$;
revoke all on function public.notify_task_assigned() from public, anon, authenticated;

-- 051's body; same changes. Unassigned task without a trip → its creator.
create or replace function public.sync_task_notifications()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    return;   -- hr: nothing to sync, and the bell must still load
  end if;
  for r in
    select k.id, k.title, k.due_date, k.trip_id, k.enquiry_id,
           coalesce(k.assignee_id, t.created_by, k.created_by) as owner,
           coalesce(t.name, e.name, 'Task') as what
      from pre_trip_tasks k
      left join trips t on t.id = k.trip_id
      left join enquiries e on e.id = k.enquiry_id
     where k.status = 'open'
       and k.due_date < v_today
       and (k.trip_id is null or t.status in ('planning','confirmed'))
       and coalesce(k.assignee_id, t.created_by, k.created_by) is not null
       and not exists (select 1 from notifications n
                        where n.dedupe_key = 'task:' || k.id || ':' || k.due_date
                          and n.recipient_id = coalesce(k.assignee_id, t.created_by, k.created_by))
  loop
    perform app.notify(
      r.owner,
      'task_overdue',
      r.title || ' overdue',
      r.what || ' · was due ' || to_char(r.due_date, 'DD Mon YYYY'),
      case when r.trip_id is not null then '/trips/' || r.trip_id
           when r.enquiry_id is not null then '/leads/' || r.enquiry_id
           else '/tasks?view=mine' end,
      'task:' || r.id || ':' || r.due_date);
  end loop;
end;
$$;
revoke all on function public.sync_task_notifications() from public, anon;
grant execute on function public.sync_task_notifications() to authenticated;
