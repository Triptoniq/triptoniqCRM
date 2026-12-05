-- Test for 056 assign a lead. Apply 056 first, then run this whole file in the
-- Supabase SQL Editor. It ends with a deliberate ERROR that shows the results
-- AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  enq    uuid;
  owner  uuid;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into enq from enquiries limit 1;
  if admin is null or sales is null or enq is null then
    raise exception 'needs an active admin, an active sales person and one lead';
  end if;
  update enquiries set owner_profile_id = null where id = enq;

  -- 1. sales can't assign an unassigned lead to someone else
  perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
  begin
    perform assign_enquiry(enq, admin);
    out := out || E'FAIL  sales assigned a lead to someone else\n';
  exception when others then out := out || E'PASS  sales can''t assign to someone else\n'; end;

  -- 2. sales takes an unassigned lead
  perform assign_enquiry(enq, sales);
  select owner_profile_id into owner from enquiries where id = enq;
  out := out || case when owner = sales then E'PASS  sales assigned an unassigned lead to themselves\n'
                     else E'FAIL  self-assign didn''t stick\n' end;
  select count(*) into n from audit_log
   where action = 'enquiry.assigned' and entity_id = enq and actor_profile_id = sales
     and detail->>'to' = sales::text and detail->'from' = 'null'::jsonb;
  out := out || case when n = 1 then E'PASS  logged in audit_log\n' else 'FAIL  audit rows: ' || n || E'\n' end;

  -- 3. admin reassigns to themselves
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform assign_enquiry(enq, admin);
  select owner_profile_id into owner from enquiries where id = enq;
  out := out || case when owner = admin then E'PASS  admin reassigned an owned lead\n'
                     else E'FAIL  admin reassign didn''t stick\n' end;

  -- 4. sales can't take a lead someone owns
  perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
  begin
    perform assign_enquiry(enq, sales);
    out := out || E'FAIL  sales took an owned lead\n';
  exception when others then out := out || E'PASS  sales can''t take an owned lead\n'; end;

  -- 5. nobody can assign to a non-staff id
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  begin
    perform assign_enquiry(enq, gen_random_uuid());
    out := out || E'FAIL  assigned to a non-staff id\n';
  exception when others then out := out || E'PASS  non-staff assignee refused\n'; end;

  raise exception '%', out;
end;
$$;
