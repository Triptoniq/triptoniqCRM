-- Note: written for the 060 behaviour (one row revived as unread). Since 062 a read
-- row stays read and the count restarts, so check 062 with 062_lead_assigned_stays_read_test.sql.
-- Test for 061 auto-routed lead notifications. Apply 061 first, then run this
-- whole file in the Supabase SQL Editor (runs as the trusted owner, like the
-- Meta webhook). It ends with a deliberate ERROR that shows the results AND
-- rolls everything back. Re-run the 060 test too: hand assignment now goes
-- through the same helper.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  e1     uuid;
  e2     uuid;
  who    uuid;
  who2   uuid;
  n      int;
  t      text;
  key    text;
begin
  if not exists (select 1 from profiles where active and role_key = 'sales') then
    raise exception 'needs an active sales person for round-robin routing';
  end if;
  insert into enquiries (enquiry_no, name, source) values ('T061-1', 'T061 lead one', 'other') returning id into e1;

  -- 1. routing a new lead logs it and notifies the assignee
  who := public.assign_enquiry_owner(e1);
  key := 'lead_assigned:' || who || ':' || public.today_ist();
  select count(*) into n from audit_log
   where action = 'enquiry.assigned' and entity_id = e1
     and detail->>'to' = who::text and (detail->>'auto')::boolean;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  routing writes an auto audit row\n';
  select count(*), max(title) into n, t from notifications
   where recipient_id = who and dedupe_key = key and kind = 'lead_assigned' and read_at is null;
  out := out || case when n = 1 and t like '%assigned to you' then 'PASS' else 'FAIL' end
             || format(E'  assignee notified: "%s"\n', t);

  -- 2. admins get the copy too (webhook context: no actor to leave out)
  select count(*) into n from notifications n2 join profiles p on p.id = n2.recipient_id
   where n2.dedupe_key = key and p.role_key in ('super_admin','admin') and p.id <> who;
  out := out || case when n >= 1 then 'PASS' else 'FAIL' end || E'  admins notified\n';

  -- 3. a second lead to the same person bumps the same row
  update notifications set read_at = now() where dedupe_key = key;
  insert into enquiries (enquiry_no, name, source) values ('T061-2', 'T061 lead two', 'other') returning id into e2;
  -- round-robin may pick someone else; then this check is skipped
  who2 := public.assign_enquiry_owner(e2);
  if who2 is distinct from who then
    out := out || E'SKIP  second lead went to another person (round-robin)\n';
  else
    select count(*) into n from notifications
     where recipient_id = who and dedupe_key = key and read_at is null and body = 'Latest: T061 lead two';
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  second lead updates the same row, unread\n';
  end if;

  -- 4. routing a lead that already belongs to the routed person sends nothing new
  update notifications set read_at = now() where dedupe_key = key;
  perform public.assign_enquiry_owner(e1);
  select count(*) into n from notifications
   where recipient_id = who and dedupe_key = key and read_at is null;
  out := out || case when n = 0 or (select owner_profile_id from enquiries where id = e1) <> who
                     then 'PASS' else 'FAIL' end || E'  no change → no notification\n';

  raise exception '%', out;
end;
$$;
