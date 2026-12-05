-- Test for 021 FY rollover + the seed lock from 020.
-- Apply 021 first, then run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out   text := E'TEST RESULTS (everything rolled back)\n';
  v_fy  text := fy_of(today_ist());
  b     bookings;
  admin uuid;
  inv   invoices;
  n     text;
begin
  -- 1. a new FY after an earlier one opens itself at 0 (fake FYs, no clash)
  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', '90-91', 57)
  on conflict (doc_type, fy) do update set last_value = 57;
  delete from doc_sequences where doc_type = 'invoice' and fy = '91-92';
  n := next_doc_number('invoice', '91-92');
  if n = 'T/91-92/0001' then out := out || E'PASS  new FY auto-opened: T/91-92/0001\n';
  else out := out || 'FAIL  new FY got ' || n || E'\n'; end if;
  n := next_doc_number('invoice', '91-92');
  if n = 'T/91-92/0002' then out := out || E'PASS  next in new FY: T/91-92/0002\n';
  else out := out || 'FAIL  next in new FY got ' || n || E'\n'; end if;
  if (select last_value from doc_sequences where doc_type = 'invoice' and fy = '90-91') = 57 then
    out := out || E'PASS  earlier FY untouched\n';
  else out := out || E'FAIL  earlier FY changed\n'; end if;

  -- 2. the first FY (nothing earlier) still needs a manual seed
  delete from doc_sequences where doc_type = 'invoice' and fy <= '00-01';
  begin
    perform next_doc_number('invoice', '00-01');
    out := out || E'FAIL  first FY issued without a seed\n';
  exception when raise_exception then
    if sqlerrm like '%NOT SEEDED%' then out := out || E'PASS  first FY still blocked until seeded\n';
    else out := out || 'FAIL  first FY: ' || sqlerrm || E'\n'; end if;
  end;

  -- 3. once an invoice of the FY is issued, the seed is locked
  select * into b from bookings where member_id is not null limit 1;
  select id into admin from profiles
   where active and role_key in ('super_admin','admin') limit 1;
  if b.id is null or admin is null then
    out := out || E'SKIP  seed lock: needs a booking with a customer and an active admin\n';
  else
    perform set_config('request.jwt.claims',
            json_build_object('sub', admin, 'role', 'authenticated')::text, true);
    update members set billing_address = 'Test address, Delhi', state_code = '07'
     where id = b.member_id;
    insert into doc_sequences (doc_type, fy, last_value) values ('invoice', v_fy, 0)
    on conflict do nothing;
    insert into invoices (booking_id, shape, recipient_name)
    values (b.id, 'domestic_tour', 'x') returning * into inv;
    insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
    values (inv.id, 1, 'Tour package', 10000, 5);
    perform issue_invoice(inv.id);

    -- back to the SQL Editor identity (auth.uid() null) so only the lock can refuse
    perform set_config('request.jwt.claims', '', true);
    begin
      perform seed_doc_sequence('invoice', v_fy, 500);
      out := out || E'FAIL  re-seeded after an invoice was issued\n';
    exception when raise_exception then
      if sqlerrm like '%already in use%' then out := out || E'PASS  seed locked after first issue\n';
      else out := out || 'FAIL  seed lock: ' || sqlerrm || E'\n'; end if;
    end;
  end if;

  raise exception '%', out;
end;
$$;
