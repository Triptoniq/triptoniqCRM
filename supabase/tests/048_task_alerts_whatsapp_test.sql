-- Test for 048 task alerts + WhatsApp text. Apply 047 and 048 first, then run
-- this whole file in the Supabase SQL Editor. It ends with a deliberate ERROR
-- that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  other  uuid;
  live   uuid;
  dead   uuid;
  late   uuid;
  done   uuid;
  future uuid;
  gone   uuid;
  n      int;
  today  date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into other from profiles where active and id <> admin and role_key in ('ops','sales') limit 1;
  if admin is null then raise exception 'needs an active admin'; end if;

  select count(*) into n from task_templates where whatsapp_text is not null;
  out := out || case when n >= 3 then 'PASS' else 'FAIL' end || format(E'  WhatsApp text on customer-facing templates (%s)\n', n);

  insert into trips (name, start_date, created_by) values ('QA live', today + 20, admin) returning id into live;
  insert into trips (name, start_date, created_by) values ('QA dead', today + 20, admin) returning id into dead;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform generate_trip_checklist(live);
  select count(*) into n from pre_trip_tasks where trip_id = live and whatsapp_text like 'Hi {first_name}%';
  out := out || case when n >= 3 then 'PASS' else 'FAIL' end || format(E'  generate copies WhatsApp text onto tasks (%s)\n', n);

  insert into pre_trip_tasks (trip_id, title, due_date, assignee_id) values (live, 'QA late', today - 2, other) returning id into late;
  insert into pre_trip_tasks (trip_id, title, due_date) values (live, 'QA done', today - 2) returning id into done;
  update pre_trip_tasks set status = 'done' where id = done;
  insert into pre_trip_tasks (trip_id, title, due_date) values (live, 'QA future', today + 5) returning id into future;
  insert into pre_trip_tasks (trip_id, title, due_date) values (dead, 'QA on cancelled', today - 2) returning id into gone;
  reset role;
  update trips set status = 'cancelled' where id = dead;

  set local role authenticated;
  perform sync_task_notifications();
  perform sync_task_notifications();   -- second run adds nothing
  reset role;

  select count(*) into n from notifications where dedupe_key = 'task:' || late || ':' || (today - 2) and recipient_id = admin;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  overdue task notifies admins, once\n';
  if other is null then
    out := out || E'SKIP  assignee notified (no active ops/sales user)\n';
  else
    select count(*) into n from notifications where dedupe_key = 'task:' || late || ':' || (today - 2) and recipient_id = other;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  ...and the assignee\n';
  end if;
  select count(*) into n from notifications where dedupe_key like 'task:' || done || ':%';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  done task not notified\n';
  select count(*) into n from notifications where dedupe_key like 'task:' || future || ':%';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  task not yet due not notified\n';
  select count(*) into n from notifications where dedupe_key like 'task:' || gone || ':%';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  task on a cancelled trip not notified\n';
  select count(*) into n from notifications where kind = 'task_overdue' and href = '/trips/' || live;
  out := out || case when n >= 1 then 'PASS' else 'FAIL' end || E'  notification links to the trip\n';

  set local role anon;
  begin
    perform sync_task_notifications();
    out := out || E'FAIL  anon ran the task sync\n';
  exception when insufficient_privilege then out := out || E'PASS  anon can''t run the task sync\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
