-- Test for 025: invoice status follows the booking's payment status.
-- Apply 025 first, then run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved (sequence numbers included).
-- The SQL Editor runs as postgres (no RLS); the triggers are security definer,
-- so a payment recorded by sales syncs the invoice the same way.
-- Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  mem    uuid;
  b1     uuid;
  b2     uuid;
  inv    invoices;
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
    ('invoice', fy_of(today_ist()), 0), ('credit_note', fy_of(today_ist()), 0)
  on conflict do nothing;

  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into b1;

  -- 1. invoice issued first, then paid in two parts
  select * into inv from issue_invoice(create_invoice_draft(b1, 'air_service_fee'));
  insert into payments (booking_id, amount, method, paid_at, recorded_by)
  values (b1, 5000, 'upi', '2026-08-01 10:00+05:30', admin);
  select * into inv from invoices where id = inv.id;
  out := out || case when inv.status = 'issued' and inv.paid_at is null
    then E'PASS  part payment: invoice stays issued\n'
    else 'FAIL  part payment: ' || inv.status || E'\n' end;

  insert into payments (booking_id, amount, method, paid_at, recorded_by)
  values (b1, 6300, 'bank', '2026-08-05 15:00+05:30', admin);
  select * into inv from invoices where id = inv.id;
  out := out || case when inv.status = 'paid' and inv.paid_at = '2026-08-05 15:00+05:30'
    then E'PASS  fully paid: invoice paid, paid_at = last payment\n'
    else 'FAIL  full payment: ' || row(inv.status, inv.paid_at)::text || E'\n' end;

  -- 2. booking paid first, invoice issued after
  insert into bookings (member_id, type, description, total_amount, fare_amount, markup_amount,
                        service_fee, gst_rate, gst_amount, from_airport, to_airport, owner_profile_id)
  values (mem, 'flight', 'Test flight 2', 11300, 10000, 500, 300, 5, 500, 'DEL', 'BOM', admin)
  returning id into b2;
  insert into payments (booking_id, amount, method, recorded_by) values (b2, 11300, 'cash', admin);
  select * into inv from issue_invoice(create_invoice_draft(b2, 'air_service_fee'));
  out := out || case when inv.status = 'paid' and inv.invoice_no is not null and inv.paid_at is not null
    then E'PASS  issued on a paid booking: lands as paid with a number\n'
    else 'FAIL  issue on paid booking: ' || row(inv.status, inv.invoice_no)::text || E'\n' end;

  -- 3. a paid invoice can still be credited (and then cancelled)
  begin
    perform issue_credit_note(create_full_credit_note(inv.id, 'test'));
    select * into inv from invoices where id = inv.id;
    out := out || case when inv.status = 'cancelled'
      then E'PASS  paid invoice credited and cancelled\n'
      else 'FAIL  credit on paid: ' || inv.status || E'\n' end;
  exception when others then
    out := out || 'FAIL  credit on paid: ' || sqlerrm || E'\n';
  end;

  raise exception '%', out;
end;
$$;
