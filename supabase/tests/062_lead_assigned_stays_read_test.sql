-- Test for 062 read lead-assigned notifications stay read. Apply 062 first,
-- then run this whole file in the Supabase SQL Editor. It ends with a
-- deliberate ERROR that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  e1     uuid;
  e2     uuid;
  e3     uuid;
  base   text;
  n      int;
  t      text;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  if admin is null or sales is null then
    raise exception 'needs an active admin and an active sales person';
  end if;
  insert into enquiries (enquiry_no, name, source) values ('T062-1', 'T062 lead one', 'other') returning id into e1;
  insert into enquiries (enquiry_no, name, source) values ('T062-2', 'T062 lead two', 'other') returning id into e2;
  insert into enquiries (enquiry_no, name, source) values ('T062-3', 'T062 lead three', 'other') returning id into e3;
  base := 'lead_assigned:' || sales || ':' || public.today_ist();

  -- start clean: whatever sales has today counts as read (rolled back)
  update notifications set read_at = now() - interval '1 second'
   where recipient_id = sales and left(dedupe_key, length(base)) = base and read_at is null;

  -- 1. two assignments → one unread row "2 new leads"
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform assign_enquiry(e1, sales);
  perform assign_enquiry(e2, sales);
  select count(*), max(title) into n, t from notifications
   where recipient_id = sales and left(dedupe_key, length(base)) = base and read_at is null;
  out := out || case when n = 1 and t = '2 new leads assigned to you' then 'PASS' else 'FAIL' end
             || format(E'  one unread row counting since last read: %s rows, "%s"\n', n, t);

  -- 2. mark all read, then a new assignment → the read row stays read,
  --    a new unread row starts at 1
  perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
  perform mark_notifications_read(null);
  perform pg_sleep(0.01);
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform assign_enquiry(e3, sales);
  select count(*), max(title) into n, t from notifications
   where recipient_id = sales and left(dedupe_key, length(base)) = base and read_at is null;
  out := out || case when n = 1 and t = 'New lead assigned to you' then 'PASS' else 'FAIL' end
             || format(E'  after mark-all, a new row starts at 1: %s unread, "%s"\n', n, t);
  select count(*) into n from notifications
   where recipient_id = sales and left(dedupe_key, length(base)) = base
     and read_at is not null and title = '2 new leads assigned to you';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  the read row stays read\n';

  -- 3. the assigner still gets nothing
  select count(*) into n from notifications
   where recipient_id = admin and left(dedupe_key, length(base)) = base;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  the assigner gets nothing\n';

  raise exception '%', out;
end;
$$;
