-- Test for 040 vendors. Apply 040 first, then run the whole file in the
-- Supabase SQL Editor. It ends with a deliberate ERROR that shows the results
-- AND rolls everything back. Roles with no active profile are SKIPped.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  ops    uuid;
  v      uuid;
  n      int;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into ops   from profiles where active and role_key = 'ops'   limit 1;
  if admin is null then raise exception 'needs an active admin'; end if;

  -- ---------- admin, with RLS applied ----------
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into vendors (name, category, city) values ('QA Test Resort', 'hotel', 'Goa') returning id into v;
  out := out || E'PASS  admin creates a vendor\n';

  begin
    insert into vendors (name, category) values ('QA Bad', 'restaurant');
    out := out || E'FAIL  unknown category accepted\n';
  exception when check_violation then out := out || E'PASS  unknown category refused\n'; end;

  insert into vendors (name, category) values ('QA Airline', 'airline'), ('QA Visa', 'visa'), ('QA Guide', 'guide');
  out := out || E'PASS  airline / visa / guide accepted\n';

  insert into vendor_contacts (vendor_id, name, is_primary) values (v, 'QA Primary', true);
  begin
    insert into vendor_contacts (vendor_id, name, is_primary) values (v, 'QA Second', true);
    out := out || E'FAIL  two primary contacts accepted\n';
  exception when unique_violation then out := out || E'PASS  second primary contact refused\n'; end;

  insert into vendor_payments (vendor_id, amount, method, recorded_by) values (v, 5000, 'bank', admin);
  out := out || E'PASS  admin records a vendor payment\n';

  begin
    delete from vendors where id = v;
    out := out || E'FAIL  hard delete of a vendor allowed\n';
  exception when insufficient_privilege then out := out || E'PASS  hard delete refused (soft delete only)\n'; end;

  update vendors set deleted_at = now() where id = v;
  get diagnostics n = row_count;
  out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  soft delete works\n';
  update vendors set deleted_at = null where id = v;
  reset role;

  -- ---------- sales: reads vendors, no payments, no writes ----------
  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from vendors where id = v;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  sales can read vendors\n';
    select count(*) into n from vendor_contacts where vendor_id = v;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  sales can read contacts\n';
    select count(*) into n from vendor_payments where vendor_id = v;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales cannot see vendor payments\n';
    begin
      insert into vendors (name, category) values ('QA Sales', 'other');
      out := out || E'FAIL  sales created a vendor\n';
    exception when insufficient_privilege then out := out || E'PASS  sales cannot create vendors\n'; end;
    reset role;
  else out := out || E'SKIP  no active sales profile\n'; end if;

  -- ---------- ops: writes vendors, records payments as itself only ----------
  if ops is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into vendor_payments (vendor_id, amount, method, recorded_by) values (v, 100, 'upi', ops);
    out := out || E'PASS  ops records a payment as itself\n';
    begin
      insert into vendor_payments (vendor_id, amount, method, recorded_by) values (v, 100, 'upi', admin);
      out := out || E'FAIL  ops recorded a payment in someone else''s name\n';
    exception when insufficient_privilege then out := out || E'PASS  spoofed recorded_by refused\n'; end;
    update vendor_payments set amount = 1 where vendor_id = v;
    get diagnostics n = row_count;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  ops cannot correct payments\n';
    reset role;
  else out := out || E'SKIP  no active ops profile\n'; end if;

  -- ---------- anon: nothing ----------
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from vendors;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  anon reads no vendors\n';
  exception when insufficient_privilege then out := out || E'PASS  anon reads no vendors (denied)\n'; end;
  reset role;

  raise exception '%', out;
end;
$$;
