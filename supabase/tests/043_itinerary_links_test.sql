-- Test for 043 itinerary links. Apply 043 first (in its own run), then run
-- this whole file in the Supabase SQL Editor. It ends with a deliberate ERROR
-- that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  t      uuid;
  tr     uuid;
  raw1   text;
  raw2   text;
  j      jsonb;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  if admin is null then raise exception 'needs an active admin'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);

  insert into trips (name, destination, start_date, end_date) values ('QA Link Trip', 'Goa', '2026-12-01', '2026-12-03') returning id into t;
  insert into itinerary_items (trip_id, day_no, kind, title) values (t, 1, 'stay', 'QA Check-in');
  insert into trip_travellers (trip_id, full_name) values (t, 'QA Secret Person') returning id into tr;
  insert into trip_traveller_documents (traveller_id, passport_no) values (tr, 'Z9999999');

  raw1 := issue_itinerary_link(t, 30);
  select count(*) into n from itinerary_tokens where token_hash = raw1;
  out := out || case when n = 0 and length(raw1) = 64 then 'PASS' else 'FAIL' end || E'  only the hash is stored\n';

  -- anon reads it
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  j := public_get_itinerary(raw1);
  out := out || case when j->>'name' = 'QA Link Trip' and jsonb_array_length(j->'items') = 1 then 'PASS' else 'FAIL' end
             || E'  anon sees the trip and its plan\n';
  out := out || case when j::text not like '%QA Secret Person%' and j::text not like '%Z9999999%' then 'PASS' else 'FAIL' end
             || E'  no travellers or passports in the public data\n';
  begin
    j := public_get_itinerary('0000000000000000000000000000000000000000000000000000000000000000');
    out := out || E'FAIL  bad token returned data\n';
  exception when others then out := out || E'PASS  bad token → not found\n'; end;
  begin
    select count(*) into n from itinerary_tokens;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon can''t list tokens\n';
  exception when insufficient_privilege then out := out || E'PASS  anon can''t list tokens (denied)\n'; end;
  reset role;

  -- a new link kills the old one
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  raw2 := issue_itinerary_link(t, 30);
  begin
    j := public_get_itinerary(raw1);
    out := out || E'FAIL  old link still works after a new one\n';
  exception when others then out := out || E'PASS  new link revokes the old one\n'; end;
  j := public_get_itinerary(raw2);
  select view_count into n from itinerary_tokens where revoked_at is null and trip_id = t;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  view counted\n';

  -- revoke all; cancelled trips hidden
  perform revoke_itinerary_links(t);
  begin
    j := public_get_itinerary(raw2);
    out := out || E'FAIL  revoked link still works\n';
  exception when others then out := out || E'PASS  revoke turns sharing off\n'; end;
  raw1 := issue_itinerary_link(t, 30);
  update trips set status = 'cancelled' where id = t;
  begin
    j := public_get_itinerary(raw1);
    out := out || E'FAIL  cancelled trip still public\n';
  exception when others then out := out || E'PASS  cancelled trip not shown\n'; end;

  raise exception '%', out;
end;
$$;
