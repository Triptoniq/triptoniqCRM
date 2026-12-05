-- Test for 053 partial credit notes. Apply 053 first (in its own run), then
-- run this whole file in the Supabase SQL Editor. It issues invoices and
-- credit notes INSIDE the transaction and ends with a deliberate ERROR that
-- shows the results AND rolls everything back (no number is used up).
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS (or SKIP).
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  mem    uuid;
  v_fy   text := fy_of(today_ist());
  fl     uuid;
  bk     uuid;
  inv    invoices;
  cn     credit_notes;
  b      bookings;
  d      uuid;
  d2     uuid;
  n      int;
  x      numeric(12,2);
  y      numeric(12,2);
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer in dev'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update members set billing_address = 'Test address, Delhi', state_code = '07' where id = mem;
  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', v_fy, 0), ('credit_note', v_fy, 0)
  on conflict do nothing;

  -- flight: fare 10,000 @5% + booking charges 500 + service fee 300 = 11,300
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl;
  insert into payment_milestones (booking_id, label, amount, position) values
    (fl, 'Advance', 6000, 1), (fl, 'Balance', 5300, 2);
  insert into payments (booking_id, amount, method, recorded_by) values (fl, 8000, 'upi', admin);
  select * into inv from issue_invoice(create_invoice_draft(fl, 'air_service_fee'));

  -- 1. bad input is refused
  begin perform create_partial_credit_note(inv.id, '  ', '[{"position":1,"amount":100}]');
        out := out || E'FAIL  blank reason allowed\n';
  exception when others then out := out || E'PASS  blank reason refused\n'; end;
  begin perform create_partial_credit_note(inv.id, 'x', '[]');
        out := out || E'FAIL  no lines allowed\n';
  exception when others then out := out || E'PASS  no lines refused\n'; end;
  begin perform create_partial_credit_note(inv.id, 'x', '[{"position":9,"amount":100}]');
        out := out || E'FAIL  unknown line allowed\n';
  exception when others then out := out || E'PASS  unknown line refused\n'; end;
  begin perform create_partial_credit_note(inv.id, 'x', '[{"position":1,"amount":100},{"position":1,"amount":5}]');
        out := out || E'FAIL  duplicate line allowed\n';
  exception when others then out := out || E'PASS  duplicate line refused\n'; end;
  begin perform create_partial_credit_note(inv.id, 'x', '[{"position":1,"amount":0}]');
        out := out || E'FAIL  zero amount allowed\n';
  exception when others then out := out || E'PASS  zero amount refused\n'; end;
  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    begin perform create_partial_credit_note(inv.id, 'x', '[{"position":1,"amount":100}]');
          out := out || E'FAIL  sales raised a credit note\n';
    exception when others then out := out || E'PASS  sales refused\n'; end;
    perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  else out := out || E'SKIP  no sales profile in dev\n'; end if;

  -- 2. draft is reused and overwritten; 2,100 incl. 5% GST = 2,000 + 50 + 50
  d  := create_partial_credit_note(inv.id, 'One passenger dropped', '[{"position":1,"amount":1050}]');
  d2 := create_partial_credit_note(inv.id, 'One passenger dropped', '[{"position":1,"amount":2100}]');
  select * into cn from credit_notes where id = d;
  out := out || case when d = d2 and cn.taxable_amount = 2000 and cn.cgst_amount = 50 and cn.sgst_amount = 50
                          and cn.igst_amount = 0 and cn.tcs_amount = 0 and cn.total_amount = 2100
                          and jsonb_array_length(cn.line_snapshot) = 1
                     then E'PASS  draft reused; 2,100 → 2,000 + CGST 50 + SGST 50\n'
                     else 'FAIL  draft: ' || row(d = d2, cn.taxable_amount, cn.cgst_amount, cn.total_amount)::text || E'\n' end;

  -- 3. issue: invoice stays issued, booking 11,300 → 9,200, Balance milestone 5,300 → 3,200
  select * into cn from issue_credit_note(d);
  select * into inv from invoices where id = inv.id;
  select * into b from bookings where id = fl;
  select amount into x from payment_milestones where booking_id = fl and position = 2;
  out := out || case when cn.status = 'issued' and inv.status = 'issued' and b.total_amount = 9200
                          and b.payment_status = 'partial' and x = 3200
                     then E'PASS  partial issued ' || cn.credit_note_no || E': booking 9,200, balance milestone 3,200\n'
                     else 'FAIL  issue: ' || row(cn.status, inv.status, b.total_amount, b.payment_status, x)::text || E'\n' end;

  -- 4. a line can't be credited past its value (8,000 left before GST on the fare)
  begin perform create_partial_credit_note(inv.id, 'x', '[{"position":1,"amount":8500}]');
        out := out || E'FAIL  over-credit allowed\n';
  exception when others then out := out || E'PASS  over-credit refused: ' || sqlerrm || E'\n'; end;

  -- 5. second partial, two lines: 2,100 fare + 300 fee → booking 6,800 < 8,000 paid → refund_due
  select * into cn from issue_credit_note(create_partial_credit_note(inv.id, 'Fee waived',
                         '[{"position":1,"amount":2100},{"position":3,"amount":300}]'));
  select * into b from bookings where id = fl;
  select coalesce(sum(amount), 0) into x from payment_milestones where booking_id = fl;
  out := out || case when cn.total_amount = 2400 and b.total_amount = 6800 and b.payment_status = 'refund_due' and x = 6800
                     then E'PASS  booking 6,800 with 8,000 paid → refund_due; milestones trimmed to 6,800\n'
                     else 'FAIL  second partial: ' || row(cn.total_amount, b.total_amount, b.payment_status, x)::text || E'\n' end;

  -- 6. outside a credit note the total still can't drop below payments
  begin update bookings set total_amount = 6000 where id = fl;
        out := out || E'FAIL  booking total dropped below paid by hand\n';
  exception when others then out := out || E'PASS  hand edit below paid still refused\n'; end;

  -- 7. full after partials credits the rest: 6,000 fare + 300 GST + 500 charges = 6,800; invoice cancelled
  d := create_full_credit_note(inv.id, 'Booking cancelled');
  select * into cn from credit_notes where id = d;
  n := jsonb_array_length(cn.line_snapshot);
  select * into cn from issue_credit_note(d);
  select * into inv from invoices where id = inv.id;
  select * into b from bookings where id = fl;
  select sum(taxable_amount), sum(total_amount) into x, y from credit_notes where invoice_id = inv.id and status = 'issued';
  out := out || case when cn.total_amount = 6800 and n = 2 and inv.status = 'cancelled' and b.total_amount = 6800
                          and x = inv.taxable_total and y = inv.grand_total
                     then E'PASS  full credits the rest (2 lines, 6,800); credit notes sum to the invoice; invoice cancelled\n'
                     else 'FAIL  rest: ' || row(cn.total_amount, n, inv.status, b.total_amount, x, y)::text || E'\n' end;

  -- 8. international tour with a round-off line and TCS: partial skips it, full carries it as pass-through
  for i in 1..60 loop
    insert into bookings (member_id, type, description, total_amount, owner_profile_id)
    values (mem, 'tour', 'QA credit ' || i, round(10000 + i * 1237.37 + i * i * 0.13, 2), admin) returning id into bk;
    select * into inv from issue_invoice(create_invoice_draft(bk, 'international_tour'));
    exit when inv.passthrough_amount > 0;
  end loop;
  if inv.passthrough_amount > 0 and inv.tcs_amount > 0 then
    begin perform create_partial_credit_note(inv.id, 'x', '[{"position":2,"amount":0.01}]');
          out := out || E'FAIL  round-off line credited partially\n';
    exception when others then out := out || E'PASS  round-off line refused on a partial\n'; end;
    select * into cn from issue_credit_note(create_partial_credit_note(inv.id, 'Hotel downgrade', '[{"position":1,"amount":5000}]'));
    out := out || case when abs(cn.total_amount - 5000) <= 0.05 and cn.tcs_amount > 0 and cn.passthrough_amount = 0
                       then E'PASS  tour partial 5,000 → ' || cn.total_amount || ' incl. TCS ' || cn.tcs_amount || E'\n'
                       else 'FAIL  tour partial: ' || row(cn.total_amount, cn.tcs_amount)::text || E'\n' end;
    select * into cn from issue_credit_note(create_full_credit_note(inv.id, 'Cancelled'));
    select sum(total_amount) into y from credit_notes where invoice_id = inv.id and status = 'issued';
    out := out || case when cn.passthrough_amount = inv.passthrough_amount and y = inv.grand_total
                       then E'PASS  full rest carries round-off ' || cn.passthrough_amount || E' as pass-through\n'
                       else 'FAIL  tour rest: ' || row(cn.passthrough_amount, inv.passthrough_amount, y, inv.grand_total)::text || E'\n' end;
  else out := out || E'SKIP  no round-off tour found\n'; end if;

  -- 9. cancel on an invoiced booking: admin = credit note + cancel in one step; sales refused
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight 2', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', coalesce(sales, admin))
  returning id into fl;
  select * into inv from issue_invoice(create_invoice_draft(fl, 'air_service_fee'));
  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    begin perform cancel_booking(fl, 'Customer cancelled');
          out := out || E'FAIL  sales cancelled an invoiced booking\n';
    exception when others then out := out || E'PASS  sales cancel refused: ' || sqlerrm || E'\n'; end;
    perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  else out := out || E'SKIP  no sales profile in dev\n'; end if;
  perform cancel_booking(fl, 'Customer cancelled');
  select * into b from bookings where id = fl;
  select * into inv from invoices where id = inv.id;
  select count(*) into n from credit_notes where invoice_id = inv.id and status = 'issued' and reason = 'Customer cancelled';
  out := out || case when b.status = 'cancelled' and inv.status = 'cancelled' and n = 1
                     then E'PASS  admin cancel issued the credit note and cancelled\n'
                     else 'FAIL  cancel: ' || row(b.status, inv.status, n)::text || E'\n' end;

  raise exception '%', out;
end;
$$; 