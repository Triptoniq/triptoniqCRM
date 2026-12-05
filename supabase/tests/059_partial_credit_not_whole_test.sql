-- Test for 059: a partial credit note can't credit the whole invoice. Apply
-- 059 first (in its own run), then run this whole file in the Supabase SQL
-- Editor. It issues an invoice and a credit note INSIDE the transaction and
-- ends with a deliberate ERROR that shows the results AND rolls everything
-- back (no number is used up).
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  mem    uuid;
  v_fy   text := fy_of(today_ist());
  fl     uuid;
  inv    invoices;
  cn     credit_notes;
  b      bookings;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer in dev'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update members set billing_address = 'Test address, Delhi', state_code = '07' where id = mem;
  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', v_fy, 0), ('credit_note', v_fy, 0)
  on conflict do nothing;

  -- flight: fare 10,000 @5% (10,500) + booking charges 500 + service fee 300 = 11,300
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into fl;
  select * into inv from issue_invoice(create_invoice_draft(fl, 'air_service_fee'));

  -- 1. every line in full in one partial = the whole invoice → refused
  begin perform create_partial_credit_note(inv.id, 'x',
          '[{"position":1,"amount":10500},{"position":2,"amount":500},{"position":3,"amount":300}]');
        out := out || E'FAIL  partial for the whole invoice allowed\n';
  exception when others then out := out || E'PASS  whole invoice as partial refused: ' || sqlerrm || E'\n'; end;

  -- 2. a partial short of the rest still works: fee 300 → booking 11,000
  select * into cn from issue_credit_note(create_partial_credit_note(inv.id, 'Fee waived',
                         '[{"position":3,"amount":300}]'));
  select * into b from bookings where id = fl;
  select * into inv from invoices where id = inv.id;
  out := out || case when cn.total_amount = 300 and b.total_amount = 11000 and inv.status = 'issued'
                     then E'PASS  partial 300 issued; booking 11,000; invoice still issued\n'
                     else 'FAIL  partial: ' || row(cn.total_amount, b.total_amount, inv.status)::text || E'\n' end;

  -- 3. the rest (10,500 + 500) as a partial = the whole invoice after earlier credits → refused
  begin perform create_partial_credit_note(inv.id, 'x',
          '[{"position":1,"amount":10500},{"position":2,"amount":500}]');
        out := out || E'FAIL  partial for the rest allowed\n';
  exception when others then out := out || E'PASS  rest as partial refused\n'; end;

  -- 4. full still credits the rest and cancels the invoice; booking total untouched
  select * into cn from issue_credit_note(create_full_credit_note(inv.id, 'Re-invoice'));
  select * into b from bookings where id = fl;
  select * into inv from invoices where id = inv.id;
  out := out || case when cn.total_amount = 11000 and inv.status = 'cancelled' and b.total_amount = 11000
                     then E'PASS  full credits the rest 11,000; invoice cancelled; booking 11,000\n'
                     else 'FAIL  full: ' || row(cn.total_amount, inv.status, b.total_amount)::text || E'\n' end;

  raise exception '%', out;
end;
$$;
