-- Test for 049 trip P&L. Apply 049 first (in its own run), then run this whole
-- file in the Supabase SQL Editor. It ends with a deliberate ERROR that shows
-- the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  ops    uuid;
  mem    uuid;
  trip   uuid;
  bk1    uuid;
  bk2    uuid;
  vend   uuid;
  vpay   uuid;
  exp1   uuid;
  j      jsonb;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into ops   from profiles where active and role_key = 'ops'   limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer'; end if;

  insert into trips (name, start_date, status, created_by) values ('QA P&L trip', '2027-02-01', 'confirmed', admin) returning id into trip;
  -- a flight (revenue = total - gst; planned = fare) and a service (no planned cost)
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount, gst_amount, owner_profile_id, trip_id)
  values (mem, 'flight', 'QA flight', 10400, 8000, 2000, 400, admin, trip) returning id into bk1;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id, trip_id)
  values (mem, 'service', 'QA service', 3000, admin, trip) returning id into bk2;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id, trip_id, status)
  values (mem, 'service', 'QA cancelled', 99999, admin, trip, 'cancelled');
  insert into vendors (name, category, created_by) values ('QA Airline', 'airline', admin) returning id into vend;
  insert into vendor_payments (vendor_id, booking_id, amount, method, recorded_by) values (vend, bk1, 8000, 'bank', admin) returning id into vpay;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into trip_expenses (trip_id, category, vendor_id, vendor_payment_id, amount, recorded_by)
  values (trip, 'flights', vend, vpay, 8000, admin) returning id into exp1;
  insert into trip_expenses (trip_id, category, amount, recorded_by) values (trip, 'transport', 1500, admin);
  out := out || E'PASS  expenses recorded\n';
  begin
    insert into trip_expenses (trip_id, category, vendor_payment_id, amount, recorded_by) values (trip, 'flights', vpay, 8000, admin);
    out := out || E'FAIL  one vendor payment counted twice\n';
  exception when unique_violation then out := out || E'PASS  a vendor payment can be linked once\n'; end;
  begin
    insert into trip_expenses (trip_id, category, amount, recorded_by) values (trip, 'other', 1, gen_random_uuid());
    out := out || E'FAIL  expense recorded as someone else\n';
  exception when insufficient_privilege or foreign_key_violation then out := out || E'PASS  recorded_by must be the caller\n'; end;

  select pnl into j from trip_pnl(array[trip]);
  out := out || case when (j->>'revenue')::numeric = 13000 then 'PASS' else 'FAIL' end
             || format(E'  revenue net of GST, cancelled left out (%s)\n', j->>'revenue');
  out := out || case when (j->>'planned_cost')::numeric = 8000 and (j->>'planned_complete')::boolean = false then 'PASS' else 'FAIL' end
             || format(E'  planned = flight fare; service has none so planned is incomplete (%s, %s)\n', j->>'planned_cost', j->>'planned_complete');
  out := out || case when (j->>'actual_cost')::numeric = 9500 and (j->'by_category'->>'transport')::numeric = 1500 then 'PASS' else 'FAIL' end
             || format(E'  actual cost and by category (%s)\n', j->>'actual_cost');
  out := out || case when (j->>'actual_margin')::numeric = 3500 then 'PASS' else 'FAIL' end
             || format(E'  actual margin = revenue - actual (%s)\n', j->>'actual_margin');

  -- direct edits can't close or unlock
  begin
    update trips set closed_at = now() where id = trip;
    out := out || E'FAIL  trip closed by a direct edit\n';
  exception when raise_exception then out := out || E'PASS  closing only through close_trip_pnl\n'; end;

  j := close_trip_pnl(trip);
  select count(*) into n from trips where id = trip and status = 'completed' and closed_at is not null and closed_by = admin;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  close marks completed and stamps who\n';
  select count(*) into n from trip_pnl_snapshots where trip_id = trip and (pnl->>'actual_cost')::numeric = 9500;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  snapshot frozen\n';
  begin
    insert into trip_expenses (trip_id, category, amount, recorded_by) values (trip, 'other', 10, admin);
    out := out || E'FAIL  expense added to a closed trip\n';
  exception when raise_exception then out := out || E'PASS  closed trip refuses new expenses\n'; end;
  begin
    delete from trip_expenses where id = exp1;
    out := out || E'FAIL  expense deleted on a closed trip\n';
  exception when raise_exception then out := out || E'PASS  closed trip refuses deletes\n'; end;
  begin
    update trips set status = 'confirmed' where id = trip;
    out := out || E'FAIL  closed trip status edited directly\n';
  exception when raise_exception then out := out || E'PASS  closed trip status changes only by reopen\n'; end;
  begin
    update trips set closed_at = null where id = trip;
    out := out || E'FAIL  closed trip unlocked by a direct edit\n';
  exception when raise_exception then out := out || E'PASS  can''t unlock by a direct edit\n'; end;
  begin
    perform close_trip_pnl(trip);
    out := out || E'FAIL  closed twice\n';
  exception when raise_exception then out := out || E'PASS  can''t close twice\n'; end;

  perform reopen_trip_pnl(trip);
  select count(*) into n from trips where id = trip and closed_at is null and status = 'confirmed';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  admin reopens\n';
  select count(*) into n from trip_pnl_snapshots where trip_id = trip;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  reopen clears the snapshot\n';
  begin
    insert into trip_pnl_snapshots (trip_id, pnl) values (trip, '{}');
    out := out || E'FAIL  snapshot written directly\n';
  exception when insufficient_privilege then out := out || E'PASS  snapshots only from close\n'; end;
  reset role;

  -- sales: nothing
  if sales is null then
    out := out || E'SKIP  sales (no active sales user)\n';
  else
    perform close_trip_pnl(trip);  -- as owner: give sales a snapshot to (not) see
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from trip_expenses where trip_id = trip;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales sees no expenses\n';
    select count(*) into n from trip_pnl_snapshots;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales sees no P&L snapshot\n';
    begin
      perform trip_pnl(array[trip]);
      out := out || E'FAIL  sales read the P&L\n';
    exception when raise_exception then out := out || E'PASS  sales can''t compute the P&L\n'; end;
    begin
      insert into trip_expenses (trip_id, category, amount, recorded_by) values (trip, 'other', 1, sales);
      out := out || E'FAIL  sales recorded an expense\n';
    exception when insufficient_privilege or raise_exception then out := out || E'PASS  sales can''t record expenses\n'; end;
    reset role;
  end if;

  -- ops: can work it, can't reopen
  if ops is null then
    out := out || E'SKIP  ops (no active ops user)\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from trip_pnl(array[trip]);
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  ops reads the P&L\n';
    begin
      perform reopen_trip_pnl(trip);
      out := out || E'FAIL  ops reopened a trip\n';
    exception when raise_exception then out := out || E'PASS  only admins reopen\n'; end;
    reset role;
  end if;

  set local role anon;
  begin
    perform trip_pnl(array[trip]);
    out := out || E'FAIL  anon read the P&L\n';
  exception when insufficient_privilege or raise_exception then out := out || E'PASS  anon can''t read the P&L\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
