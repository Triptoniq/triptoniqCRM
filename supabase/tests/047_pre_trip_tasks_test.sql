-- Test for 047 pre-trip tasks. Apply 047 first (in its own run), then run
-- this whole file in the Supabase SQL Editor. It ends with a deliberate ERROR
-- that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  hr     uuid;
  intl   uuid;
  dom    uuid;
  nodate uuid;
  task   uuid;
  oneoff uuid;
  n      int;
  r      record;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into hr    from profiles where active and role_key = 'hr'    limit 1;
  if admin is null then raise exception 'needs an active admin'; end if;

  select count(*) into n from task_templates where active;
  out := out || case when n >= 8 then 'PASS' else 'FAIL' end || format(E'  starter templates seeded (%s active)\n', n);

  insert into trips (name, international, start_date, end_date, created_by) values ('QA Dubai', true, '2027-01-20', '2027-01-25', admin) returning id into intl;
  insert into trips (name, international, start_date, created_by) values ('QA Goa', false, '2027-01-20', admin) returning id into dom;
  insert into trips (name, created_by) values ('QA undated', admin) returning id into nodate;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  n := generate_trip_checklist(intl);
  out := out || case when n = (select count(*) from task_templates where active and applies_to in ('all','international')) then 'PASS' else 'FAIL' end
             || format(E'  international trip gets all + international tasks (%s)\n', n);
  n := generate_trip_checklist(intl);
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  generating again adds nothing\n';
  n := generate_trip_checklist(dom);
  out := out || case when n = (select count(*) from task_templates where active and applies_to in ('all','domestic')) then 'PASS' else 'FAIL' end
             || format(E'  domestic trip gets no international tasks (%s)\n', n);

  select due_date into r from pre_trip_tasks where trip_id = intl and title = 'Collect passport copies';
  out := out || case when r.due_date = date '2027-01-20' - 45 then 'PASS' else 'FAIL' end
             || format(E'  due date = start - days before (%s)\n', r.due_date);

  begin
    perform generate_trip_checklist(nodate);
    out := out || E'FAIL  trip without a start date generated\n';
  exception when raise_exception then out := out || E'PASS  needs a start date\n'; end;

  -- done / reopen stamps
  select id into task from pre_trip_tasks where trip_id = intl limit 1;
  update pre_trip_tasks set status = 'done', done_by = gen_random_uuid(), done_at = '2000-01-01' where id = task;
  select done_by, done_at into r from pre_trip_tasks where id = task;
  out := out || case when r.done_by = admin and r.done_at > now() - interval '1 minute' then 'PASS' else 'FAIL' end
             || E'  done stamps the caller and now (client values ignored)\n';
  update pre_trip_tasks set status = 'open' where id = task;
  select done_by, done_at into r from pre_trip_tasks where id = task;
  out := out || case when r.done_by is null and r.done_at is null then 'PASS' else 'FAIL' end || E'  reopening clears the stamp\n';

  -- one-off vs template tasks
  insert into pre_trip_tasks (trip_id, title, due_date) values (intl, 'QA one-off', '2027-01-10') returning id into oneoff;
  out := out || E'PASS  one-off task added\n';
  begin
    insert into pre_trip_tasks (trip_id, template_id, title) values (dom, (select id from task_templates limit 1 offset 7), 'forged');
    out := out || E'FAIL  task with a template inserted directly\n';
  exception when insufficient_privilege or unique_violation then out := out || E'PASS  template tasks only come from generate\n'; end;
  with x as (delete from pre_trip_tasks where id = task returning 1) select count(*) into n from x;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  template task can''t be deleted (skip it instead)\n';
  with x as (delete from pre_trip_tasks where id = oneoff returning 1) select count(*) into n from x;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  one-off task can be deleted\n';
  begin
    update pre_trip_tasks set trip_id = dom where id = task;
    out := out || E'FAIL  task moved to another trip\n';
  exception when raise_exception or unique_violation then out := out || E'PASS  task can''t move to another trip\n'; end;
  reset role;

  -- closed trips
  update trips set status = 'cancelled' where id = dom;
  set local role authenticated;
  begin
    perform generate_trip_checklist(dom);
    out := out || E'FAIL  cancelled trip generated\n';
  exception when raise_exception then out := out || E'PASS  cancelled trip refused\n'; end;
  reset role;

  -- roles
  if sales is null then
    out := out || E'SKIP  sales (no active sales user)\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from pre_trip_tasks where trip_id = intl;
    out := out || case when n > 0 then 'PASS' else 'FAIL' end || E'  sales sees trip tasks\n';
    with x as (update pre_trip_tasks set status = 'done' where trip_id = intl returning 1) select count(*) into n from x;
    out := out || case when n > 0 then 'PASS' else 'FAIL' end || E'  sales can tick tasks\n';
    with x as (update task_templates set days_before = 99 returning 1) select count(*) into n from x;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales can''t edit templates\n';
    reset role;
  end if;

  if hr is null then
    out := out || E'SKIP  hr (no active hr user)\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', hr, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from pre_trip_tasks;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  hr sees no tasks\n';
    begin
      perform generate_trip_checklist(intl);
      out := out || E'FAIL  hr generated a checklist\n';
    exception when raise_exception then out := out || E'PASS  hr can''t generate\n'; end;
    reset role;
  end if;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from pre_trip_tasks;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon sees no tasks\n';
  exception when insufficient_privilege then out := out || E'PASS  anon denied tasks\n'; end;
  begin
    select count(*) into n from task_templates;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon sees no templates\n';
  exception when insufficient_privilege then out := out || E'PASS  anon denied templates\n'; end;
  begin
    perform generate_trip_checklist(intl);
    out := out || E'FAIL  anon generated a checklist\n';
  exception when insufficient_privilege or raise_exception then out := out || E'PASS  anon can''t generate\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
