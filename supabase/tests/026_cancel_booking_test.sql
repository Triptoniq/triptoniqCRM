-- Test for 026 cancel_booking().
-- Apply 026 first, then run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  mem    uuid;
  fl     uuid;
  fl2    uuid;
  d      uuid;
  b      bookings;
  n      int;
begin
  select id into admin from profiles
   where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then
    raise exception 'needs an active admin and a customer in dev';
  end if;
  perform set_config('request.jwt.claims',
          json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update members set billing_address = 'Test address, Delhi', state_code = '07' where id = mem;
  insert into doc_sequences (doc_type, fy, last_value) values
    ('invoice', fy_of(today_ist()), 0), ('credit_note', fy_of(today_ist()), 0)
  on conflict do nothing;

  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl;

  -- 1. reason is required
  begin
    perform cancel_booking(fl, '  ');
    out := out || E'FAIL  blank reason was allowed\n';
  exception when others then
    out := out || E'PASS  blank reason refused\n';
  end;

  -- 2. sales can't cancel someone else's booking (skipped if no sales profile)
  if sales is not null then
    perform set_config('request.jwt.claims',
            json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    begin
      perform cancel_booking(fl, 'not mine');
      out := out || E'FAIL  sales cancelled another owner''s booking\n';
    exception when others then
      out := out || E'PASS  sales refused on another owner''s booking: ' || sqlerrm || E'\n';
    end;
    perform set_config('request.jwt.claims',
            json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  else out := out || E'SKIP  no sales profile in dev\n'; end if;

  -- 3. an issued invoice blocks the cancel
  d := create_invoice_draft(fl, 'air_service_fee');
  perform issue_invoice(d);
  begin
    perform cancel_booking(fl, 'customer changed plans');
    out := out || E'FAIL  cancel allowed with an issued invoice\n';
  exception when others then
    out := out || E'PASS  issued invoice blocks: ' || sqlerrm || E'\n';
  end;

  -- 4. draft invoice + part payment → booking cancelled, draft cancelled, refund due
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight 2', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl2;
  insert into payments (booking_id, amount, method, recorded_by) values (fl2, 2000, 'upi', admin);
  d := create_invoice_draft(fl2, 'air_service_fee');
  perform cancel_booking(fl2, '  Customer changed plans ');
  select * into b from bookings where id = fl2;
  if b.status = 'cancelled' and b.cancellation_note = 'Customer changed plans'
     and b.payment_status = 'refund_due'
     and (select status from invoices where id = d) = 'cancelled' then
    out := out || E'PASS  cancelled, note trimmed, refund_due, draft invoice cancelled\n';
  else out := out || 'FAIL  after cancel: ' || row(b.status, b.cancellation_note, b.payment_status)::text || E'\n'; end if;

  -- 5. can't cancel twice
  begin
    perform cancel_booking(fl2, 'again');
    out := out || E'FAIL  second cancel allowed\n';
  exception when others then
    out := out || E'PASS  second cancel refused\n';
  end;

  select count(*) into n from audit_log where action = 'booking.cancel' and entity_id = fl2;
  out := out || case when n = 1 then E'PASS  audit row written\n' else E'FAIL  audit rows: ' || n || E'\n' end;

  raise exception '%', out;
end;
$$;
