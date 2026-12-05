-- Test for 028 tour invoice rounding. Apply 028 first (in its own run), then
-- run this whole file in the Supabase SQL Editor. It issues invoices INSIDE
-- the transaction and ends with a deliberate ERROR that shows the results AND
-- rolls everything back (no invoice number is used up).
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out     text := E'TEST RESULTS (everything rolled back)\n';
  admin   uuid;
  mem     uuid;
  v_fy    text := fy_of(today_ist());
  bk      uuid;
  d       uuid;
  inv     invoices;
  total   numeric(12,2);
  shape   text;
  bad     int := 0;
  rounded int := 0;
  tried   int := 0;
  worst   numeric := 0;
  extra   numeric;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer in dev'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update members set billing_address = 'Test address, Delhi', state_code = '07' where id = mem;
  insert into doc_sequences (doc_type, fy, last_value) values ('invoice', v_fy, 0), ('credit_note', v_fy, 0)
  on conflict do nothing;

  -- 120 awkward totals, domestic and international (TCS), issued for real
  for i in 1..60 loop
    foreach shape in array array['domestic_tour', 'international_tour'] loop
      total := round(10000 + i * 1237.37 + i * i * 0.13, 2);
      insert into bookings (member_id, type, description, total_amount, owner_profile_id)
      values (mem, 'tour', 'QA rounding ' || i, total, admin) returning id into bk;
      d := create_invoice_draft(bk, shape);
      select * into inv from issue_invoice(d);
      tried := tried + 1;
      if inv.grand_total <> total then
        bad := bad + 1;
        worst := greatest(worst, abs(inv.grand_total - total));
      end if;
      select coalesce(sum(taxable_value), 0) into extra from invoice_items where invoice_id = d and description = 'Round off';
      if extra > 0 then rounded := rounded + 1; end if;
      if extra > 0.01 then
        out := out || format(E'FAIL  round-off of %s on %s\n', extra, total);
      end if;
    end loop;
  end loop;

  out := out || case when bad = 0 then 'PASS' else 'FAIL' end
             || format(E'  issued grand total = booking total on %s of %s invoices (worst gap %s)\n', tried - bad, tried, worst);
  out := out || case when rounded < tried then 'PASS' else 'FAIL' end
             || format(E'  round-off line only where needed (%s of %s)\n', rounded, tried);
  select count(*) into tried from invoice_items it join invoices i on i.id = it.invoice_id
   where it.description = 'Round off' and (it.gst_rate_percent <> 0 or not it.is_passthrough or it.igst_amount + it.cgst_amount + it.sgst_amount <> 0);
  out := out || case when tried = 0 then 'PASS' else 'FAIL' end || E'  round-off carries no GST\n';

  raise exception '%', out;
end;
$$;
