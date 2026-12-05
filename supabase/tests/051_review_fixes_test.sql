-- Test for 051 review fixes. Apply 051 first (in its own run), then run this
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
  trip   uuid;
  other  uuid;
  bk     uuid;
  bk2    uuid;
  vend   uuid;
  vpay   uuid;
  j      jsonb;
  n      int;
  v_gst  numeric := current_booking_gst_rate();
  v_tcs  numeric := current_tcs_intl_rate();
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select e.id, e.member_id into enq, mem from enquiries e join members m on m.id = e.member_id
   where m.deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and an enquiry with a customer'; end if;

  -- ---------- S1: consent fields only via the public accept ----------
  insert into proposals (enquiry_id, member_id, title, per_pax_price, pax, total_price, created_by)
  values (enq, mem, 'QA forged consent', 1000, 1, 1000, coalesce(sales, admin)) returning id into pr;

  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(sales, admin), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update proposals set accept_consent_at = '2099-01-01', accept_consent_text_version = 'v1' where id = pr;
    out := out || E'FAIL  staff set accept_consent_at directly\n';
  exception when raise_exception then out := out || E'PASS  staff can''t write consent fields\n'; end;
  reset role;
  select count(*) into n from consent_records where proposal_id = pr;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  no forged consent record\n';

  -- as owner (what public_respond_proposal does): accept → recorded with the DB clock
  update proposals set status = 'sent' where id = pr;
  update proposals set accept_consent_at = '2099-01-01', accept_consent_text_version = 'v1' where id = pr;  -- consent without accept
  select count(*) into n from consent_records where proposal_id = pr;
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  consent fields without an accept record nothing\n';
  update proposals set accept_consent_at = null where id = pr;
  update proposals set status = 'accepted', accept_consent_at = '2099-01-01', accept_consent_text_version = 'v1' where id = pr;
  select count(*) into n from consent_records where proposal_id = pr and created_at < now() + interval '1 minute';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  accept records consent stamped by the database clock\n';

  -- ---------- #4 tour without a snapshot, #6 payment from another trip ----------
  insert into trips (name, international, start_date, status, created_by) values ('QA intl', true, '2027-03-01', 'planning', admin) returning id into trip;
  insert into trips (name, start_date, created_by) values ('QA other', '2027-03-01', admin) returning id into other;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id, trip_id)
  values (mem, 'tour', 'QA legacy tour', 107100, admin, trip) returning id into bk;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id, trip_id)
  values (mem, 'service', 'QA other trip', 1000, admin, other) returning id into bk2;
  insert into vendors (name, category, created_by) values ('QA V', 'hotel', admin) returning id into vend;
  insert into vendor_payments (vendor_id, booking_id, amount, method, recorded_by) values (vend, bk2, 500, 'cash', admin) returning id into vpay;

  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select pnl into j from trip_pnl(array[trip]);
  out := out || case when (j->>'revenue')::numeric = round(107100 / (1 + v_gst / 100) / (1 + v_tcs / 100), 2) then 'PASS' else 'FAIL' end
             || format(E'  tour without snapshot: GST + TCS worked out of revenue (%s)\n', j->>'revenue');
  begin
    insert into trip_expenses (trip_id, category, vendor_payment_id, amount, recorded_by) values (trip, 'hotel', vpay, 500, admin);
    out := out || E'FAIL  vendor payment from another trip linked\n';
  exception when raise_exception then out := out || E'PASS  vendor payment must be for a booking on this trip\n'; end;

  -- ---------- #9 reopen restores the earlier status ----------
  perform close_trip_pnl(trip);
  perform reopen_trip_pnl(trip);
  select count(*) into n from trips where id = trip and status = 'planning' and closed_at is null;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  reopen restores ''planning''\n';

  -- ---------- #8 deduplicated read log ----------
  perform log_read('members', mem, 'read:members');
  perform log_read('members', mem, 'read:members');
  select count(*) into n from audit_log where actor_profile_id = admin and entity_id = mem and action = 'read:members'
     and created_at > now() - interval '1 minute';
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || format(E'  repeated read logged once (%s)\n', n);
  perform log_read('members', mem, 'consent.withdrawn');
  select count(*) into n from audit_log where actor_profile_id = admin and entity_id = mem and action = 'consent.withdrawn'
     and created_at > now() - interval '1 minute';
  out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  log_read can''t write non-read events\n';
  reset role;

  raise exception '%', out;
end;
$$;
