-- 026: cancel a booking before it is invoiced.
--   * cancel_booking(booking, reason): admins, or sales on their own booking
--     (same as bookings_update RLS). Needs a reason; only active bookings.
--   * refused while an issued/paid invoice exists: an admin raises a credit
--     note first (024), which cancels the invoice. An unnumbered draft
--     invoice is cancelled along with the booking.
--   * money already received → payment_status 'refund_due' (founder's
--     decision); the refund itself happens outside the app for now.

create or replace function public.cancel_booking(p_booking_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  b      bookings;
  v_paid numeric(12,2);
begin
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'a cancellation needs a reason';
  end if;
  select * into b from bookings where id = p_booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if not (app.has_role(array['super_admin','admin'])
          or (app.has_role(array['sales']) and b.owner_profile_id = app.current_profile_id())) then
    raise exception 'not permitted';
  end if;
  if b.status <> 'active' then
    raise exception 'only active bookings can be cancelled';
  end if;
  if exists (select 1 from invoices
              where booking_id = b.id and status in ('issued','paid')) then
    raise exception 'booking has an issued invoice — raise a credit note first';
  end if;

  update invoices set status = 'cancelled'
   where booking_id = b.id and status = 'draft';

  select coalesce(sum(amount), 0) into v_paid from payments where booking_id = b.id;

  update bookings
     set status            = 'cancelled',
         cancellation_note = trim(p_reason),
         payment_status    = case when v_paid > 0 then 'refund_due' else payment_status end
   where id = b.id;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'booking.cancel', 'bookings', b.id,
          jsonb_build_object('booking_no', b.booking_no, 'reason', trim(p_reason),
                             'paid', v_paid));
end;
$$;
revoke all on function public.cancel_booking(uuid, text) from public, anon;
grant execute on function public.cancel_booking(uuid, text) to authenticated;
