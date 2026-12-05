-- Test for 041 vendor rate cards. Apply 041 first (in its own run), then run
-- this whole file in the Supabase SQL Editor. It ends with a deliberate ERROR
-- that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  v      uuid;
  n      int;
begin
  select id into admin from profiles  where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  if admin is null then raise exception 'needs an active admin'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into vendors (name, category) values ('QA Rate Hotel', 'hotel') returning id into v;
  insert into vendor_rate_cards (vendor_id, item, unit, rate, valid_from, valid_to)
  values (v, 'Deluxe room, breakfast', 'per_night', 6500, '2026-10-01', '2027-03-31');
  out := out || E'PASS  admin adds a seasonal rate card\n';

  begin
    insert into vendor_rate_cards (vendor_id, item, unit, rate) values (v, 'QA bad unit', 'per_hour', 100);
    out := out || E'FAIL  unknown unit accepted\n';
  exception when check_violation then out := out || E'PASS  unknown unit refused\n'; end;

  begin
    insert into vendor_rate_cards (vendor_id, item, unit, rate) values (v, 'QA zero', 'per_trip', 0);
    out := out || E'FAIL  zero rate accepted\n';
  exception when check_violation then out := out || E'PASS  zero rate refused\n'; end;

  begin
    insert into vendor_rate_cards (vendor_id, item, unit, rate, valid_from, valid_to)
    values (v, 'QA backwards', 'per_trip', 100, '2027-01-01', '2026-01-01');
    out := out || E'FAIL  valid_to before valid_from accepted\n';
  exception when check_violation then out := out || E'PASS  backwards season refused\n'; end;

  delete from vendor_rate_cards where vendor_id = v and item = 'Deluxe room, breakfast';
  get diagnostics n = row_count;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  admin can delete a rate card\n';
  insert into vendor_rate_cards (vendor_id, item, unit, rate) values (v, 'Sedan, full day', 'per_vehicle_day', 3500);
  reset role;

  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from vendor_rate_cards where vendor_id = v;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  sales can read rate cards\n';
    begin
      insert into vendor_rate_cards (vendor_id, item, unit, rate) values (v, 'QA sales', 'per_trip', 1);
      out := out || E'FAIL  sales added a rate card\n';
    exception when insufficient_privilege then out := out || E'PASS  sales cannot add rate cards\n'; end;
    reset role;
  else out := out || E'SKIP  no active sales profile\n'; end if;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from vendor_rate_cards;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon reads no rate cards\n';
  exception when insufficient_privilege then out := out || E'PASS  anon reads no rate cards (denied)\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
