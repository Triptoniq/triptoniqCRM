-- 053: partial credit notes.
--   * credit_notes.passthrough_amount: no-GST amounts (round off) get their own
--     column instead of being folded into taxable_amount (024). Existing full
--     credit notes are split the same way, so the accountant CSV reads columns.
--   * create_partial_credit_note(invoice, reason, lines): admins only. Per
--     invoice line, the amount to credit incl. GST (and TCS); taxable, GST and
--     TCS are worked back from it. A line can't be credited past its value.
--     The Round off line is never credited partially.
--   * create_full_credit_note(): now credits what is left after earlier
--     partial credit notes (024 refused once any credit note was issued).
--   * both reuse an open draft, so a failed issue never leaves one stuck.
--   * issue_credit_note(): a partial credit note lowers the booking total by
--     its amount — booking total = invoice total − credits. Milestones are
--     trimmed from the last one back; more paid than the new total →
--     'refund_due'. A full one cancels the invoice, as in 024.
--   * cancel_booking(): with an issued invoice, an admin's cancel raises the
--     full credit note in the same transaction. Sales are still refused.
-- Idempotent.

alter table public.credit_notes
  add column if not exists passthrough_amount numeric(12,2) not null default 0
    check (passthrough_amount >= 0);

-- backfill: full credit notes carried the invoice's pass-through in taxable_amount
alter table public.credit_notes disable trigger trg_credit_notes_guard;
update credit_notes c
   set passthrough_amount = i.passthrough_amount,
       taxable_amount     = c.taxable_amount - i.passthrough_amount
  from invoices i
 where i.id = c.invoice_id
   and c.total_amount = i.grand_total
   and c.passthrough_amount = 0
   and i.passthrough_amount > 0;
alter table public.credit_notes enable trigger trg_credit_notes_guard;

