-- Test for 020 invoices.
-- Run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  v_fy   text := fy_of(today_ist());
  b      bookings;
  admin  uuid;
  seller uuid;
  n0     int;
  inv1   invoices;
  inv2   invoices;
  d      uuid;
  cn     uuid;
begin
  select * into b from bookings where member_id is not null limit 1;
  if b.id is null then raise exception 'no booking with a customer in dev to test with'; end if;
  select id into admin from profiles
   where active and role_key in ('super_admin','admin') limit 1;
  if admin is null then raise exception 'no active admin profile in dev'; end if;

  -- act as the admin (still postgres underneath, so setup below isn't blocked by RLS)
  perform set_config('request.jwt.claims',
          json_build_object('sub', admin, 'role', 'authenticated')::text, true);

  -- customer billed in Delhi (same state as TripToniq → CGST+SGST)
  update members set billing_address = 'Test address, Delhi', state_code = '07'
   where id = b.member_id;

  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', v_fy, 0), ('credit_note', v_fy, 0)
  on conflict do nothing;
  select last_value into n0 from doc_sequences where doc_type = 'invoice' and doc_sequences.fy = v_fy;

  -- 1. draft has no number
  insert into invoices (booking_id, shape, recipient_name)
  values (b.id, 'domestic_tour', 'x') returning * into inv1;
  insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
  values (inv1.id, 1, 'Tour package', 10000, 5);
  insert into invoice_items (invoice_id, position, description, hsn_sac, is_passthrough, taxable_value)
  values (inv1.id, 2, 'Air fare (pass-through)', null, true, 5000);
  if inv1.invoice_no is null then out := out || E'PASS  draft has no number\n';
  else out := out || E'FAIL  draft got a number\n'; end if;

  -- 2. unseeded FY blocks issuing (sub-block rolls the delete back)
  begin
    delete from doc_sequences where doc_type = 'invoice' and doc_sequences.fy = v_fy;
    perform issue_invoice(inv1.id);
    out := out || E'FAIL  issued without a seeded sequence\n';
  exception when raise_exception then
    if sqlerrm like '%NOT SEEDED%' then out := out || E'PASS  unseeded FY blocks issuing\n';
    else out := out || 'FAIL  unseeded: ' || sqlerrm || E'\n'; end if;
  end;

  -- 3. issue → number n+1, totals recomputed from lines
  select * into inv1 from issue_invoice(inv1.id);
  if inv1.invoice_no = 'T/' || v_fy || '/' || lpad((n0 + 1)::text, 4, '0') then
    out := out || 'PASS  first issue got ' || inv1.invoice_no || E'\n';
  else out := out || 'FAIL  first issue got ' || coalesce(inv1.invoice_no, 'null') || E'\n'; end if;
  if (inv1.taxable_total, inv1.cgst_amount, inv1.sgst_amount, inv1.igst_amount,
      inv1.passthrough_amount, inv1.grand_total)
     = (10000.00, 250.00, 250.00, 0.00, 5000.00, 15500.00) then
    out := out || E'PASS  intra-state totals: 10000 + CGST 250 + SGST 250 + fare 5000 = 15500\n';
  else out := out || 'FAIL  totals: ' || row(inv1.taxable_total, inv1.cgst_amount, inv1.sgst_amount,
      inv1.igst_amount, inv1.passthrough_amount, inv1.grand_total)::text || E'\n'; end if;
  if inv1.recipient_address = 'Test address, Delhi' and inv1.recipient_state_code = '07' then
    out := out || E'PASS  customer billing details snapshotted\n';
  else out := out || E'FAIL  billing details not snapshotted\n'; end if;

  -- 4. second issue → n+2, other state → IGST
  update members set state_code = '27' where id = b.member_id;
  insert into invoices (booking_id, shape, recipient_name)
  values (b.id, 'domestic_tour', 'x') returning * into inv2;
  insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
  values (inv2.id, 1, 'Tour package', 10000, 5);
  select * into inv2 from issue_invoice(inv2.id);
  if inv2.invoice_no = 'T/' || v_fy || '/' || lpad((n0 + 2)::text, 4, '0') then
    out := out || 'PASS  second issue got ' || inv2.invoice_no || E' (no gap)\n';
  else out := out || 'FAIL  second issue got ' || coalesce(inv2.invoice_no, 'null') || E'\n'; end if;
  if inv2.igst_amount = 500 and inv2.cgst_amount = 0 then
    out := out || E'PASS  inter-state uses IGST\n';
  else out := out || E'FAIL  inter-state split wrong\n'; end if;
  update members set state_code = '07' where id = b.member_id;

  -- 5. issued invoices are frozen
  begin
    update invoices set grand_total = 1 where id = inv1.id;
    out := out || E'FAIL  issued invoice total edited\n';
  exception when raise_exception then out := out || E'PASS  issued invoice total frozen\n'; end;
  begin
    update invoice_items set taxable_value = 1 where invoice_id = inv1.id;
    out := out || E'FAIL  issued invoice line edited\n';
  exception when raise_exception then out := out || E'PASS  issued invoice lines frozen\n'; end;
  begin
    update invoices set status = 'draft' where id = inv1.id;
    out := out || E'FAIL  issued invoice went back to draft\n';
  exception when raise_exception then out := out || E'PASS  issued → draft rejected\n'; end;
  update invoices set status = 'paid', paid_at = now() where id = inv2.id;
  out := out || E'PASS  issued → paid allowed\n';

  -- 6. only issue_invoice() can issue
  begin
    insert into invoices (booking_id, shape, recipient_name, status, invoice_no)
    values (b.id, 'domestic_tour', 'x', 'issued', 'T/99-99/9999');
    out := out || E'FAIL  inserted an issued invoice directly\n';
  exception when raise_exception then out := out || E'PASS  direct insert as issued rejected\n'; end;
  insert into invoices (booking_id, shape, recipient_name)
  values (b.id, 'domestic_tour', 'x') returning id into d;
  begin
    update invoices set status = 'issued' where id = d;
    out := out || E'FAIL  draft set to issued directly\n';
  exception when raise_exception then out := out || E'PASS  direct draft → issued rejected\n'; end;

  -- 7. no lines / no billing address → refused
  begin
    perform issue_invoice(d);
    out := out || E'FAIL  issued an invoice with no lines\n';
  exception when raise_exception then out := out || E'PASS  invoice with no lines refused\n'; end;
  insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
  values (d, 1, 'Tour package', 100, 5);
  update members set billing_address = null where id = b.member_id;
  begin
    perform issue_invoice(d);
    out := out || E'FAIL  issued without a billing address\n';
  exception when raise_exception then out := out || E'PASS  missing billing address refused\n'; end;
  update members set billing_address = 'Test address, Delhi' where id = b.member_id;

  -- 8. credit notes: capped at the invoice total, own sequence
  insert into credit_notes (invoice_id, reason, line_snapshot, taxable_amount, total_amount)
  values (inv1.id, 'too much', '[]', 15501, 15501) returning id into cn;
  begin
    perform issue_credit_note(cn);
    out := out || E'FAIL  credit note above the invoice total issued\n';
  exception when raise_exception then out := out || E'PASS  credit note above invoice total refused\n'; end;
  insert into credit_notes (invoice_id, reason, line_snapshot, taxable_amount,
                            cgst_amount, sgst_amount, total_amount)
  values (inv1.id, 'one night cancelled', '[]', 1000, 25, 25, 1050) returning id into cn;
  perform issue_credit_note(cn);
  if (select credit_note_no from credit_notes where id = cn) like 'T-CN/' || v_fy || '/%' then
    out := out || E'PASS  credit note issued with a T-CN number\n';
  else out := out || E'FAIL  credit note number wrong\n'; end if;
  begin
    update credit_notes set total_amount = 1 where id = cn;
    out := out || E'FAIL  issued credit note edited\n';
  exception when raise_exception then out := out || E'PASS  issued credit note frozen\n'; end;

  -- 9. a salesperson can't issue on someone else's booking
  select id into seller from profiles
   where active and id is distinct from b.owner_profile_id
   order by (role_key = 'super_admin') limit 1;
  if seller is null then
    out := out || E'SKIP  sales check: needs a second active profile\n';
  else
    update profiles set role_key = 'sales' where id = seller;
    perform set_config('request.jwt.claims',
            json_build_object('sub', seller, 'role', 'authenticated')::text, true);
    begin
      perform issue_invoice(d);
      out := out || E'FAIL  sales issued on someone else''s booking\n';
    exception when raise_exception then
      if sqlerrm like '%not permitted%' then
        out := out || E'PASS  sales can''t issue on someone else''s booking\n';
      else out := out || 'FAIL  sales check: ' || sqlerrm || E'\n'; end if;
    end;
  end if;

  raise exception '%', out;
end;
$$;
