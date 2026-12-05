-- 020_invoices.sql — GST invoices + credit notes with gapless FY numbering
-- (brief §1.18, §3, §4 · PLAN Day 6).
--   * numbers ('T/26-27/0142', 'T-CN/26-27/0007') assigned ONLY inside
--     issue_invoice()/issue_credit_note(); drafts carry null → no gaps
--   * issue date / FY are taken in IST, not server UTC
--   * issue re-snapshots the customer's billing details and recomputes every
--     tax amount and total from the lines — draft totals are never trusted
--   * issued documents are frozen (trigger); corrections go via credit notes
--   * no DELETE on invoices / credit_notes for anyone (cancel is a status);
--     lines of a DRAFT invoice may be deleted so drafts stay editable
--   * RLS per brief §4: super_admin/admin all · sales own bookings · ops S
-- Idempotent.

-- ------------------------------------------------------------
-- Indian FY helpers
-- ------------------------------------------------------------
create or replace function public.fy_of(p_date date)
returns text language sql immutable as $$
  select case when extract(month from p_date) >= 4
    then to_char(p_date, 'YY') || '-' || to_char(p_date + interval '1 year', 'YY')
    else to_char(p_date - interval '1 year', 'YY') || '-' || to_char(p_date, 'YY')
  end;
$$;

create or replace function public.today_ist()
returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

