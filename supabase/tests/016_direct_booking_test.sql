-- Test for direct bookings: 016 (create) + 017 (GST 5% of flight fare only;
-- no GST on service) + 018 (flight From/To airports).
-- Run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved. Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out  text := E'TEST RESULTS (everything rolled back)\n';
  m    uuid;
  r    jsonb;
  b    bookings;
  who  uuid;
begin
  -- 1. Constraints (as postgres)
  begin
    update bookings set service_fee = 100
     where id = (select id from bookings where type = 'tour' limit 1);
    if not found then out := out || E'SKIP  constraint: no tour booking in dev\n';
    else out := out || E'FAIL  constraint: tour accepted a service fee\n'; end if;
  exception when check_violation then
    out := out || E'PASS  constraint: tour service fee rejected\n';
  end;

  begin
    update bookings set from_airport = 'DEL', to_airport = 'BOM'
     where id = (select id from bookings where type <> 'flight' limit 1);
    if not found then out := out || E'SKIP  constraint: no non-flight booking in dev\n';
    else out := out || E'FAIL  constraint: non-flight booking accepted airports\n'; end if;
  exception when check_violation then
    out := out || E'PASS  constraint: airports on non-flight booking rejected\n';
  end;

  -- 2. Act as an active staff user (prefers sales)
  select id into who from profiles
   where active and role_key in ('sales','admin','super_admin')
   order by (role_key = 'sales') desc limit 1;
  if who is null then raise exception 'no active staff profile to test with'; end if;
  perform set_config('request.jwt.claims',
          json_build_object('sub', who, 'role', 'authenticated')::text, true);
  set local role authenticated;
  out := out || 'acting as role: ' ||
         coalesce((select role_key from profiles where id = app.current_profile_id()), '??') || E'\n';

  select id into m from members where deleted_at is null limit 1;
  if m is null then raise exception 'no member in dev to test with'; end if;

  -- 3. Valid flight DEL → BOM: 5000 + 500 + 300 + GST 5% of fare (250) = 6050
  begin
    r := create_direct_booking(m, 'flight', 'IndiGo · 2 pax', 5000, 500, 300, current_date + 7,
                               p_from_airport => 'del', p_to_airport => 'BOM');
    select * into b from bookings where id = (r->>'id')::uuid;
    if b.total_amount = 6050 and b.gst_amount = 250
       and b.from_airport = 'DEL' and b.to_airport = 'BOM'
       and b.description = 'DEL → BOM · IndiGo · 2 pax'
       and b.owner_profile_id = app.current_profile_id() then
      out := out || 'PASS  flight created ' || b.booking_no || ' "' || b.description || '" gst '
             || b.gst_amount || ' total ' || b.total_amount || E'\n';
    else
      out := out || 'FAIL  flight wrong: ' || row_to_json(b)::text || E'\n';
    end if;
  exception when others then out := out || 'FAIL  flight error: ' || sqlerrm || E'\n'; end;

  -- 3b. Flight without notes → description is just the route
  begin
    r := create_direct_booking(m, 'flight', null, 5000, p_from_airport => 'BOM', p_to_airport => 'DXB');
    select * into b from bookings where id = (r->>'id')::uuid;
    if b.description = 'BOM → DXB' then
      out := out || E'PASS  flight without notes: "BOM → DXB"\n';
    else
      out := out || 'FAIL  flight without notes: "' || b.description || E'"\n';
    end if;
  exception when others then out := out || 'FAIL  flight without notes error: ' || sqlerrm || E'\n'; end;

  -- 4. Valid service: 1500, no GST, no airports
  begin
    r := create_direct_booking(m, 'service', 'TEST visa', null, null, 1500);
    select * into b from bookings where id = (r->>'id')::uuid;
    if b.total_amount = 1500 and b.gst_amount = 0 and b.gst_rate is null
       and b.fare_amount is null and b.from_airport is null then
      out := out || 'PASS  service created ' || b.booking_no || ' gst ' || b.gst_amount || ' total ' || b.total_amount || E'\n';
    else
      out := out || 'FAIL  service wrong: ' || row_to_json(b)::text || E'\n';
    end if;
  exception when others then out := out || 'FAIL  service error: ' || sqlerrm || E'\n'; end;

  -- 5. Must be rejected (flights carry valid airports so each test hits its own rule)
  begin perform create_direct_booking(m, 'tour', 'x', 1000);
    out := out || E'FAIL  tour was accepted\n';
  exception when others then out := out || 'PASS  tour rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', 1000);
    out := out || E'FAIL  flight without airports was accepted\n';
  exception when others then out := out || 'PASS  flight without airports rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', 1000, p_from_airport => 'DEL', p_to_airport => 'DEL');
    out := out || E'FAIL  same From/To was accepted\n';
  exception when others then out := out || 'PASS  same From/To rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', 1000, p_from_airport => 'DELHI', p_to_airport => 'BOM');
    out := out || E'FAIL  bad airport code was accepted\n';
  exception when others then out := out || 'PASS  bad airport code rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'service', 'x', null, null, 500, p_from_airport => 'DEL', p_to_airport => 'BOM');
    out := out || E'FAIL  service with airports was accepted\n';
  exception when others then out := out || 'PASS  service with airports rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', p_from_airport => 'DEL', p_to_airport => 'BOM');
    out := out || E'FAIL  flight without fare was accepted\n';
  exception when others then out := out || 'PASS  flight without fare rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'service', 'x', 1000, null, 500);
    out := out || E'FAIL  service with fare was accepted\n';
  exception when others then out := out || 'PASS  service with fare rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', 1000, -50, p_from_airport => 'DEL', p_to_airport => 'BOM');
    out := out || E'FAIL  negative markup was accepted\n';
  exception when others then out := out || 'PASS  negative amount rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(gen_random_uuid(), 'flight', 'x', 1000, p_from_airport => 'DEL', p_to_airport => 'BOM');
    out := out || E'FAIL  unknown member was accepted\n';
  exception when others then out := out || 'PASS  unknown member rejected: ' || sqlerrm || E'\n'; end;

  begin perform create_direct_booking(m, 'flight', 'x', 1000, null, null, current_date + 5, current_date + 1,
                                      p_from_airport => 'DEL', p_to_airport => 'BOM');
    out := out || E'FAIL  end-before-start was accepted\n';
  exception when others then out := out || 'PASS  end-before-start rejected: ' || sqlerrm || E'\n'; end;

  -- Show results + undo everything
  raise exception '%', out;
end $$;
