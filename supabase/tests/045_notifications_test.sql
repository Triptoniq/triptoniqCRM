-- Test for 045 notifications. Apply 045 first (in its own run), then run
-- this whole file in the Supabase SQL Editor. It ends with a deliberate ERROR
-- that shows the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  mem    uuid;
  enq    uuid;
  pr     uuid;
  bk     uuid;
  owner  uuid;
  n      int;
  t      text;
  today  date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select e.id, e.member_id into enq, mem from enquiries e join members m on m.id = e.member_id
   where m.deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and an enquiry with a customer'; end if;
  owner := coalesce(sales, admin);

  -- proposal events
  insert into proposals (enquiry_id, member_id, title, per_pax_price, pax, total_price, created_by)
  values (enq, mem, 'QA Notify Trip', 10000, 2, 20000, owner) returning id into pr;
  update proposals set status = 'sent' where id = pr;
  select count(*) into n from notifications where dedupe_key like 'proposal:' || pr || ':%';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sending notifies nobody\n';

  update proposals set status = 'viewed' where id = pr;
  select count(*) into n from notifications where dedupe_key = 'proposal:' || pr || ':viewed' and recipient_id = owner;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  first view notifies the creator\n';
  select count(*) into n from notifications where dedupe_key = 'proposal:' || pr || ':viewed' and recipient_id = admin;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  ...and the admins\n';

  update proposals set status = 'declined' where id = pr;
  select count(*) into n from notifications where dedupe_key = 'proposal:' || pr || ':declined' and recipient_id = owner;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  decline notifies\n';

  -- payment due: 10k advance overdue (5k paid), 10k balance in 2 days, 10k in 30 days
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'flight', 'QA notify booking', 30000, owner) returning id into bk;
  insert into payment_milestones (booking_id, label, amount, due_date, position) values
    (bk, 'QA Advance', 10000, today - 5, 1),
    (bk, 'QA Balance', 10000, today + 2, 2),
    (bk, 'QA Later',   10000, today + 30, 3);
  insert into payments (booking_id, amount, method, recorded_by) values (bk, 5000, 'cash', admin);

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform sync_payment_due_notifications();
  perform sync_payment_due_notifications();   -- second run adds nothing
  reset role;

  select count(*) into n from notifications n2 join payment_milestones m on n2.dedupe_key = 'milestone:' || m.id || ':' || m.due_date
   where m.booking_id = bk and n2.recipient_id = admin;
  out := out || case when n = 2 then 'PASS' else 'FAIL' end || E'  overdue + due-soon notified once each, far one skipped\n';
  select n2.body into t from notifications n2 join payment_milestones m on n2.dedupe_key = 'milestone:' || m.id || ':' || m.due_date
   where m.label = 'QA Advance' and m.booking_id = bk and n2.recipient_id = admin;
  out := out || case when t like '₹5,000.00%' then 'PASS' else 'FAIL' end || E'  outstanding counts money received (' || coalesce(t, 'null') || E')\n';
  select count(*) into n from notifications n2 join payment_milestones m on n2.dedupe_key = 'milestone:' || m.id || ':' || m.due_date
   where m.booking_id = bk and n2.recipient_id = owner;
  out := out || case when n = 2 then 'PASS' else 'FAIL' end || E'  booking owner notified\n';

  insert into payments (booking_id, amount, method, recorded_by) values (bk, 15000, 'cash', admin);
  update payment_milestones set due_date = today - 1 where booking_id = bk and label = 'QA Advance';
  set local role authenticated;
  perform sync_payment_due_notifications();
  reset role;
  select count(*) into n from notifications n2 join payment_milestones m on n2.dedupe_key = 'milestone:' || m.id || ':' || m.due_date
   where m.booking_id = bk and m.label = 'QA Advance' and n2.recipient_id = admin;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  paid milestone not notified\n';

  -- access: own rows only, read only via RPC
  if sales is null then
    out := out || E'SKIP  sales isolation (no active sales user)\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from notifications where recipient_id <> sales;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales sees only their own\n';
    reset role;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update notifications set read_at = now() where recipient_id = admin;
    get diagnostics n = row_count;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  no direct updates\n';
  exception when insufficient_privilege then out := out || E'PASS  no direct updates (denied)\n'; end;
  begin
    insert into notifications (recipient_id, kind, title, dedupe_key) values (admin, 'payment_due', 'x', 'x');
    out := out || E'FAIL  direct insert allowed\n';
  exception when insufficient_privilege then out := out || E'PASS  no direct inserts\n'; end;
  perform mark_notifications_read(null);
  select count(*) into n from notifications where read_at is null;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  mark all read\n';
  reset role;

  set local role anon;
  begin
    select count(*) into n from notifications;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon sees nothing\n';
  exception when insufficient_privilege then out := out || E'PASS  anon denied\n'; end;
  begin
    perform sync_payment_due_notifications();
    out := out || E'FAIL  anon can run the sync\n';
  exception when others then out := out || E'PASS  anon can''t run the sync\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