-- ------------------------------------------------------------
-- one open draft per invoice: overwrite it, or insert one
-- ------------------------------------------------------------
create or replace function public.save_credit_note_draft(
  p_invoice_id uuid, p_reason text, p_lines jsonb, p_taxable numeric, p_cgst numeric,
  p_sgst numeric, p_igst numeric, p_tcs numeric, p_pass numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select id into v_id from credit_notes where invoice_id = p_invoice_id and status = 'draft' limit 1;
  if found then
    update credit_notes
       set reason = trim(p_reason), line_snapshot = p_lines, taxable_amount = p_taxable,
           cgst_amount = p_cgst, sgst_amount = p_sgst, igst_amount = p_igst,
           tcs_amount = p_tcs, passthrough_amount = p_pass,
           total_amount = p_taxable + p_cgst + p_sgst + p_igst + p_tcs + p_pass
     where id = v_id;
  else
    insert into credit_notes (invoice_id, reason, line_snapshot, taxable_amount, cgst_amount,
                              sgst_amount, igst_amount, tcs_amount, passthrough_amount, total_amount)
    values (p_invoice_id, trim(p_reason), p_lines, p_taxable, p_cgst, p_sgst, p_igst, p_tcs, p_pass,
            p_taxable + p_cgst + p_sgst + p_igst + p_tcs + p_pass)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.save_credit_note_draft(uuid, text, jsonb, numeric, numeric, numeric, numeric, numeric, numeric)
  from public, anon, authenticated;

-- shared checks: admin, reason, invoice locked and issued
create or replace function public.lock_invoice_for_credit(p_invoice_id uuid, p_reason text)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv invoices;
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
  return inv;
end;
$$;
revoke all on function public.lock_invoice_for_credit(uuid, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- full = everything not yet credited, line by line
-- ------------------------------------------------------------
create or replace function public.create_full_credit_note(p_invoice_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv   invoices;
  v_lines jsonb;
  s     record;
begin
  inv := lock_invoice_for_credit(p_invoice_id, p_reason);

  select coalesce(jsonb_agg(x order by pos), '[]'::jsonb) into v_lines from (
    select it.position pos,
           (to_jsonb(it) - 'id' - 'invoice_id') || jsonb_build_object(
             'taxable_value', it.taxable_value - coalesce(c.tx, 0),
             'cgst_amount',   it.cgst_amount   - coalesce(c.cg, 0),
             'sgst_amount',   it.sgst_amount   - coalesce(c.sg, 0),
             'igst_amount',   it.igst_amount   - coalesce(c.ig, 0)) x,
           it.taxable_value - coalesce(c.tx, 0) left_tx
      from invoice_items it
      left join lateral (
        select sum((l->>'taxable_value')::numeric) tx, sum((l->>'cgst_amount')::numeric) cg,
               sum((l->>'sgst_amount')::numeric) sg,   sum((l->>'igst_amount')::numeric) ig
          from credit_notes cn, jsonb_array_elements(cn.line_snapshot) l
         where cn.invoice_id = inv.id and cn.status = 'issued'
           and (l->>'position')::int = it.position) c on true
     where it.invoice_id = inv.id) q
   where left_tx > 0;

  select coalesce(sum(taxable_amount), 0) tx, coalesce(sum(cgst_amount), 0) cg,
         coalesce(sum(sgst_amount), 0) sg,    coalesce(sum(igst_amount), 0) ig,
         coalesce(sum(tcs_amount), 0) tcs,    coalesce(sum(passthrough_amount), 0) pass
    into s
    from credit_notes where invoice_id = inv.id and status = 'issued';

  return save_credit_note_draft(inv.id, p_reason, v_lines,
    inv.taxable_total - s.tx, inv.cgst_amount - s.cg, inv.sgst_amount - s.sg,
    inv.igst_amount - s.ig, inv.tcs_amount - s.tcs, inv.passthrough_amount - s.pass);
end;
$$;
revoke all on function public.create_full_credit_note(uuid, text) from public, anon;
grant execute on function public.create_full_credit_note(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- partial: p_lines = [{"position": 1, "amount": 5000.00}, ...], amount incl. GST + TCS
-- ------------------------------------------------------------
create or replace function public.create_partial_credit_note(p_invoice_id uuid, p_reason text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv     invoices;
  r       record;
  v_intra boolean;
  v_rate  numeric;
  v_x     numeric(12,2);
  v_t     numeric(12,2);
  v_done  numeric(12,2);
  v_lines jsonb := '[]'::jsonb;
  v_tax   numeric(12,2) := 0;
  v_cgst  numeric(12,2) := 0;
  v_sgst  numeric(12,2) := 0;
  v_igst  numeric(12,2) := 0;
  v_tcs   numeric(12,2) := 0;
begin
  inv := lock_invoice_for_credit(p_invoice_id, p_reason);
  if not exists (select 1 from bookings where id = inv.booking_id and status = 'active') then
    raise exception 'partial credit notes need an active booking';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'pick at least one line to credit';
  end if;
  if (select count(*) <> count(distinct l->>'position') from jsonb_array_elements(p_lines) l) then
    raise exception 'a line appears twice';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where not exists (select 1 from invoice_items it
                                 where it.invoice_id = inv.id and not it.is_passthrough
                                   and it.position = (l->>'position')::int)) then
    raise exception 'that line is not on the invoice or cannot be credited';
  end if;

  v_intra := inv.place_of_supply_state_code = inv.supplier_state_code;

  for r in
    select it.*, (l->>'amount')::numeric(12,2) gross
      from jsonb_array_elements(p_lines) l
      join invoice_items it on it.invoice_id = inv.id and it.position = (l->>'position')::int
     order by it.position
  loop
    v_rate := coalesce(r.gst_rate_percent, 0) / 100;
    -- gross = taxable × (1 + GST) plus TCS on taxable (or on taxable + GST)
    v_x := round(coalesce(r.gross, 0) / (1 + v_rate + coalesce(inv.tcs_rate_percent, 0) / 100
              * case when inv.tcs_base = 'incl_gst' then 1 + v_rate else 1 end), 2);
    if v_x <= 0 then raise exception 'credit amounts must be above zero'; end if;

    select coalesce(sum((l->>'taxable_value')::numeric), 0) into v_done
      from credit_notes cn, jsonb_array_elements(cn.line_snapshot) l
     where cn.invoice_id = inv.id and cn.status = 'issued'
       and (l->>'position')::int = r.position;
    if v_done + v_x > r.taxable_value then
      raise exception 'line % can be credited up to % more before GST', r.position, r.taxable_value - v_done;
    end if;

    v_t := round(v_x * v_rate, 2);   -- same rounding and split as issue_invoice (020)
    v_lines := v_lines || jsonb_build_object(
      'position', r.position, 'description', r.description, 'hsn_sac', r.hsn_sac,
      'is_passthrough', false, 'gst_rate_percent', r.gst_rate_percent, 'taxable_value', v_x,
      'cgst_amount', case when v_intra then round(v_t / 2, 2) else 0 end,
      'sgst_amount', case when v_intra then v_t - round(v_t / 2, 2) else 0 end,
      'igst_amount', case when v_intra then 0 else v_t end);
    v_tax  := v_tax + v_x;
    v_cgst := v_cgst + case when v_intra then round(v_t / 2, 2) else 0 end;
    v_sgst := v_sgst + case when v_intra then v_t - round(v_t / 2, 2) else 0 end;
    v_igst := v_igst + case when v_intra then 0 else v_t end;
  end loop;

  if inv.tcs_rate_percent is not null then
    v_tcs := round((v_tax + case when inv.tcs_base = 'incl_gst' then v_cgst + v_sgst + v_igst else 0 end)
                   * inv.tcs_rate_percent / 100, 2);
  end if;

  return save_credit_note_draft(inv.id, p_reason, v_lines, v_tax, v_cgst, v_sgst, v_igst, v_tcs, 0);
end;
$$;
revoke all on function public.create_partial_credit_note(uuid, text, jsonb) from public, anon;
grant execute on function public.create_partial_credit_note(uuid, text, jsonb) to authenticated;

-- ------------------------------------------------------------
-- 019's guard, except issue_credit_note may take the total below what's paid
-- (the difference becomes refund_due)
-- ------------------------------------------------------------
create or replace function public.guard_booking_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_paid       numeric(12,2);
  v_milestones numeric(12,2);
begin
  if new.total_amount < old.total_amount then
    if coalesce(current_setting('app.crediting', true), '') <> 'on' then
      select coalesce(sum(amount), 0) into v_paid
        from payments where booking_id = new.id;
      if new.total_amount < v_paid then
        raise exception 'booking total % cannot drop below payments already received (%)',
          new.total_amount, v_paid;
      end if;
    end if;

    select coalesce(sum(amount), 0) into v_milestones
      from payment_milestones where booking_id = new.id;
    if new.total_amount < v_milestones then
      raise exception 'booking total % cannot drop below its milestones (%)',
        new.total_amount, v_milestones;
    end if;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 024's issue_credit_note + pass-through in the sum + partial → booking total
-- ------------------------------------------------------------
create or replace function public.issue_credit_note(p_credit_note_id uuid)
returns public.credit_notes language plpgsql security definer set search_path = public as $$
declare
  cn       credit_notes;
  inv      invoices;
  b        bookings;
  m        record;
  v_fy     text := fy_of(today_ist());
  v_credit numeric(12,2);
  v_new    numeric(12,2);
  v_paid   numeric(12,2);
  v_excess numeric(12,2);
begin
  if not app.has_role(array['super_admin','admin']) then
    raise exception 'only admins can issue credit notes';
  end if;
  select * into cn from credit_notes where id = p_credit_note_id for update;
  if not found then raise exception 'credit note not found'; end if;
  -- lock the invoice so two credit notes can't both pass the cap check
  select * into inv from invoices where id = cn.invoice_id for update;
  if cn.status <> 'draft' then raise exception 'credit note already issued'; end if;
  if inv.status not in ('issued','paid') then
    raise exception 'credit notes need an issued invoice';
  end if;
  if cn.total_amount <> cn.taxable_amount + cn.cgst_amount + cn.sgst_amount
                        + cn.igst_amount + cn.tcs_amount + cn.passthrough_amount then
    raise exception 'credit note total does not add up';
  end if;

  select coalesce(sum(total_amount), 0) into v_credit
    from credit_notes where invoice_id = inv.id and status = 'issued';
  if v_credit + cn.total_amount > inv.grand_total then
    raise exception 'credit notes would total % but the invoice is %',
      v_credit + cn.total_amount, inv.grand_total;
  end if;

  perform set_config('app.issuing', 'on', true);
  update credit_notes
     set credit_note_no = next_doc_number('credit_note', v_fy),
         fy             = v_fy,
         issue_date     = today_ist(),
         status         = 'issued',
         issued_by      = app.current_profile_id()
   where id = cn.id
   returning * into cn;
  perform set_config('app.issuing', 'off', true);

  if v_credit + cn.total_amount = inv.grand_total then
    update invoices set status = 'cancelled' where id = inv.id;
  else
    -- partial: the booking now costs less
    select * into b from bookings where id = inv.booking_id for update;
    v_new := b.total_amount - cn.total_amount;

    -- milestones must still fit: trim from the last one back
    select coalesce(sum(amount), 0) - v_new into v_excess
      from payment_milestones where booking_id = b.id;
    for m in select id, amount from payment_milestones where booking_id = b.id
              order by position desc, created_at desc loop
      exit when v_excess <= 0;
      if m.amount <= v_excess then
        delete from payment_milestones where id = m.id;
        v_excess := v_excess - m.amount;
      else
        update payment_milestones set amount = amount - v_excess where id = m.id;
        v_excess := 0;
      end if;
    end loop;

    select coalesce(sum(amount), 0) into v_paid from payments where booking_id = b.id;
    perform set_config('app.crediting', 'on', true);
    update bookings
       set total_amount   = v_new,
           payment_status = case when v_paid > v_new then 'refund_due'
                                 when v_paid = v_new and v_paid > 0 then 'paid'
                                 else payment_status end
     where id = b.id;
    perform set_config('app.crediting', 'off', true);
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'credit_note.issue', 'credit_notes', cn.id,
          jsonb_build_object('credit_note_no', cn.credit_note_no, 'invoice_no', inv.invoice_no,
                             'total', cn.total_amount, 'booking_total', v_new));
  return cn;
end;
$$;
revoke all on function public.issue_credit_note(uuid) from public, anon;
grant execute on function public.issue_credit_note(uuid) to authenticated;

-- ------------------------------------------------------------
-- 026's cancel_booking, except an admin's cancel credits issued invoices
-- ------------------------------------------------------------
create or replace function public.cancel_booking(p_booking_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  b      bookings;
  v_inv  uuid;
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

  for v_inv in select id from invoices where booking_id = b.id and status in ('issued','paid') loop
    if not app.has_role(array['super_admin','admin']) then
      raise exception 'booking has an issued invoice — an admin must cancel it';
    end if;
    perform issue_credit_note(create_full_credit_note(v_inv, p_reason));
  end loop;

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
