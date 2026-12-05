-- Test for 042 trips. Apply 042 first (in its own run), then run this whole
-- file in the Supabase SQL Editor. It ends with a deliberate ERROR that shows
-- the results AND rolls everything back. Roles with no active profile SKIP.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  mem    uuid;
  bk     uuid;
  t      uuid;
  t2     uuid;
  tr     uuid;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer'; end if;

  insert into bookings (member_id, type, description, total_amount, owner_profile_id, travel_start, travel_end)
  values (mem, 'tour', 'QA Goa trip booking', 1000, admin, '2026-12-01', '2026-12-05') returning id into bk;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 1. create trip from booking: dates copied, booking linked, double click returns the same trip
  t := create_trip_from_booking(bk);
  select count(*) into n from trips where id = t and start_date = '2026-12-01' and end_date = '2026-12-05' and kind = 'custom';
  out := out || case when n = 1 and create_trip_from_booking(bk) = t
                      and (select trip_id from bookings where id = bk) = t
                     then 'PASS' else 'FAIL' end || E'  trip from booking (dates, link, double click)\n';

  -- 2. fixed departure needs a capacity
  begin
    insert into trips (name, kind) values ('QA Fixed no seats', 'fixed');
    out := out || E'FAIL  fixed departure without capacity accepted\n';
  exception when check_violation then out := out || E'PASS  fixed departure needs capacity\n'; end;

  -- 3. capacity: 2 seats, third traveller refused, capacity can't shrink below 2
  insert into trips (name, kind, capacity, international) values ('QA Fixed Dubai', 'fixed', 2, true) returning id into t2;
  insert into trip_travellers (trip_id, full_name) values (t2, 'QA One'), (t2, 'QA Two');
  begin
    insert into trip_travellers (trip_id, full_name) values (t2, 'QA Three');
    out := out || E'FAIL  third traveller on a 2-seat trip accepted\n';
  exception when others then out := out || E'PASS  full trip refused: ' || sqlerrm || E'\n'; end;
  begin
    update trips set capacity = 1 where id = t2;
    out := out || E'FAIL  capacity shrunk below travellers\n';
  exception when others then out := out || E'PASS  capacity can''t shrink below travellers\n'; end;

  -- 4. documents: passport format, deleted with the traveller
  select id into tr from trip_travellers where trip_id = t2 and full_name = 'QA One';
  begin
    insert into trip_traveller_documents (traveller_id, passport_no) values (tr, 'bad no!');
    out := out || E'FAIL  malformed passport number accepted\n';
  exception when check_violation then out := out || E'PASS  malformed passport number refused\n'; end;
  insert into trip_traveller_documents (traveller_id, date_of_birth, passport_no, passport_expiry)
  values (tr, '1990-05-01', 'Z1234567', '2030-01-01');
  delete from trip_travellers where id = tr;
  select count(*) into n from trip_traveller_documents where traveller_id = tr;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  documents deleted with the traveller\n';

  -- 5. itinerary item
  insert into itinerary_items (trip_id, day_no, kind, title) values (t, 1, 'stay', 'QA check-in');
  out := out || E'PASS  itinerary item added\n';

  -- 6. no hard delete of trips; no direct booking update
  begin
    delete from trips where id = t2;
    out := out || E'FAIL  hard delete of a trip allowed\n';
  exception when insufficient_privilege then out := out || E'PASS  trips can''t be hard-deleted\n'; end;
  begin
    update bookings set trip_id = t2 where id = bk;
    out := out || E'FAIL  direct booking update allowed\n';
  exception when insufficient_privilege then out := out || E'PASS  booking links only via the function\n'; end;

  -- 7. unlink and relink through the function
  perform link_booking_to_trip(bk, null);
  perform link_booking_to_trip(bk, t2);
  out := out || case when (select trip_id from bookings where id = bk) = t2 then 'PASS' else 'FAIL' end
             || E'  link_booking_to_trip relinks\n';
  reset role;

  -- 8. sales: edits travellers, never sees documents, can't link another owner's booking
  if sales is not null then
    insert into trip_travellers (trip_id, full_name) values (t2, 'QA Doc Holder') returning id into tr;
    insert into trip_traveller_documents (traveller_id, passport_no) values (tr, 'Z7654321');
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from trip_traveller_documents where traveller_id = tr;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales can''t see passport details\n';
    update trip_travellers set phone = '9999999999' where id = tr;
    get diagnostics n = row_count;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  sales can edit travellers\n';
    begin
      perform link_booking_to_trip(bk, t);
      out := out || E'FAIL  sales linked another owner''s booking\n';
    exception when others then out := out || E'PASS  sales can''t link another owner''s booking\n'; end;
    reset role;
  else out := out || E'SKIP  no active sales profile\n'; end if;

  -- 9. anon
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from trips;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon reads no trips\n';
  exception when insufficient_privilege then out := out || E'PASS  anon reads no trips (denied)\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
