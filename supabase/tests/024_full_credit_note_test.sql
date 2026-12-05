-- Test for 024 create_full_credit_note() + issue_credit_note().
-- Apply 024 first, then run the whole file in the Supabase SQL Editor.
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
  inv    invoices;
  cn     credit_notes;
  d      uuid;
  d2     uuid;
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

  -- 1. a draft invoice can't be credited
  d := create_invoice_draft(fl, 'air_service_fee');
  begin
    perform create_full_credit_note(d, 'test');
    out := out || E'FAIL  credit note on a draft invoice was allowed\n';
  exception when others then
    out := out || E'PASS  draft invoice refused: ' || sqlerrm || E'\n';
  end;

  select * into inv from issue_invoice(d);

  -- 2. reason is required
  begin
    perform create_full_credit_note(inv.id, '   ');
    out := out || E'FAIL  blank reason was allowed\n';
  exception when others then
    out := out || E'PASS  blank reason refused\n';
  end;

  -- 3. full draft mirrors the invoice; a second call returns the same draft
  d := create_full_credit_note(inv.id, 'Booking cancelled by customer');
  d2 := create_full_credit_note(inv.id, 'again');
  select * into cn from credit_notes where id = d;
  if d = d2 and cn.status = 'draft' and cn.credit_note_no is null
     and cn.total_amount = inv.grand_total
     and jsonb_array_length(cn.line_snapshot) = 3 then
    out := out || E'PASS  draft = invoice total ' || cn.total_amount || E', 3 lines, double call → same draft\n';
  else out := out || 'FAIL  draft: ' || row(d = d2, cn.status, cn.total_amount, inv.grand_total)::text || E'\n'; end if;

  -- 4. sales can't issue (skipped if dev has no sales profile)
  if sales is not null then
    perform set_config('request.jwt.claims',
            json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    begin
      perform issue_credit_note(d);
      out := out || E'FAIL  sales issued a credit note\n';
    exception when others then
      out := out || E'PASS  sales refused: ' || sqlerrm || E'\n';
    end;
    perform set_config('request.jwt.claims',
            json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  else out := out || E'SKIP  no sales profile in dev\n'; end if;

  -- 5. admin issues: numbered T-CN/, invoice cancelled
  select * into cn from issue_credit_note(d);
  select * into inv from invoices where id = inv.id;
  if cn.status = 'issued' and cn.credit_note_no like 'T-CN/' || fy_of(today_ist()) || '/%'
     and inv.status = 'cancelled' then
    out := out || E'PASS  issued ' || cn.credit_note_no || E', invoice now cancelled\n';
  else out := out || 'FAIL  issue: ' || row(cn.status, cn.credit_note_no, inv.status)::text || E'\n'; end if;

  -- 6. no second credit note on the same invoice
  begin
    perform create_full_credit_note(inv.id, 'twice');
    out := out || E'FAIL  second credit note allowed\n';
  exception when others then
    out := out || E'PASS  second credit note refused\n';
  end;

  -- 7. the booking can be invoiced again
  begin
    d := create_invoice_draft(fl, 'air_service_fee');
    out := out || E'PASS  booking re-invoiced after the credit note\n';
  exception when others then
    out := out || 'FAIL  re-invoice: ' || sqlerrm || E'\n';
  end;

  select count(*) into n from audit_log where entity_table = 'credit_notes' and entity_id = cn.id;
  out := out || case when n = 1 then E'PASS  audit row written\n' else E'FAIL  audit rows: ' || n || E'\n' end;

  raise exception '%', out;
end;
$$;
