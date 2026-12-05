-- Test for 050 compliance. Apply 050 first (in its own run), then run this
-- whole file in the Supabase SQL Editor. It ends with a deliberate ERROR that
-- shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  enq    uuid;
  mem    uuid;
  pr     uuid;
  dsr    uuid;
  r      record;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select e.id, e.member_id into enq, mem from enquiries e join members m on m.id = e.member_id
   where m.deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and an enquiry with a customer'; end if;

  select count(*) into n from proposals p
   where p.accept_consent_at is not null and p.member_id is not null
     and not exists (select 1 from consent_records c where c.proposal_id = p.id);
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  existing accepts backfilled\n';

  -- accept with consent → granted record
  insert into proposals (enquiry_id, member_id, title, per_pax_price, pax, total_price, created_by)
  values (enq, mem, 'QA consent', 1000, 1, 1000, admin) returning id into pr;
  update proposals set status = 'sent' where id = pr;
  update proposals set status = 'accepted', accept_consent_at = now(), accept_consent_text_version = 'v1/privacy-QA' where id = pr;
  select granted, policy_version, source into r from consent_records where proposal_id = pr;
  out := out || case when r.granted and r.policy_version = 'v1/privacy-QA' and r.source = 'public_proposal' then 'PASS' else 'FAIL' end
             || E'  accept with consent records granted + version\n';

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- withdrawal
  perform record_consent_withdrawal(mem, 'QA asked by phone');
  select granted, source, recorded_by into r from consent_records where member_id = mem order by created_at desc limit 1;
  out := out || case when not r.granted and r.source = 'staff' and r.recorded_by = admin then 'PASS' else 'FAIL' end
             || E'  withdrawal is the latest record, stamped with who\n';
  select count(*) into n from audit_log where action = 'consent.withdrawn' and entity_id = mem and actor_profile_id = admin;
  out := out || case when n >= 1 then 'PASS' else 'FAIL' end || E'  withdrawal audited\n';
  begin
    insert into consent_records (member_id, granted, source) values (mem, true, 'staff');
    out := out || E'FAIL  consent written directly\n';
  exception when insufficient_privilege then out := out || E'PASS  consent records only via accept / withdrawal\n'; end;

  -- DSR
  insert into dsr_requests (requester_name, contact, kind, received_on) values ('QA Person', 'qa@example.com', 'erasure', '2026-10-01')
  returning id into dsr;
  select due_on into r from dsr_requests where id = dsr;
  out := out || case when r.due_on = date '2026-10-31' then 'PASS' else 'FAIL' end || format(E'  due 30 days after received (%s)\n', r.due_on);
  update dsr_requests set status = 'done', resolution = 'erased' where id = dsr;
  select closed_at, handled_by into r from dsr_requests where id = dsr;
  out := out || case when r.closed_at is not null and r.handled_by = admin then 'PASS' else 'FAIL' end || E'  closing stamps who and when\n';
  begin
    delete from dsr_requests where id = dsr;
    out := out || E'FAIL  DSR deleted\n';
  exception when insufficient_privilege then out := out || E'PASS  DSRs can''t be deleted\n'; end;

  -- audit log: only as yourself
  insert into audit_log (actor_profile_id, action, entity_table, entity_id) values (admin, 'read:members', 'members', mem);
  out := out || E'PASS  staff log a read as themselves\n';
  begin
    insert into audit_log (actor_profile_id, action) values (gen_random_uuid(), 'read:members');
    out := out || E'FAIL  audit row written as someone else\n';
  exception when insufficient_privilege or foreign_key_violation then out := out || E'PASS  can''t log as someone else\n'; end;
  reset role;

  if sales is null then
    out := out || E'SKIP  sales (no active sales user)\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from dsr_requests;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales sees no DSRs\n';
    begin
      perform record_consent_withdrawal(mem, 'x');
      out := out || E'FAIL  sales recorded a withdrawal\n';
    exception when raise_exception then out := out || E'PASS  only admins record withdrawals\n'; end;
    reset role;
  end if;

  set local role anon;
  begin
    select count(*) into n from consent_records;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon sees no consent records\n';
  exception when insufficient_privilege then out := out || E'PASS  anon denied consent records\n'; end;
  begin
    select count(*) into n from dsr_requests;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon sees no DSRs\n';
  exception when insufficient_privilege then out := out || E'PASS  anon denied DSRs\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
