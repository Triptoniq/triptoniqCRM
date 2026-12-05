-- 059: a partial credit note can't credit everything left on the invoice.
--   issue_credit_note() (053) treats any credit note that brings the credits up
--   to the invoice total as a full one: it cancels the invoice and leaves the
--   booking total alone (a full credit note reverses the invoice for
--   re-invoicing). So a partial that happened to cover the rest — e.g. the
--   whole fare typed into the Partial tab — cancelled the invoice instead of
--   lowering the booking total. Now refused: use a full credit note, or cancel
--   the booking. Over the rest by paise (TCS / GST rounding) is refused here
--   too, with the same message, instead of at issue.
--   create_partial_credit_note() is 053's plus the check before the save.
-- Idempotent.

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

  -- 059: reaching the invoice total would issue as a full credit note
  select coalesce(sum(total_amount), 0) into v_done
    from credit_notes where invoice_id = inv.id and status = 'issued';
  if v_done + v_tax + v_cgst + v_sgst + v_igst + v_tcs >= inv.grand_total then
    raise exception 'a partial credit note cannot credit the whole invoice';
  end if;

  return save_credit_note_draft(inv.id, p_reason, v_lines, v_tax, v_cgst, v_sgst, v_igst, v_tcs, 0);
end;
$$;
revoke all on function public.create_partial_credit_note(uuid, text, jsonb) from public, anon;
grant execute on function public.create_partial_credit_note(uuid, text, jsonb) to authenticated;
