-- 027: review fixes before go-live (code + security review, 2026-10-06).
--   1. Logged-in users can no longer write bookings, invoices, invoice lines
--      or credit notes directly through the API. The app never did: every
--      write goes through SECURITY DEFINER functions (create_direct_booking,
--      public_respond_proposal, cancel_booking, create_invoice_draft,
--      issue_invoice, create_full_credit_note, issue_credit_note) or the
--      service role (PDF path). Closes: sales planting pdf_path / supplier
--      GSTIN on a draft, and sales setting their own booking to paid,
--      cancelled or a new total without the checks.
--   2. next_doc_number: number 10000 was cut to '1000' by lpad; now widens.
--   3. create_invoice_draft: refuses legacy-imported bookings (tagged
--      '[legacy …]', invoiced outside the CRM) and flight bookings with no
--      fare breakdown (used to leave an empty draft that blocked the booking).
--   4. create_full_credit_note: a reused open draft takes the new reason.
-- Idempotent.

revoke insert, update, delete on public.bookings, public.invoices,
  public.invoice_items, public.credit_notes from authenticated;

create or replace function public.next_doc_number(p_doc_type text, p_fy text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v int;
begin
  -- 'YY-YY' compares correctly as text until FY 99-00
  if exists (select 1 from doc_sequences where doc_type = p_doc_type and fy < p_fy) then
    insert into doc_sequences (doc_type, fy, last_value)
    values (p_doc_type, p_fy, 0)
    on conflict (doc_type, fy) do nothing;
  end if;

  update doc_sequences
     set last_value = last_value + 1
   where doc_type = p_doc_type and fy = p_fy
   returning last_value into v;
  if v is null then
    raise exception 'doc sequence %/% NOT SEEDED — the super admin must set the last filed number first',
      p_doc_type, p_fy;
  end if;
  return case p_doc_type
           when 'invoice'     then 'T/'    || p_fy || '/' || lpad(v::text, greatest(4, length(v::text)), '0')
           when 'credit_note' then 'T-CN/' || p_fy || '/' || lpad(v::text, greatest(4, length(v::text)), '0')
         end;
end;
$$;
revoke all on function public.next_doc_number(text, text) from public, anon, authenticated;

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

create or replace function public.create_full_credit_note(p_invoice_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv  invoices;
  v_id uuid;
begin
  if not app.has_role(array['super_admin','admin']) then
    raise exception 'only admins can raise credit notes';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'a credit note needs a reason';
  end if;
  -- lock the invoice so two clicks can't make two drafts
  select * into inv from invoices where id = p_invoice_id for update;
  if not found then raise exception 'invoice not found'; end if;
  if inv.status not in ('issued','paid') then
    raise exception 'credit notes need an issued invoice';
  end if;
  if exists (select 1 from credit_notes where invoice_id = inv.id and status = 'issued') then
    raise exception 'invoice % already has a credit note', inv.invoice_no;
  end if;

  -- an open draft (earlier attempt) is reused, with the reason given now
  select id into v_id from credit_notes where invoice_id = inv.id and status = 'draft';
  if found then
    update credit_notes set reason = trim(p_reason) where id = v_id;
    return v_id;
  end if;

  -- lines without GST have no column of their own on credit_notes; they go
  -- into taxable_amount so the total adds up (issue_credit_note checks it)
  insert into credit_notes (invoice_id, reason, line_snapshot, taxable_amount,
                            cgst_amount, sgst_amount, igst_amount, tcs_amount, total_amount)
  select inv.id, trim(p_reason),
         coalesce((select jsonb_agg(to_jsonb(it) - 'id' - 'invoice_id' order by it.position)
                     from invoice_items it where it.invoice_id = inv.id), '[]'::jsonb),
         inv.taxable_total + inv.passthrough_amount,
         inv.cgst_amount, inv.sgst_amount, inv.igst_amount, inv.tcs_amount, inv.grand_total
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_full_credit_note(uuid, text) from public, anon;
grant execute on function public.create_full_credit_note(uuid, text) to authenticated;
