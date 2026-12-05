-- Test for 022 create_invoice_draft().
-- Apply 022 first, then run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- Tour expectations assume tax_rules is still empty (GST 5%, TCS 2% fallbacks).
-- Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  mem    uuid;
  fl     uuid;
  dom    uuid;
  intl   uuid;
  svc    uuid;
  inv    invoices;
  d      uuid;
  n      int;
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
  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', fy_of(today_ist()), 0)
  on conflict do nothing;

  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'tour', 'Test Goa', 105000, admin) returning id into dom;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'tour', 'Test Dubai', 107100, admin) returning id into intl;
  insert into bookings (member_id, type, description, total_amount, service_fee, owner_profile_id)
  values (mem, 'service', 'Test visa', 2000, 2000, admin) returning id into svc;

  -- 1. flight: 3 lines, GST on fare only, total = booking total
  d := create_invoice_draft(fl, 'air_service_fee');
  select * into inv from invoices where id = d;
  select count(*) into n from invoice_items where invoice_id = inv.id;
  if inv.status = 'draft' and inv.invoice_no is null and n = 3 then
    out := out || E'PASS  flight draft with 3 lines, no number\n';
  else out := out || 'FAIL  flight draft: ' || n || E' lines\n'; end if;
  select * into inv from issue_invoice(inv.id);
  if inv.grand_total = 11300 and inv.cgst_amount + inv.sgst_amount = 500 then
    out := out || E'PASS  flight issued = booking total 11300, GST 500 on fare\n';
  else out := out || 'FAIL  flight total ' || inv.grand_total || E'\n'; end if;

  -- 2. domestic tour: worked back from 105000 at 5%
  select * into inv from issue_invoice(create_invoice_draft(dom, 'domestic_tour'));
  if (inv.taxable_total, inv.grand_total, inv.tcs_amount) = (100000.00, 105000.00, 0.00) then
    out := out || E'PASS  domestic tour: 100000 + GST 5000 = 105000\n';
  else out := out || 'FAIL  domestic: ' || row(inv.taxable_total, inv.grand_total, inv.tcs_amount)::text || E'\n'; end if;

  -- 3. international tour: TCS 2% on amount incl. GST
  select * into inv from issue_invoice(create_invoice_draft(intl, 'international_tour'));
  if (inv.taxable_total, inv.tcs_amount, inv.grand_total) = (100000.00, 2100.00, 107100.00) then
    out := out || E'PASS  intl tour: 100000 + GST 5000 + TCS 2100 = 107100\n';
  else out := out || 'FAIL  intl: ' || row(inv.taxable_total, inv.tcs_amount, inv.grand_total)::text || E'\n'; end if;

  -- 4. refusals
  begin
    perform create_invoice_draft(dom, 'domestic_tour');
    out := out || E'FAIL  second invoice on the same booking\n';
  exception when raise_exception then
    if sqlerrm like '%already has an invoice%' then out := out || E'PASS  second invoice refused\n';
    else out := out || 'FAIL  duplicate: ' || sqlerrm || E'\n'; end if;
  end;
  begin
    perform create_invoice_draft(svc, 'domestic_tour');
    out := out || E'FAIL  service booking invoiced\n';
  exception when raise_exception then out := out || E'PASS  service booking refused\n'; end;
  insert into bookings (member_id, type, description, total_amount, fare_amount,
                        gst_rate, gst_amount, owner_profile_id)
  values (mem, 'flight', 'Test flight 2', 5250, 5000, 5, 250, admin) returning id into fl;
  begin
    perform create_invoice_draft(fl, 'domestic_tour');
    out := out || E'FAIL  flight invoiced as a tour\n';
  exception when raise_exception then
    if sqlerrm like '%doesn''t fit%' then out := out || E'PASS  wrong invoice type refused\n';
    else out := out || 'FAIL  wrong type: ' || sqlerrm || E'\n'; end if;
  end;

  raise exception '%', out;
end;
$$;
