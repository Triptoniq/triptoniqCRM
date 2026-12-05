-- RLS probe (Day 11/12 QA): tries reads and writes on the money tables as
-- anon, hr, ops and sales, with RLS actually applied (SET LOCAL ROLE).
-- Run the whole file in the Supabase SQL Editor. It ends with a deliberate
-- ERROR that shows the results AND rolls everything back.
-- Roles with no active profile in this database are SKIPped.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  ops    uuid;
  hr     uuid;
  mem    uuid;
  mine   uuid;   -- booking owned by the sales probe
  theirs uuid;   -- booking owned by the admin
  n      int;
  who    text;
  p      uuid;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into ops   from profiles where active and role_key = 'ops'   limit 1;
  select id into hr    from profiles where active and role_key = 'hr'    limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then
    raise exception 'needs an active admin and a customer';
  end if;

  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'service', 'RLS probe (admin)', 1000, admin) returning id into theirs;
  if sales is not null then
    insert into bookings (member_id, type, description, total_amount, owner_profile_id)
    values (mem, 'service', 'RLS probe (sales)', 1000, sales) returning id into mine;
  end if;

  -- ---------- anon: sees nothing, writes nothing ----------
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  foreach who in array array['members','bookings','payments','invoices','credit_notes',
                             'payment_milestones','audit_log','profiles','doc_sequences'] loop
    begin
      execute format('select count(*) from public.%I', who) into n;
      out := out || case when n = 0 then 'PASS' else 'FAIL' end
                 || format(E'  anon reads %s: %s rows\n', who, n);
    exception when insufficient_privilege then
      out := out || format(E'PASS  anon reads %s: permission denied\n', who);
    end;
  end loop;
  reset role;

  -- ---------- hr: no money data ----------
  if hr is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', hr, 'role', 'authenticated')::text, true);
    set local role authenticated;
    foreach who in array array['members','bookings','payments','invoices','credit_notes','payment_milestones'] loop
      begin
        execute format('select count(*) from public.%I', who) into n;
        out := out || case when n = 0 then 'PASS' else 'FAIL' end
                   || format(E'  hr reads %s: %s rows\n', who, n);
      exception when insufficient_privilege then
        out := out || format(E'PASS  hr reads %s: permission denied\n', who);
      end;
    end loop;
    reset role;
  else out := out || E'SKIP  no active hr profile\n'; end if;

  -- ---------- ops: reads bookings, writes no money ----------
  if ops is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from bookings where id = theirs;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  ops can read bookings\n';
    begin
      insert into payments (booking_id, amount, method, recorded_by) values (theirs, 10, 'cash', ops);
      out := out || E'FAIL  ops recorded a payment\n';
    exception when others then out := out || E'PASS  ops payment refused\n'; end;
    update bookings set total_amount = 1 where id = theirs;
    get diagnostics n = row_count;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  ops cannot edit a booking\n';
    reset role;
  else out := out || E'SKIP  no active ops profile\n'; end if;

  -- ---------- sales: own bookings only, no self-service money changes ----------
  if sales is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;

    select count(*) into n from bookings where id = theirs;
    out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales cannot see another owner''s booking\n';
    select count(*) into n from bookings where id = mine;
    out := out || case when n = 1 then 'PASS' else 'FAIL' end || E'  sales sees own booking\n';

    begin
      insert into payments (booking_id, amount, method, recorded_by) values (theirs, 10, 'cash', sales);
      out := out || E'FAIL  sales recorded a payment on another owner''s booking\n';
    exception when others then out := out || E'PASS  payment on another owner''s booking refused\n'; end;

    begin
      insert into payments (booking_id, amount, method, recorded_by) values (mine, 10, 'cash', admin);
      out := out || E'FAIL  sales recorded a payment in someone else''s name\n';
    exception when others then out := out || E'PASS  spoofed recorded_by refused\n'; end;

    -- direct table writes that should go through RPCs / admins only
    begin
      update bookings set payment_status = 'paid' where id = mine;
      get diagnostics n = row_count;
      select count(*) into n from bookings where id = mine and payment_status = 'paid';
      out := out || case when n = 0 then 'PASS' else 'FAIL' end
                 || E'  sales cannot mark own unpaid booking Paid directly\n';
    exception when others then out := out || E'PASS  sales payment_status edit refused\n'; end;

    begin
      update bookings set status = 'cancelled' where id = mine;
      select count(*) into n from bookings where id = mine and status = 'cancelled';
      out := out || case when n = 0 then 'PASS' else 'FAIL' end
                 || E'  sales cannot cancel directly (bypassing cancel_booking)\n';
    exception when others then out := out || E'PASS  sales direct cancel refused\n'; end;

    begin
      update doc_sequences set last_value = last_value + 5;
      get diagnostics n = row_count;
      out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales cannot touch doc_sequences\n';
    exception when others then out := out || E'PASS  sales doc_sequences edit refused\n'; end;

    begin
      update profiles set role_key = 'super_admin' where id = sales;
      get diagnostics n = row_count;
      out := out || case when n = 0 then 'PASS' else 'FAIL' end || E'  sales cannot promote itself\n';
    exception when others then out := out || E'PASS  sales self-promotion refused\n'; end;

    reset role;
  else out := out || E'SKIP  no active sales profile\n'; end if;

  raise exception '%', out;
end;
$$;
