-- 048: M9 task board support (Sprint 3 Day 29).
--   * Overdue pre-trip tasks notify: notifications.kind gains 'task_overdue';
--     sync_task_notifications() (run when the bell loads, like 045's payment
--     sync) notifies the assignee — else the trip's creator — plus admins,
--     once per task per due date. Open tasks on live trips only.
--   * WhatsApp text: task_templates.whatsapp_text (optional message with
--     {first_name}, {trip}, {date} placeholders), copied onto the task at
--     generate time so later template edits don't rewrite old checklists.
--     Seeded for the three customer-facing starter tasks.
-- Idempotent.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('proposal_viewed','proposal_accepted','proposal_declined','payment_due','task_overdue'));

alter table public.task_templates add column if not exists whatsapp_text text
  check (whatsapp_text is null or length(whatsapp_text) <= 1000);
alter table public.pre_trip_tasks add column if not exists whatsapp_text text
  check (whatsapp_text is null or length(whatsapp_text) <= 1000);

update public.task_templates set whatsapp_text = v.msg
  from (values
    ('Final itinerary sent to customer',
     'Hi {first_name}, here is the final day-by-day plan for {trip}, starting {date}. Do let us know if anything needs a change. — TripToniq'),
    ('Vouchers and tickets shared',
     'Hi {first_name}, your vouchers and tickets for {trip} ({date}) are attached. Please keep them handy while travelling. — TripToniq'),
    ('Pre-departure call / WhatsApp',
     'Hi {first_name}, all set for {trip} on {date}! Is there anything we can help with before you leave? Wishing you a great trip. — TripToniq')
  ) as v(title, msg)
 where task_templates.title = v.title and task_templates.whatsapp_text is null;

-- generate copies whatsapp_text too (otherwise unchanged from 047)
create or replace function public.generate_trip_checklist(p_trip_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  t trips;
  n integer;
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    raise exception 'not permitted';
  end if;
  select * into t from trips where id = p_trip_id;
  if not found then raise exception 'trip not found'; end if;
  if t.status in ('cancelled','completed') then raise exception 'trip is %', t.status; end if;
  if t.start_date is null then raise exception 'set the trip start date first'; end if;

  insert into pre_trip_tasks (trip_id, template_id, title, details, due_date, whatsapp_text)
  select t.id, tt.id, tt.title, tt.details, t.start_date - tt.days_before, tt.whatsapp_text
    from task_templates tt
   where tt.active
     and (tt.applies_to = 'all'
          or (tt.applies_to = 'international' and t.international)
          or (tt.applies_to = 'domestic' and not t.international))
   order by tt.days_before desc, tt.position
  on conflict (trip_id, template_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.generate_trip_checklist(uuid) from public, anon;
grant execute on function public.generate_trip_checklist(uuid) to authenticated;

-- ------------------------------------------------------------
-- Overdue tasks → notifications. Tasks are visible to every role that works
-- trips (047), so any of them loading the bell syncs for everyone.
-- ------------------------------------------------------------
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
    select k.id, k.title, k.due_date, k.trip_id, coalesce(k.assignee_id, t.created_by) as owner, t.name as trip
      from pre_trip_tasks k
      join trips t on t.id = k.trip_id
     where k.status = 'open'
       and k.due_date < v_today
       and t.status in ('planning','confirmed')
  loop
    perform app.notify(
      r.owner,
      'task_overdue',
      r.title || ' overdue',
      r.trip || ' · was due ' || to_char(r.due_date, 'DD Mon YYYY'),
      '/trips/' || r.trip_id,
      'task:' || r.id || ':' || r.due_date);
  end loop;
end;
$$;
revoke all on function public.sync_task_notifications() from public, anon;
grant execute on function public.sync_task_notifications() to authenticated;
