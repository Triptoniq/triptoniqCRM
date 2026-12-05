-- 028: tour invoices match the booking total to the paisa (hypercare fix,
-- 2026-10-07 Sprint 1 review finding #3).
--   027 worked the taxable value back from the booking total, rounded it, and
--   issue_invoice then rounds GST and TCS again — so ~1 total in 20 came out
--   ₹0.01 off. create_invoice_draft now picks the largest taxable value whose
--   issued grand total doesn't exceed the booking total, and puts any paisa
--   left in a "Round off" line (pass-through: no GST, outside taxable value,
--   no TCS). Only create_invoice_draft changes; already-issued invoices are
--   untouched. Numbered 028: go-live fixes use 028–039, Sprint 2 starts at 040.
-- Idempotent.

create or replace function public.create_invoice_draft(p_booking_id uuid, p_shape text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b        bookings;
  v_name   text;
  v_snap   jsonb;
  v_gst    numeric(6,3);
  v_tcs    numeric(6,3);
  v_inv    uuid;
  v_t      numeric(12,2);   -- tour taxable value
  v_g      numeric(12,2);
  v_grand  numeric(12,2);
begin
  select * into b from bookings where id = p_booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if not app.can_bill_booking(b.id) then
    raise exception 'not permitted to invoice this booking';
  end if;
  if b.status = 'cancelled' then raise exception 'booking is cancelled'; end if;
  if b.type = 'service' then raise exception 'service bookings can''t be invoiced yet'; end if;
  if position('[legacy ' in b.description) > 0 then
    raise exception 'legacy bookings were invoiced outside the CRM';
  end if;
  if b.type = 'flight' and coalesce(b.fare_amount, 0) + coalesce(b.markup_amount, 0)
                           + coalesce(b.service_fee, 0) <= 0 then
    raise exception 'flight booking has no fare breakdown to invoice';
  end if;
  if exists (select 1 from invoices where booking_id = b.id and status <> 'cancelled') then
    raise exception 'this booking already has an invoice';
  end if;
  if b.type = 'flight' and p_shape is distinct from 'air_service_fee'
  or b.type = 'tour' and p_shape not in ('domestic_tour', 'international_tour') then
    raise exception 'invoice type % doesn''t fit a % booking', p_shape, b.type;
  end if;

  select name into v_name from members where id = b.member_id;

  insert into invoices (booking_id, shape, recipient_name)
  values (b.id, p_shape, v_name)
  returning id into v_inv;

  if b.type = 'flight' then
    insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
    select v_inv, row_number() over (order by ord), d, amt, rate
      from (values
        (1, 'Air fare' || coalesce(' ' || b.from_airport || '–' || b.to_airport, ''),
            b.fare_amount, coalesce(b.gst_rate, 0)),
        (2, 'Booking charges', b.markup_amount, 0::numeric),
        (3, 'Service fee',     b.service_fee,   0::numeric)
      ) l(ord, d, amt, rate)
     where coalesce(amt, 0) > 0;
  else
    select pricing_snapshot into v_snap from proposals where id = b.proposal_id;
    if v_snap is not null then
      v_gst := case when (v_snap->>'totalNetRevenue')::numeric > 0
                    then round((v_snap->>'gstAmount')::numeric
                               / (v_snap->>'totalNetRevenue')::numeric * 100, 3)
                    else 0 end;
    else
      v_gst := current_booking_gst_rate();
    end if;
    if p_shape = 'international_tour' then
      v_tcs := coalesce(nullif((v_snap->>'tcsRate')::numeric, 0), current_tcs_intl_rate());
      update invoices set tcs_rate_percent = v_tcs, tcs_base = 'incl_gst' where id = v_inv;
    end if;

    -- Largest taxable value whose issued grand total (issue_invoice: GST per
    -- line rounded, then TCS on taxable + GST rounded) doesn't exceed the
    -- booking total. The work-back alone left ~1 total in 20 a paisa off.
    v_t := round(b.total_amount / (1 + v_gst / 100) / (1 + coalesce(v_tcs, 0) / 100), 2) + 0.03;
    loop
      v_g := round(v_t * v_gst / 100, 2);
      v_grand := v_t + v_g + round((v_t + v_g) * coalesce(v_tcs, 0) / 100, 2);
      exit when v_grand <= b.total_amount or v_t <= 0;
      v_t := v_t - 0.01;
    end loop;

    insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
    values (v_inv, 1, 'Tour package — ' || b.description, v_t, v_gst);
    -- the paisa the rates can't reach: a no-GST round-off line, so the invoice
    -- total always equals the booking total
    if b.total_amount - v_grand > 0 then
      insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent, is_passthrough)
      values (v_inv, 2, 'Round off', b.total_amount - v_grand, 0, true);
    end if;
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'invoice.draft', 'invoices', v_inv,
          jsonb_build_object('booking_no', b.booking_no, 'shape', p_shape));
  return v_inv;
end;
$$;
revoke all on function public.create_invoice_draft(uuid, text) from public, anon;
grant execute on function public.create_invoice_draft(uuid, text) to authenticated; -- role check inside
