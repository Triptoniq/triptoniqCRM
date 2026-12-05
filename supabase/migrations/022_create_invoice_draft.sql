-- 022_create_invoice_draft.sql — "Generate invoice" from a booking (PLAN Day 7).
-- create_invoice_draft(booking, shape) builds a DRAFT invoice + lines in one
-- transaction. Tax amounts and totals are still computed by issue_invoice()
-- (020); this only picks the lines and rates.
--   * same permission as issuing: app.can_bill_booking()
--   * one live invoice per booking: refused if a non-cancelled one exists
--     (booking row locked, so two clicks can't make two drafts)
--   * flight  → shape air_service_fee, mirrors the booking exactly:
--               fare at the booking's snapshotted gst_rate, markup and
--               service fee at 0% (founder decision 017: GST on fare only)
--   * tour    → domestic_tour / international_tour, chosen by the caller.
--               One line, worked back from the booking total so the invoice
--               matches what the customer agreed:
--                 taxable = total / (1 + gst%) / (1 + tcs%)
--               Rates from the proposal's pricing snapshot (the calculator's
--               rates at quote time); without one, current tax_rules
--               (gst_tour / tcs_intl_package flat rows, else 5% / 2% —
--               same fallback as the calculator while the CA is pending).
--               TCS only on international, on the amount incl. GST (as the
--               calculator computes it).
--   * service → refused (no invoice shape fits yet)
-- Idempotent.

-- Current flat TCS rate for international packages (percent), same pattern as
-- current_booking_gst_rate() (017): exactly one flat row for the FY, else 2.
create or replace function public.current_tcs_intl_rate()
returns numeric language plpgsql stable security definer set search_path = public as $$
declare
  v_rates numeric[];
begin
  select array_agg(rate_percent) into v_rates
    from tax_rules
   where rule_key = 'tcs_intl_package' and fy = fy_of(today_ist()) and threshold_min is null;
  if coalesce(array_length(v_rates, 1), 0) = 1 then
    return v_rates[1];
  end if;
  return 2;
end;
$$;
revoke all on function public.current_tcs_intl_rate() from public, anon;
grant execute on function public.current_tcs_intl_rate() to authenticated;

create or replace function public.create_invoice_draft(p_booking_id uuid, p_shape text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b        bookings;
  v_name   text;
  v_snap   jsonb;
  v_gst    numeric(6,3);
  v_tcs    numeric(6,3);
  v_inv    uuid;
begin
  select * into b from bookings where id = p_booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if not app.can_bill_booking(b.id) then
    raise exception 'not permitted to invoice this booking';
  end if;
  if b.status = 'cancelled' then raise exception 'booking is cancelled'; end if;
  if b.type = 'service' then raise exception 'service bookings can''t be invoiced yet'; end if;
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

    insert into invoice_items (invoice_id, position, description, taxable_value, gst_rate_percent)
    values (v_inv, 1, 'Tour package — ' || b.description,
            round(b.total_amount / (1 + v_gst / 100) / (1 + coalesce(v_tcs, 0) / 100), 2),
            v_gst);
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'invoice.draft', 'invoices', v_inv,
          jsonb_build_object('booking_no', b.booking_no, 'shape', p_shape));
  return v_inv;
end;
$$;
revoke all on function public.create_invoice_draft(uuid, text) from public, anon;
grant execute on function public.create_invoice_draft(uuid, text) to authenticated; -- role check inside
