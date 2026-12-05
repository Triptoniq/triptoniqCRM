-- Test for 063 task-assigned notifications. Apply 063 first, then run this
-- whole file in the Supabase SQL Editor. It ends with a deliberate ERROR that
-- shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out   text := E'TEST RESULTS (everything rolled back)\n';
  admin uuid;
  other uuid;
  trip  uuid;
  one   uuid;
  base  int;
  n     int;
  t     text;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into other from profiles where active and id <> admin and role_key <> 'hr' limit 1;
  if admin is null or other is null then raise exception 'needs an active admin and one more active person'; end if;
  insert into trips (name, start_date, created_by) values ('T063 trip', public.today_ist() + 20, admin) returning id into trip;
  select count(*) into base from notifications where recipient_id = other and kind = 'task_assigned';

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 1. a new task given to someone else
  insert into pre_trip_tasks (trip_id, title, assignee_id) values (trip, 'T063 one', other) returning id into one;
  reset role;
  select count(*) - base into n from notifications where recipient_id = other and kind = 'task_assigned';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || format(E'  new task notifies the assignee (%s)\n', n);

  -- 2. an edit that doesn't change the assignee
  set local role authenticated;
  update pre_trip_tasks set due_date = public.today_ist() + 5 where id = one;
  reset role;
  select count(*) - base into n from notifications where recipient_id = other and kind = 'task_assigned';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || format(E'  other edits notify nobody (%s)\n', n);

  -- 3. three tasks assigned in one save
  set local role authenticated;
  insert into pre_trip_tasks (trip_id, title) values (trip, 'T063 a'), (trip, 'T063 b'), (trip, 'T063 c');
  update pre_trip_tasks set assignee_id = other where trip_id = trip and assignee_id is null;
  reset role;
  select count(*) - base into n from notifications where recipient_id = other and kind = 'task_assigned';
  select count(*)::text into t from notifications
   where recipient_id = other and kind = 'task_assigned' and title = '3 new tasks assigned to you' and body = 'T063 a and 2 more';
  out := out || case when n = 2 and t <> '0' then 'PASS' else 'FAIL' end || format(E'  three at once = one notification (%s)\n', n);

  -- 4. taking a task yourself
  select count(*) into base from notifications where recipient_id = admin and kind = 'task_assigned';
  set local role authenticated;
  update pre_trip_tasks set assignee_id = admin where id = one;
  reset role;
  select count(*) - base into n from notifications where recipient_id = admin and kind = 'task_assigned';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || format(E'  assigning yourself notifies nobody (%s)\n', n);

  raise exception '%', out;
end;
$$;
