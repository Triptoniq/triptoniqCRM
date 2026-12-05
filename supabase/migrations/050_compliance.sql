-- 050: M12 DPDP compliance (Sprint 3 Days 35–36). Policy text is a DRAFT for
-- legal review (founder 2026-10-07); versions live in the app
-- (src/lib/policies.ts) and every consent records the version agreed to.
--   * consent_records: append-only history per customer. A proposal accept
--     with consent writes a 'granted' row (trigger; existing accepts
--     backfilled). Admins record a withdrawal with record_consent_withdrawal().
--     Latest row per customer = current state (Customers CONSENT column).
--   * dsr_requests: data-subject requests (access / correction / erasure /
--     withdraw consent / grievance) with a due date, handled by admins.
--     Fulfilment is manual in v1.
--   * audit_log: staff may insert only as themselves (was: any actor). The
--     app logs sensitive reads (customer page, invoice/credit-note PDF,
--     passports) as 'read:<table>'.
-- Idempotent.

create table if not exists public.consent_records (
  id             uuid primary key default gen_random_uuid(),
  member_id      uuid not null references public.members(id),
  granted        boolean not null,
  policy_version text,
  source         text not null check (source in ('public_proposal','staff')),
  proposal_id    uuid unique references public.proposals(id),
  note           text check (note is null or length(note) <= 500),
  recorded_by    uuid references public.profiles(id),
  created_at     timestamptz not null default now()
);
create index if not exists idx_consent_records_member on public.consent_records (member_id, created_at desc);

alter table public.consent_records enable row level security;
drop policy if exists consent_records_select on public.consent_records;
create policy consent_records_select on public.consent_records for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
revoke all on public.consent_records from anon, public;
revoke insert, update, delete on public.consent_records from authenticated;

-- Accept with consent (public_respond_proposal sets accept_consent_at) → granted.
create or replace function public.record_proposal_consent()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.accept_consent_at is not null and old.accept_consent_at is null and new.member_id is not null then
    insert into consent_records (member_id, granted, policy_version, source, proposal_id, created_at)
    values (new.member_id, true, new.accept_consent_text_version, 'public_proposal', new.id, new.accept_consent_at)
    on conflict (proposal_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public.record_proposal_consent() from public, anon, authenticated;

drop trigger if exists trg_proposals_consent on public.proposals;
create trigger trg_proposals_consent
  after update of accept_consent_at on public.proposals
  for each row execute function public.record_proposal_consent();

insert into public.consent_records (member_id, granted, policy_version, source, proposal_id, created_at)
select p.member_id, true, p.accept_consent_text_version, 'public_proposal', p.id, p.accept_consent_at
  from public.proposals p
 where p.accept_consent_at is not null and p.member_id is not null
on conflict (proposal_id) do nothing;

-- A customer withdraws consent (phone, email, DSR). Admins only.
create or replace function public.record_consent_withdrawal(p_member_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not app.has_role(array['super_admin','admin']) then
    raise exception 'not permitted';
  end if;
  if not exists (select 1 from members where id = p_member_id and deleted_at is null) then
    raise exception 'customer not found';
  end if;
  insert into consent_records (member_id, granted, source, note, recorded_by)
  values (p_member_id, false, 'staff', nullif(trim(p_note), ''), app.current_profile_id());
  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'consent.withdrawn', 'members', p_member_id, jsonb_build_object('note', p_note));
end;
$$;
revoke all on function public.record_consent_withdrawal(uuid, text) from public, anon;
grant execute on function public.record_consent_withdrawal(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- Data-subject requests
-- ------------------------------------------------------------
create table if not exists public.dsr_requests (
  id              uuid primary key default gen_random_uuid(),
  member_id       uuid references public.members(id),
  requester_name  text not null check (length(trim(requester_name)) between 1 and 160),
  contact         text not null check (length(trim(contact)) between 3 and 200),
  kind            text not null check (kind in ('access','correction','erasure','withdraw_consent','grievance')),
  details         text check (details is null or length(details) <= 2000),
  received_on     date not null default ((now() at time zone 'Asia/Kolkata')::date),
  due_on          date not null,
  status          text not null default 'open' check (status in ('open','in_progress','done','rejected')),
  resolution      text check (resolution is null or length(resolution) <= 2000),
  handled_by      uuid references public.profiles(id),
  closed_at       timestamptz,
  created_by      uuid references public.profiles(id) default app.current_profile_id(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_dsr_requests_open on public.dsr_requests (due_on) where status in ('open','in_progress');

drop trigger if exists trg_dsr_requests_updated_at on public.dsr_requests;
create trigger trg_dsr_requests_updated_at
  before update on public.dsr_requests
  for each row execute function public.set_updated_at();

-- due_on = received + 30 days unless given; closing stamps who and when.
create or replace function public.stamp_dsr_request()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.due_on is null then
    new.due_on := new.received_on + 30;
  end if;
  if new.status in ('done','rejected') and (tg_op = 'INSERT' or old.status not in ('done','rejected')) then
    new.closed_at := now();
    new.handled_by := app.current_profile_id();
  elsif new.status in ('open','in_progress') then
    new.closed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_dsr_request() from public, anon, authenticated;

drop trigger if exists trg_dsr_requests_stamp on public.dsr_requests;
create trigger trg_dsr_requests_stamp
  before insert or update on public.dsr_requests
  for each row execute function public.stamp_dsr_request();

alter table public.dsr_requests enable row level security;
drop policy if exists dsr_requests_all on public.dsr_requests;
create policy dsr_requests_all on public.dsr_requests for all
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));
revoke all on public.dsr_requests from anon, public;
revoke delete on public.dsr_requests from authenticated;

-- ------------------------------------------------------------
-- audit_log: staff insert only as themselves (definer functions and the
-- service role are unaffected).
-- ------------------------------------------------------------
drop policy if exists audit_log_insert on public.audit_log;
create policy audit_log_insert on public.audit_log for insert
  with check (app.is_active_staff() and actor_profile_id = app.current_profile_id());
