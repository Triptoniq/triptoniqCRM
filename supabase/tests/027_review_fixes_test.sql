-- Test for 027 review fixes.
-- Apply 027 first, then run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  mem    uuid;
  fl     uuid;
  d      uuid;
  d2     uuid;
  inv    invoices;
  v_fy   text := fy_of(today_ist());
  n      int;
  t      text;
begin
  select id into admin from profiles
   where active and role_key in ('super_admin','admin') limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then
    raise exception 'needs an active admin and a customer in dev';
  end if;
  perform set_config('request.jwt.claims',
          json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update members set billing_address = 'Test address, Delhi', state_code = '07' where id = mem;
  insert into doc_sequences (doc_type, fy, last_value) values
    ('invoice', v_fy, 0), ('credit_note', v_fy, 0)
  on conflict do nothing;

  -- 1. flight with no fare breakdown is refused (used to leave an empty draft)
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'flight', 'Test flight, total only', 5000, admin) returning id into fl;
  begin
    perform create_invoice_draft(fl, 'air_service_fee');
    out := out || E'FAIL  empty flight draft was created\n';
  exception when others then out := out || E'PASS  no fare breakdown refused: ' || sqlerrm || E'\n'; end;

  -- 2. legacy booking is refused
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'tour', 'Kashmir [legacy OLD-1]', 5000, admin) returning id into fl;
  begin
    perform create_invoice_draft(fl, 'domestic_tour');
    out := out || E'FAIL  legacy booking was invoiced\n';
  exception when others then out := out || E'PASS  legacy refused: ' || sqlerrm || E'\n'; end;

  -- a normal flight for the rest
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl;
  d := create_invoice_draft(fl, 'air_service_fee');

  -- 3. logged-in users can't write money tables directly (even admins)
  set local role authenticated;
  foreach t in array array[
      format('update invoices set pdf_path = %L where id = %L', '26-27/T-26-27-0001.pdf', d),
      format('update invoices set supplier_state_code = %L where id = %L', '27', d),
      format('insert into credit_notes (invoice_id, reason) values (%L, %L)', d, 'x'),
      format('update invoice_items set taxable_value = 1 where invoice_id = %L', d),
      format('update bookings set payment_status = %L where id = %L', 'paid', fl),
      format('update bookings set status = %L where id = %L', 'cancelled', fl)] loop
    begin
      execute t;
      out := out || 'FAIL  allowed: ' || t || E'\n';
    exception when insufficient_privilege then
      out := out || 'PASS  denied: ' || split_part(t, ' where', 1) || E'\n';
    end;
  end loop;
  reset role;

  -- 4. the RPCs still work after the revoke
  select * into inv from issue_invoice(d);
  out := out || case when inv.invoice_no is not null then 'PASS' else 'FAIL' end
             || E'  issue_invoice still works (' || coalesce(inv.invoice_no, 'null') || E')\n';

  -- 5. reused credit-note draft takes the new reason
  d  := create_full_credit_note(inv.id, 'typo');
  d2 := create_full_credit_note(inv.id, 'Booking cancelled by customer');
  select count(*) into n from credit_notes where id = d and reason = 'Booking cancelled by customer';
  out := out || case when d = d2 and n = 1 then 'PASS' else 'FAIL' end
             || E'  retry reuses the draft with the new reason\n';

  -- 6. number 10000 is not cut to 1000
  update doc_sequences set last_value = 9999 where doc_type = 'invoice' and fy = v_fy;
  t := next_doc_number('invoice', v_fy);
  out := out || case when t = 'T/' || v_fy || '/10000' then 'PASS' else 'FAIL' end
             || E'  number after 9999 = ' || t || E'\n';
  t := next_doc_number('invoice', v_fy);
  out := out || case when t = 'T/' || v_fy || '/10001' then 'PASS' else 'FAIL' end
             || E'  and then ' || t || E'\n';

  raise exception '%', out;
end;
$$;
