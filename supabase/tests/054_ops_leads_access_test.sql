-- Test for 054 (Ops gets Leads, Customers, Calculator, Proposals). Apply 054
-- first, then run this whole file in the Supabase SQL Editor. It ends with a
-- deliberate ERROR that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS (or SKIP).
-- The live part runs as a real Ops user (RLS on); SKIPs without one in dev.
do $$
declare
  out  text := E'TEST RESULTS (everything rolled back)\n';
  ops  uuid;
  enq  uuid;
  mem  uuid;
  r    record;
  n    int;
begin
  -- 1. structure: every widened policy and function names ops
  for r in
    select p.polname, pg_get_expr(p.polqual, p.polrelid) || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as body
      from pg_policy p
     where p.polname in ('members_insert','members_update','enquiries_insert','enquiries_update',
                         'review_queue_insert','review_queue_update','import_batches_select',
                         'import_batches_insert','import_rows_select','import_rows_insert',
                         'proposals_insert','proposals_update','proposal_items_write',
                         'proposal_items_update','proposal_items_delete','proposal_tokens_select')
  loop
    out := out || case when r.body like '%ops%' then 'PASS  ' else 'FAIL  ' end
               || 'policy ' || r.polname || E' allows ops\n';
  end loop;
  for r in
    select proname, prosrc from pg_proc
     where pronamespace = 'public'::regnamespace
       and proname in ('create_enquiry_pipeline','resolve_review','assign_enquiry_owner',
                       'save_calc_scenario','delete_calc_scenario','replace_proposal_items',
                       'issue_proposal_token')
  loop
    out := out || case when r.prosrc like '%''ops''%' then 'PASS  ' else 'FAIL  ' end
               || 'function ' || r.proname || E' allows ops\n';
  end loop;

  -- 2. what must NOT change
  select count(*) into n from pg_proc
   where proname = 'assign_enquiry_owner' and prosrc like '%p.role_key = ''sales''%';
  out := out || case when n = 1 then 'PASS  ' else 'FAIL  ' end || E'round-robin fallback still Sales only\n';
  select count(*) into n from pg_policy
   where polname in ('enquiries_delete','members_delete','proposals_delete','proposal_tokens_update')
     and pg_get_expr(polqual, polrelid) like '%ops%';
  out := out || case when n = 0 then 'PASS  ' else 'FAIL  ' end || E'deletes and token revocation stay admin\n';

  -- 3. live, as an Ops user
  select id into ops from profiles where active and role_key = 'ops' limit 1;
  if ops is null then
    out := out || E'SKIP  live checks: no active ops profile in dev\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      select enquiry_id, member_id into enq, mem
        from create_enquiry_pipeline('Ops Test Lead', '+919000054054', null, 'walk_in', 'Goa');
      out := out || case when enq is not null then E'PASS  ops added a lead\n' else E'FAIL  ops lead not created\n' end;
      update enquiries set status = 'contacted' where id = enq;
      get diagnostics n = row_count;
      out := out || case when n = 1 then E'PASS  ops moved a lead\n' else E'FAIL  ops move hit 0 rows\n' end;
      update members set notes = 'ops test' where id = mem;
      get diagnostics n = row_count;
      out := out || case when n = 1 then E'PASS  ops edited a customer\n' else E'FAIL  ops customer edit hit 0 rows\n' end;
      delete from enquiries where id = enq;
      get diagnostics n = row_count;
      out := out || case when n = 0 then E'PASS  ops delete blocked\n' else E'FAIL  ops deleted a lead\n' end;
    exception when others then
      out := out || 'FAIL  live ops checks: ' || sqlerrm || E'\n';
    end;
    reset role;
  end if;

  raise exception '%', out;
end;
$$;
