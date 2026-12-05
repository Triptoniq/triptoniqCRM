-- Test for 044 flight details + reminders. Apply 044 first (in its own run),
-- then run this whole file in the Supabase SQL Editor. It ends with a
-- deliberate ERROR that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  mem    uuid;
  bk     uuid;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer'; end if;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'flight', 'QA DEL-DXB', 30000, admin) returning id into bk;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into booking_flight_segments (booking_id, airline, flight_no, from_airport, to_airport, depart_date, depart_time, arrive_time, pnr, baggage)
  values (bk, 'IndiGo', '6E 1407', 'DEL', 'DXB', '2026-12-10', '04:35', '06:50', 'ABC123', '30 kg + 7 kg cabin');
  out := out || E'PASS  sector with PNR, times and baggage saved\n';

  begin
    insert into booking_flight_segments (booking_id, from_airport, to_airport, depart_time) values (bk, 'DEL', 'DXB', '25:00');
    out := out || E'FAIL  impossible time accepted\n';
  exception when check_violation then out := out || E'PASS  impossible time refused\n'; end;
  begin
    insert into booking_flight_segments (booking_id, from_airport, to_airport, pnr) values (bk, 'DEL', 'DXB', 'ab');
    out := out || E'FAIL  malformed PNR accepted\n';
  exception when check_violation then out := out || E'PASS  malformed PNR refused\n'; end;
  begin
    insert into booking_flight_segments (booking_id, from_airport, to_airport) values (bk, 'Delhi', 'DXB');
    out := out || E'FAIL  non-IATA airport accepted\n';
  exception when check_violation then out := out || E'PASS  airport must be a 3-letter code\n'; end;

  insert into booking_passengers (booking_id, full_name, ticket_no, seat) values (bk, 'QA Passenger', '0982345678901', '12A');
  out := out || E'PASS  passenger saved\n';

  insert into payment_reminders (booking_id, amount, sent_by) values (bk, 10000, admin);
  out := out || E'PASS  reminder logged\n';
  begin
    insert into payment_reminders (booking_id, amount, sent_by) values (bk, 10000, coalesce(sales, gen_random_uuid()));
    out := out || E'FAIL  reminder logged in someone else''s name\n';
  exception when others then out := out || E'PASS  reminder can''t be logged as someone else\n'; end;
  begin
    delete from payment_reminders where booking_id = bk;
    out := out || E'FAIL  reminder deleted\n';
  exception when insufficient_privilege then out := out || E'PASS  reminders can''t be deleted\n'; end;
  reset role;

  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from booking_flight_segments where booking_id = bk;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales can''t see another owner''s flight details\n';
    reset role;
  else out := out || E'SKIP  no active sales profile\n'; end if;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from booking_passengers;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon reads no passengers\n';
  exception when insufficient_privilege then out := out || E'PASS  anon reads no passengers (denied)\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