-- ------------------------------------------------------------
-- doc_sequences — statutory, per (doc_type, FY). No default rows: the owner
-- seeds FY 26-27 to continue the filed count. Missing row blocks issuing.
-- ------------------------------------------------------------
create table if not exists public.doc_sequences (
  doc_type   text not null check (doc_type in ('invoice','credit_note')),
  fy         text not null check (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_value integer not null check (last_value >= 0),
  seeded_at  timestamptz not null default now(),
  seeded_by  uuid references public.profiles(id),
  primary key (doc_type, fy)
);

alter table public.doc_sequences enable row level security;
drop policy if exists doc_sequences_select on public.doc_sequences;
create policy doc_sequences_select on public.doc_sequences for select
  using (app.has_role(array['super_admin','admin']));
revoke all on public.doc_sequences from anon, public;
revoke insert, update, delete on public.doc_sequences from authenticated;

-- Internal only — called inside the issuing transaction so a number is never
-- consumed without its document committing. UPDATE … RETURNING holds the row
-- lock to COMMIT, so concurrent issuers get n, n+1; a rollback undoes it.
create or replace function public.next_doc_number(p_doc_type text, p_fy text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v int;
begin
  update doc_sequences
     set last_value = last_value + 1
   where doc_type = p_doc_type and fy = p_fy
   returning last_value into v;
  if v is null then
    raise exception 'doc sequence %/% NOT SEEDED — the super admin must set the last filed number first',
      p_doc_type, p_fy;
  end if;
  return case p_doc_type
           when 'invoice'     then 'T/'    || p_fy || '/' || lpad(v::text, 4, '0')
           when 'credit_note' then 'T-CN/' || p_fy || '/' || lpad(v::text, 4, '0')
         end;
end;
$$;
revoke all on function public.next_doc_number(text, text) from public, anon, authenticated;

-- Super admin (or SQL Editor, auth.uid() null): set the last number already
-- filed for an FY. Allowed until the first system document of that FY exists.
create or replace function public.seed_doc_sequence(p_doc_type text, p_fy text, p_last_value integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not app.has_role(array['super_admin']) then
    raise exception 'only super_admin may seed document numbers';
  end if;
  if p_last_value is null or p_last_value < 0 then
    raise exception 'last filed number must be 0 or more';
  end if;
  if p_doc_type = 'invoice' and exists (
       select 1 from invoices where fy = p_fy and invoice_no is not null)
  or p_doc_type = 'credit_note' and exists (
       select 1 from credit_notes where fy = p_fy and credit_note_no is not null) then
    raise exception '% numbering for FY % is already in use and cannot be changed', p_doc_type, p_fy;
  end if;

  insert into doc_sequences (doc_type, fy, last_value, seeded_at, seeded_by)
  values (p_doc_type, p_fy, p_last_value, now(), app.current_profile_id())
  on conflict (doc_type, fy) do update
     set last_value = excluded.last_value,
         seeded_at  = excluded.seeded_at,
         seeded_by  = excluded.seeded_by;

  insert into audit_log (actor_profile_id, action, entity_table, detail)
  values (app.current_profile_id(), 'doc_sequence.seed', 'doc_sequences',
          jsonb_build_object('doc_type', p_doc_type, 'fy', p_fy, 'last_value', p_last_value));
end;
$$;
revoke all on function public.seed_doc_sequence(text, text, integer) from public, anon;
grant execute on function public.seed_doc_sequence(text, text, integer) to authenticated; -- role check inside

-- ------------------------------------------------------------
-- invoices / invoice_items / credit_notes (brief §1.18)
-- ------------------------------------------------------------
create table if not exists public.invoices (
  id                         uuid primary key default gen_random_uuid(),
  booking_id                 uuid not null references public.bookings(id),
  invoice_no                 text unique,
  fy                         text,
  status                     text not null default 'draft'
                               check (status in ('draft','issued','paid','cancelled')),
  shape                      text not null
                               check (shape in ('domestic_tour','international_tour','air_service_fee')),
  issue_date                 date,
  supplier_name              text not null default 'TRIPTONIQ PRIVATE LIMITED',
  supplier_address           text not null default 'Delhi',
  supplier_state_code        text not null default '07',
  supplier_gstin             text not null default '07AAMCT3204C1ZP',
  recipient_name             text not null,
  recipient_address          text,
  recipient_state_code       text,
  recipient_gstin            text,
  place_of_supply_state_code text,   -- required at issue (defaults to the customer's state)
  reverse_charge             boolean not null default false,
  taxable_total              numeric(12,2) not null default 0,
  cgst_amount                numeric(12,2) not null default 0,
  sgst_amount                numeric(12,2) not null default 0,
  igst_amount                numeric(12,2) not null default 0,
  tcs_rate_percent           numeric(6,3) check (tcs_rate_percent is null or tcs_rate_percent >= 0),
  tcs_base                   text check (tcs_base in ('taxable','incl_gst')),
  tcs_amount                 numeric(12,2) not null default 0,
  passthrough_amount         numeric(12,2) not null default 0,
  grand_total                numeric(12,2) not null default 0,
  amount_in_words            text,   -- filled by the PDF step (Day 8)
  tax_rules_fy               text,
  paid_at                    timestamptz,
  pdf_path                   text,
  created_by                 uuid references public.profiles(id) default app.current_profile_id(),
  issued_by                  uuid references public.profiles(id),
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  check ((tcs_rate_percent is null) = (tcs_base is null))
);

create index if not exists idx_invoices_booking on public.invoices (booking_id);
create index if not exists idx_invoices_fy_status on public.invoices (fy, status);

create table if not exists public.invoice_items (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references public.invoices(id) on delete cascade,
  position         integer not null,
  description      text not null check (length(trim(description)) > 0),
  hsn_sac          text default '9985',
  is_passthrough   boolean not null default false,
  taxable_value    numeric(12,2) not null check (taxable_value >= 0),
  gst_rate_percent numeric(6,3) check (gst_rate_percent is null or gst_rate_percent >= 0),
  cgst_amount      numeric(12,2) not null default 0,
  sgst_amount      numeric(12,2) not null default 0,
  igst_amount      numeric(12,2) not null default 0,
  unique (invoice_id, position),
  check (is_passthrough or hsn_sac is not null),
  check (not is_passthrough or coalesce(gst_rate_percent, 0) = 0)
);

create table if not exists public.credit_notes (
  id              uuid primary key default gen_random_uuid(),
  invoice_id      uuid not null references public.invoices(id),
  credit_note_no  text unique,
  fy              text,
  status          text not null default 'draft' check (status in ('draft','issued')),
  issue_date      date,
  reason          text not null check (length(trim(reason)) > 0),
  line_snapshot   jsonb not null,
  taxable_amount  numeric(12,2) not null check (taxable_amount >= 0),
  cgst_amount     numeric(12,2) not null default 0 check (cgst_amount >= 0),
  sgst_amount     numeric(12,2) not null default 0 check (sgst_amount >= 0),
  igst_amount     numeric(12,2) not null default 0 check (igst_amount >= 0),
  tcs_amount      numeric(12,2) not null default 0 check (tcs_amount >= 0),
  total_amount    numeric(12,2) not null check (total_amount > 0),
  amount_in_words text,
  pdf_path        text,
  created_by      uuid references public.profiles(id) default app.current_profile_id(),
  issued_by       uuid references public.profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_credit_notes_invoice on public.credit_notes (invoice_id);

drop trigger if exists trg_invoices_updated_at on public.invoices;
create trigger trg_invoices_updated_at
  before update on public.invoices
  for each row execute function public.set_updated_at();

drop trigger if exists trg_credit_notes_updated_at on public.credit_notes;
create trigger trg_credit_notes_updated_at
  before update on public.credit_notes
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Immutability. Only the issue functions may assign numbers / move a draft
-- to 'issued'; they set the transaction-local flag app.issuing = 'on'.
-- ------------------------------------------------------------
create or replace function public.guard_invoice()
returns trigger language plpgsql as $$
declare
  v_issuing boolean := coalesce(current_setting('app.issuing', true), '') = 'on';
  v_free    text[]  := array['status','paid_at','pdf_path','updated_at'];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.invoice_no is not null or new.fy is not null
       or new.issue_date is not null or new.issued_by is not null then
      raise exception 'invoices are created as drafts; numbers are assigned by issue_invoice()';
    end if;
    return new;
  end if;

  if new.booking_id <> old.booking_id then
    raise exception 'an invoice cannot move to another booking';
  end if;

  if old.status = 'draft' then
    if not v_issuing and (
         new.status in ('issued','paid')
      or (new.invoice_no, new.fy, new.issue_date, new.issued_by)
           is distinct from (old.invoice_no, old.fy, old.issue_date, old.issued_by)) then
      raise exception 'use issue_invoice() to issue an invoice';
    end if;
    return new;
  end if;

  -- issued / paid / cancelled: particulars and money are frozen
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'issued invoice % is immutable — corrections go through a credit note', old.invoice_no;
  end if;
  if new.status <> old.status and not (
       (old.status = 'issued' and new.status in ('paid','cancelled'))
    or (old.status = 'paid'   and new.status = 'cancelled')) then
    raise exception 'invoice status cannot go from % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_invoices_guard on public.invoices;
create trigger trg_invoices_guard
  before insert or update on public.invoices
  for each row execute function public.guard_invoice();

-- lines can only change while their invoice is a draft
create or replace function public.guard_invoice_item()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  if tg_op = 'UPDATE' and new.invoice_id <> old.invoice_id then
    raise exception 'an invoice line cannot move to another invoice';
  end if;
  select status into v_status from invoices
   where id = case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
  if v_status is distinct from 'draft' and v_status is not null then
    raise exception 'lines of an issued invoice cannot change';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.guard_invoice_item() from public, anon, authenticated;

drop trigger if exists trg_invoice_items_guard on public.invoice_items;
create trigger trg_invoice_items_guard
  before insert or update or delete on public.invoice_items
  for each row execute function public.guard_invoice_item();

create or replace function public.guard_credit_note()
returns trigger language plpgsql as $$
declare
  v_issuing boolean := coalesce(current_setting('app.issuing', true), '') = 'on';
  v_free    text[]  := array['pdf_path','updated_at'];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.credit_note_no is not null or new.fy is not null
       or new.issue_date is not null or new.issued_by is not null then
      raise exception 'credit notes are created as drafts; numbers are assigned by issue_credit_note()';
    end if;
    return new;
  end if;
  if new.invoice_id <> old.invoice_id then
    raise exception 'a credit note cannot move to another invoice';
  end if;
  if old.status = 'draft' then
    if not v_issuing and (
         new.status = 'issued'
      or (new.credit_note_no, new.fy, new.issue_date, new.issued_by)
           is distinct from (old.credit_note_no, old.fy, old.issue_date, old.issued_by)) then
      raise exception 'use issue_credit_note() to issue a credit note';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'issued credit note % is immutable', old.credit_note_no;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_credit_notes_guard on public.credit_notes;
create trigger trg_credit_notes_guard
  before insert or update on public.credit_notes
  for each row execute function public.guard_credit_note();

-- ------------------------------------------------------------
-- Who may issue: admins, or sales on a booking they own.
-- ------------------------------------------------------------
create or replace function app.can_bill_booking(p_booking_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select app.has_role(array['super_admin','admin'])
      or (app.has_role(array['sales']) and exists (
            select 1 from bookings
             where id = p_booking_id and owner_profile_id = app.current_profile_id()));
$$;

-- ------------------------------------------------------------
-- issue_invoice: lock → validate → snapshot customer → recompute tax and
-- totals from the lines → number → audit. One transaction.
-- Tax split: supplier state = place of supply → CGST+SGST, else IGST.
-- Rates come from the lines / tcs_rate_percent (set by the app from tax_rules).
-- ------------------------------------------------------------
create or replace function public.issue_invoice(p_invoice_id uuid)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv      invoices;
  m        members;
  v_today  date := today_ist();
  v_fy     text := fy_of(today_ist());
  v_intra  boolean;
  v_tax    numeric(12,2);
  v_gst    numeric(12,2);
  v_tcs    numeric(12,2) := 0;
begin
  select * into inv from invoices where id = p_invoice_id for update;
  if not found then raise exception 'invoice not found'; end if;
  if not app.can_bill_booking(inv.booking_id) then
    raise exception 'not permitted to issue invoices on this booking';
  end if;
  if inv.status <> 'draft' then raise exception 'invoice already issued'; end if;
  if not exists (select 1 from invoice_items where invoice_id = inv.id) then
    raise exception 'an invoice needs at least one line';
  end if;

  select mm.* into m from members mm join bookings b on b.member_id = mm.id
   where b.id = inv.booking_id;
  if m.billing_address is null or m.state_code is null then
    raise exception 'recipient billing particulars missing — capture address + state code before issue';
  end if;

  v_intra := coalesce(inv.place_of_supply_state_code, m.state_code) = inv.supplier_state_code;

  perform set_config('app.issuing', 'on', true);

  update invoice_items it
     set cgst_amount = case when v_intra then round(x.tax / 2, 2) else 0 end,
         sgst_amount = case when v_intra then x.tax - round(x.tax / 2, 2) else 0 end,
         igst_amount = case when v_intra then 0 else x.tax end
    from (select id,
                 case when is_passthrough then 0
                      else round(taxable_value * coalesce(gst_rate_percent, 0) / 100, 2)
                 end as tax
            from invoice_items where invoice_id = inv.id) x
   where it.id = x.id;

  select coalesce(sum(taxable_value) filter (where not is_passthrough), 0),
         coalesce(sum(cgst_amount + sgst_amount + igst_amount), 0)
    into v_tax, v_gst
    from invoice_items where invoice_id = inv.id;

  if inv.tcs_rate_percent is not null then
    v_tcs := round((v_tax + case when inv.tcs_base = 'incl_gst' then v_gst else 0 end)
                   * inv.tcs_rate_percent / 100, 2);
  end if;

  update invoices i
     set recipient_name             = m.name,
         recipient_address          = m.billing_address,
         recipient_state_code       = m.state_code,
         recipient_gstin            = m.gstin,
         place_of_supply_state_code = coalesce(i.place_of_supply_state_code, m.state_code),
         taxable_total      = v_tax,
         cgst_amount        = s.cgst,
         sgst_amount        = s.sgst,
         igst_amount        = s.igst,
         tcs_amount         = v_tcs,
         passthrough_amount = s.pass,
         grand_total        = v_tax + v_gst + v_tcs + s.pass,
         tax_rules_fy       = v_fy,
         invoice_no         = next_doc_number('invoice', v_fy),  -- lock held to COMMIT
         fy                 = v_fy,
         issue_date         = v_today,
         status             = 'issued',
         issued_by          = app.current_profile_id()
    from (select coalesce(sum(cgst_amount), 0) cgst,
                 coalesce(sum(sgst_amount), 0) sgst,
                 coalesce(sum(igst_amount), 0) igst,
                 coalesce(sum(taxable_value) filter (where is_passthrough), 0) pass
            from invoice_items where invoice_id = inv.id) s
   where i.id = inv.id
   returning i.* into inv;

  perform set_config('app.issuing', 'off', true);

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'invoice.issue', 'invoices', inv.id,
          jsonb_build_object('invoice_no', inv.invoice_no, 'grand_total', inv.grand_total));
  return inv;
end;
$$;
revoke all on function public.issue_invoice(uuid) from public, anon;
grant execute on function public.issue_invoice(uuid) to authenticated;

-- issue_credit_note: same shape. The invoice must be issued/paid, and all
-- issued credit notes together can't exceed the invoice's grand total.
create or replace function public.issue_credit_note(p_credit_note_id uuid)
returns public.credit_notes language plpgsql security definer set search_path = public as $$
declare
  cn       credit_notes;
  inv      invoices;
  v_fy     text := fy_of(today_ist());
  v_credit numeric(12,2);
begin
  select * into cn from credit_notes where id = p_credit_note_id for update;
  if not found then raise exception 'credit note not found'; end if;
  -- lock the invoice so two credit notes can't both pass the cap check
  select * into inv from invoices where id = cn.invoice_id for update;
  if not app.can_bill_booking(inv.booking_id) then
    raise exception 'not permitted to issue credit notes on this booking';
  end if;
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

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'credit_note.issue', 'credit_notes', cn.id,
          jsonb_build_object('credit_note_no', cn.credit_note_no,
                             'invoice_no', inv.invoice_no, 'total', cn.total_amount));
  return cn;
end;
$$;
revoke all on function public.issue_credit_note(uuid) from public, anon;
grant execute on function public.issue_credit_note(uuid) to authenticated;

-- ------------------------------------------------------------
-- RLS (brief §4): super_admin/admin all · sales S,I,U(drafts) on own
-- bookings · ops S. No DELETE policies on invoices / credit_notes.
-- ------------------------------------------------------------
alter table public.invoices      enable row level security;
alter table public.invoice_items enable row level security;
alter table public.credit_notes  enable row level security;

drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select
  using (app.has_role(array['ops']) or app.can_bill_booking(booking_id));

drop policy if exists invoices_insert on public.invoices;
create policy invoices_insert on public.invoices for insert
  with check (app.can_bill_booking(booking_id));

drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update
  using (app.has_role(array['super_admin','admin'])
         or (status = 'draft' and app.can_bill_booking(booking_id)))
  with check (app.has_role(array['super_admin','admin'])
              or (status = 'draft' and app.can_bill_booking(booking_id)));

drop policy if exists invoice_items_select on public.invoice_items;
create policy invoice_items_select on public.invoice_items for select
  using (exists (select 1 from public.invoices i where i.id = invoice_id));  -- invoices RLS applies

drop policy if exists invoice_items_write on public.invoice_items;
create policy invoice_items_write on public.invoice_items for all
  using (exists (select 1 from public.invoices i
                  where i.id = invoice_id and i.status = 'draft'
                    and app.can_bill_booking(i.booking_id)))
  with check (exists (select 1 from public.invoices i
                       where i.id = invoice_id and i.status = 'draft'
                         and app.can_bill_booking(i.booking_id)));

drop policy if exists credit_notes_select on public.credit_notes;
create policy credit_notes_select on public.credit_notes for select
  using (exists (select 1 from public.invoices i where i.id = invoice_id));  -- invoices RLS applies

drop policy if exists credit_notes_insert on public.credit_notes;
create policy credit_notes_insert on public.credit_notes for insert
  with check (exists (select 1 from public.invoices i
                       where i.id = invoice_id and app.can_bill_booking(i.booking_id)));

drop policy if exists credit_notes_update on public.credit_notes;
create policy credit_notes_update on public.credit_notes for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

revoke all on public.invoices, public.invoice_items, public.credit_notes from anon, public;
revoke delete on public.invoices, public.credit_notes from authenticated;
