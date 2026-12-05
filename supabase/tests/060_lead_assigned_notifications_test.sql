-- Note: written for the 060 behaviour (one row revived as unread). Since 062 a read
-- row stays read and the count restarts, so check 062 with 062_lead_assigned_stays_read_test.sql.
-- Test for 060 lead-assigned notifications. Apply 060 first, then run this
-- whole file in the Supabase SQL Editor. It ends with a deliberate ERROR that
-- shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  e1     uuid;
  e2     uuid;
  e3     uuid;
  base   int;   -- leads already assigned to sales today (real data)
  n      int;
  t      text;
  key    text;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  if admin is null or sales is null then
    raise exception 'needs an active admin and an active sales person';
  end if;
  insert into enquiries (enquiry_no, name, source) values ('T060-1', 'T060 lead one', 'other') returning id into e1;
  insert into enquiries (enquiry_no, name, source) values ('T060-2', 'T060 lead two', 'other') returning id into e2;
  insert into enquiries (enquiry_no, name, source) values ('T060-3', 'T060 lead three', 'other') returning id into e3;
  key := 'lead_assigned:' || sales || ':' || public.today_ist();
  select count(distinct a.entity_id) into base
    from audit_log a join enquiries e on e.id = a.entity_id and e.owner_profile_id = sales
   where a.action = 'enquiry.assigned' and a.detail->>'to' = sales::text
     and (a.created_at at time zone 'Asia/Kolkata')::date = public.today_ist();

  -- 1. admin assigns two leads to sales → one row for sales, count base+2, unread
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update notifications set read_at = now() where dedupe_key = key;
  perform assign_enquiry(e1, sales);
  perform assign_enquiry(e2, sales);
  select count(*), max(title) into n, t from notifications
   where recipient_id = sales and dedupe_key = key and kind = 'lead_assigned' and read_at is null;
  out := out || case when n = 1 and t = (base + 2) || ' new leads assigned to you'
                     then 'PASS' else 'FAIL' end
             || format(E'  sales gets one running-count row: %s rows, "%s"\n', n, t);

  -- 2. the admin who assigned isn't notified
  select count(*) into n from notifications where recipient_id = admin and dedupe_key = key;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  the assigner gets nothing\n';

  -- 3. other active admins get "N leads assigned to <name>"
  select count(*) into n from profiles
   where active and role_key in ('super_admin','admin') and id <> admin;
  if n = 0 then
    out := out || E'SKIP  no second admin to check the admin copy\n';
  else
    select count(*) into n from notifications
     where dedupe_key = key and recipient_id <> sales and title like (base + 2) || ' leads assigned to %';
    out := out || case when n >= 1 then 'PASS' else 'FAIL' end || E'  other admins get the count too\n';
  end if;

  -- 4. sales takes a lead themselves → no row for sales from that, count still grows
  update notifications set read_at = now() where dedupe_key = key;
  perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
  perform assign_enquiry(e3, sales);
  select count(*) into n from notifications
   where recipient_id = sales and dedupe_key = key and read_at is null;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  self-assign doesn''t notify yourself\n';
  select count(*) into n from notifications
   where recipient_id = admin and dedupe_key = key and read_at is null
     and title like (base + 3) || ' leads assigned to %';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  admin sees the self-assign, count +1\n';

  raise exception '%', out;
end;
$$;
