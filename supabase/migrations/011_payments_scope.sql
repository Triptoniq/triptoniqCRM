-- 011_payments_scope.sql — scope payments RLS through the parent booking.
--
-- Review finding (BLOCKER): payments_insert checked only role + recorded_by,
-- so a payment could be inserted against ANY booking id — including bookings
-- the caller's SELECT policy hides — and against non-active bookings.
-- Fix: both policies now require the parent booking to be visible under the
-- same ownership rule as bookings_select (super_admin/admin: any; sales: own;
-- ops: any, select only), and inserts additionally require status = 'active'.

-- payments_select: rows visible only when the parent booking is visible
-- (mirrors bookings_select, including ops' read access).
drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select
  using (exists (
    select 1 from public.bookings b
     where b.id = booking_id
       and (app.has_role(array['super_admin','admin','ops'])
            or (app.has_role(array['sales'])
                and b.owner_profile_id = app.current_profile_id()))));

-- payments_insert: keep role + recorded_by anti-spoof, and additionally
-- require the target booking to be visible to the caller AND active.
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert
  with check (
    app.has_role(array['super_admin','admin','sales'])
    and recorded_by = app.current_profile_id()
    and exists (
      select 1 from public.bookings b
       where b.id = booking_id
         and b.status = 'active'
         and (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales'])
                  and b.owner_profile_id = app.current_profile_id()))));
