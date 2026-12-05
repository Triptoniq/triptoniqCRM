-- Test for 019 payment milestones.
-- Run the whole file in the Supabase SQL Editor.
-- It ends with a deliberate ERROR that shows the results AND rolls everything
-- back, so nothing is saved. Expect: ERROR: P0001: TEST RESULTS ...
do $$
declare
  out   text := E'TEST RESULTS (everything rolled back)\n';
  b     bookings;
  b2    uuid;
  ms    uuid;
  who   uuid;
begin
  -- 1. Guards (as postgres) on an active booking that isn't fully paid
  select * into b from bookings
   where status = 'active' and payment_status in ('unpaid','partial') and total_amount > 1
   limit 1;
  if b.id is null then raise exception 'no active, unpaid booking in dev to test with'; end if;

  insert into payment_milestones (booking_id, label, amount, position)
  values (b.id, 'Advance', b.total_amount - 1, 1) returning id into ms;
  insert into payment_milestones (booking_id, label, amount, position)
  values (b.id, 'Balance', 1, 2);
  out := out || E'PASS  milestones up to the booking total accepted\n';

  begin
    insert into payment_milestones (booking_id, label, amount) values (b.id, 'Extra', 0.01);
    out := out || E'FAIL  milestone over the booking total accepted\n';
  exception when raise_exception then
    out := out || E'PASS  milestone over the booking total rejected\n';
  end;

  begin
    update payment_milestones set amount = amount + 1 where id = ms;
    out := out || E'FAIL  milestone update over the total accepted\n';
  exception when raise_exception then
    out := out || E'PASS  milestone update over the total rejected\n';
  end;

  begin
    update bookings set total_amount = total_amount - 0.01 where id = b.id;
    out := out || E'FAIL  booking total dropped below milestones\n';
  exception when raise_exception then
    out := out || E'PASS  booking total below milestones rejected\n';
  end;

  select id into b2 from bookings where id <> b.id limit 1;
  if b2 is null then out := out || E'SKIP  cross-booking milestone: only one booking in dev\n';
  else
    begin
      insert into payments (booking_id, milestone_id, amount, method, recorded_by)
      values (b2, ms, 1, 'cash', b.owner_profile_id);
      out := out || E'FAIL  payment linked to another booking''s milestone\n';
    exception when raise_exception then
      out := out || E'PASS  payment linked to another booking''s milestone rejected\n';
    end;
  end if;

  insert into payments (booking_id, milestone_id, amount, method, recorded_by)
  values (b.id, ms, 1, 'cash', b.owner_profile_id);
  out := out || E'PASS  payment linked to its own booking''s milestone\n';

  delete from payment_milestones where id = ms;
  if exists (select 1 from payments where booking_id = b.id and milestone_id is null and amount = 1) then
    out := out || E'PASS  deleting a milestone keeps the payment (milestone_id -> null)\n';
  else out := out || E'FAIL  payment lost or still linked after milestone delete\n'; end if;

  -- 2. RLS setup (as postgres, before acting as anyone; all rolled back):
  --    another active profile becomes ops AND the booking's owner, and the
  --    old owner becomes a sales user who no longer owns the booking.
  select id into who from profiles
   where active and id <> b.owner_profile_id
   order by (role_key = 'super_admin') limit 1;
  if who is null then
    out := out || E'SKIP  RLS: needs a second active profile\n';
    raise exception '%', out;
  end if;
  update profiles set role_key = 'ops'   where id = who;
  update profiles set role_key = 'sales' where id = b.owner_profile_id;
  update bookings set owner_profile_id = who where id = b.id;

  -- 3. ops can read but not insert
  perform set_config('request.jwt.claims',
          json_build_object('sub', who, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if exists (select 1 from payment_milestones where booking_id = b.id) then
    out := out || E'PASS  ops can read milestones\n';
  else out := out || E'FAIL  ops cannot read milestones\n'; end if;
  begin
    insert into payment_milestones (booking_id, label, amount) values (b.id, 'X', 0.01);
    out := out || E'FAIL  ops inserted a milestone\n';
  exception when insufficient_privilege then
    out := out || E'PASS  ops insert rejected\n';
  end;
  reset role;

  -- 4. sales can't read or insert on a booking they don't own
  perform set_config('request.jwt.claims',
          json_build_object('sub', b.owner_profile_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if exists (select 1 from payment_milestones where booking_id = b.id) then
    out := out || E'FAIL  sales can read milestones on someone else''s booking\n';
  else out := out || E'PASS  sales can''t see someone else''s milestones\n'; end if;
  begin
    insert into payment_milestones (booking_id, label, amount) values (b.id, 'X', 0.01);
    out := out || E'FAIL  sales inserted on someone else''s booking\n';
  exception when insufficient_privilege then
    out := out || E'PASS  sales insert on someone else''s booking rejected\n';
  end;
  reset role;

  raise exception '%', out;
end;
$$;
