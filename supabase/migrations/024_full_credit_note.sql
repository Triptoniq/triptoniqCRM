-- 024: full credit notes.
--   * create_full_credit_note(invoice, reason): a draft that credits the whole
--     invoice. Admins only. A second call while the draft is open returns the
--     same draft (double click); once one is issued, it is refused.
--   * issue_credit_note(): now admins only (was can_bill_booking, i.e. sales
--     on own bookings too). When the issued credit notes reach the invoice's
--     grand total, the invoice is marked cancelled, so the booking can be
--     invoiced again (022 only refuses while a non-cancelled invoice exists).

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

  select id into v_id from credit_notes where invoice_id = inv.id and status = 'draft';
  if found then return v_id; end if;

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

-- same as 020 except: admins only, and a fully credited invoice is cancelled
create or replace function public.issue_credit_note(p_credit_note_id uuid)
returns public.credit_notes language plpgsql security definer set search_path = public as $$
declare
  cn       credit_notes;
  inv      invoices;
  v_fy     text := fy_of(today_ist());
  v_credit numeric(12,2);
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
                        + cn.igst_amount + cn.tcs_amount then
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
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'credit_note.issue', 'credit_notes', cn.id,
          jsonb_build_object('credit_note_no', cn.credit_note_no,
                             'invoice_no', inv.invoice_no, 'total', cn.total_amount));
  return cn;
end;
$$;
revoke all on function public.issue_credit_note(uuid) from public, anon;
grant execute on function public.issue_credit_note(uuid) to authenticated;
