-- Test for 057. Apply 055 + 057 first, then run this whole file in the
-- Supabase SQL Editor. It ends with a deliberate ERROR that shows the results
-- AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  enq    uuid;
  u1     uuid;
  old_ts timestamptz := now() - interval '10 days';
  e      enquiries;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into enq from enquiries limit 1;
  if admin is null or enq is null then raise exception 'needs an active admin and one lead in dev'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update enquiries set owner_profile_id = admin, status = 'contacted' where id = enq;
  update enquiries set updated_at = old_ts where id = enq;  -- only updated_at: trigger skipped, sticks

  -- 1. adding an update rolls onto the lead but keeps its stage date
  insert into enquiry_updates (enquiry_id, update_on, note, created_by)
  values (enq, today_ist(), 'Called, thinking it over', admin)
  returning id into u1;
  select * into e from enquiries where id = enq;
  out := out || case when e.updated_at = old_ts and e.last_update_note = 'Called, thinking it over'
                     then E'PASS  add: rollup written, updated_at kept\n'
                     else 'FAIL  add: updated_at ' || e.updated_at::text || E'\n' end;

  -- 2. editing and deleting it keep the stage date too
  update enquiry_updates set note = 'Called twice' where id = u1;
  delete from enquiry_updates where id = u1;
  select * into e from enquiries where id = enq;
  out := out || case when e.updated_at = old_ts
                     then E'PASS  edit + delete: updated_at kept\n'
                     else 'FAIL  edit/delete: updated_at ' || e.updated_at::text || E'\n' end;

  -- 3. a real change (status) still bumps it
  update enquiries set status = 'quoted' where id = enq;
  select * into e from enquiries where id = enq;
  out := out || case when e.updated_at = now()
                     then E'PASS  status change bumps updated_at\n'
                     else 'FAIL  status change: updated_at ' || e.updated_at::text || E'\n' end;

  raise exception '%', out;
end;
$$;
