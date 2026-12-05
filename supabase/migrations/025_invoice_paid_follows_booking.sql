-- 025: an issued invoice becomes 'paid' when its booking is fully paid.
-- Payments are recorded on bookings (008 rolls them up into
-- bookings.payment_status); the invoice follows that, both ways round:
--   * the booking turns 'paid' while its invoice is issued, or
--   * the invoice is issued for a booking that is already 'paid'.
-- ponytail: one way only. If a payment is later edited or deleted and the
-- booking drops back to partial, the invoice stays paid (020 forbids
-- paid → issued); money going back goes through a credit note.

-- paid_at = when the last payment on the booking was received
create or replace function public.booking_paid_at(p_booking_id uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce(max(paid_at), now()) from payments where booking_id = p_booking_id;
$$;
revoke all on function public.booking_paid_at(uuid) from public, anon, authenticated;

-- booking side. security definer: the payment may be recorded by sales, who
-- can't update an issued invoice under 020 RLS
create or replace function public.sync_invoice_paid()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    update invoices
       set status = 'paid', paid_at = booking_paid_at(new.id)
     where booking_id = new.id and status = 'issued';
  end if;
  return null;
end;
$$;
revoke all on function public.sync_invoice_paid() from public, anon, authenticated;

drop trigger if exists trg_bookings_invoice_paid on public.bookings;
create trigger trg_bookings_invoice_paid
  after update of payment_status on public.bookings
  for each row execute function public.sync_invoice_paid();

-- invoice side: issuing for an already-paid booking lands as paid. Runs after
-- trg_invoices_guard (BEFORE triggers fire in name order), which has already
-- allowed the draft → issued step.
create or replace function public.invoice_paid_on_issue()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'draft' and new.status = 'issued'
     and exists (select 1 from bookings where id = new.booking_id and payment_status = 'paid') then
    new.status := 'paid';
    new.paid_at := booking_paid_at(new.booking_id);
  end if;
  return new;
end;
$$;
revoke all on function public.invoice_paid_on_issue() from public, anon, authenticated;

drop trigger if exists trg_invoices_paid_on_issue on public.invoices;
create trigger trg_invoices_paid_on_issue
  before update of status on public.invoices
  for each row execute function public.invoice_paid_on_issue();

-- backfill: issued invoices whose booking is already paid
update invoices i
   set status = 'paid', paid_at = booking_paid_at(i.booking_id)
  from bookings b
 where b.id = i.booking_id and b.payment_status = 'paid' and i.status = 'issued';
