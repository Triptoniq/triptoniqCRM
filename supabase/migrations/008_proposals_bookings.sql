-- 008_proposals_bookings.sql — Travis CRM Slice 4: Proposals + minimal Bookings core + Payments
-- Per docs/briefs/db-sprint1.md §1.12–1.15, §1.17, §4 matrix, §7 rules 4/5.
-- Conventions: app.* helpers (001), hardened NULL-uid trust test (004/006),
-- deny-by-default RLS, zero anon table grants, next_internal_id kinds
-- 'proposal'/'booking', audit_log rows from SECURITY DEFINER RPCs.
-- Public access ONLY via token RPCs: sha256 hash stored, raw token returned
-- exactly once by issue_proposal_token(). Rate limiting: per-token hourly
-- window counter columns on proposal_tokens (simplest thing satisfying the
-- "token-hashed lookup, expiry, rate limit, audit" rule; route-level durable
-- rate limit still applies on top).
-- Idempotent. Postgres 17 / Supabase.

-- ============================================================
-- 0. Internal id generator split: app.next_internal_id() core (NO grants —
--    reachable only through SECURITY DEFINER functions), public wrapper keeps
--    the 004 trust/staff check unchanged. Needed because proposal-accept is an
--    anon-triggered RPC that must mint a TTB booking number.
-- ============================================================
create or replace function app.next_internal_id(p_kind text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_next   bigint;
begin
  update id_sequences
     set current_value = current_value + 1,
         updated_at = now()
   where kind = p_kind
     and current_value is not null
   returning prefix, current_value
    into v_prefix, v_next;

  if v_next is null then
    if not exists (select 1 from id_sequences where kind = p_kind) then
      raise exception 'unknown internal id kind: %', p_kind;
    end if;
    raise exception 'id sequence "%" is NOT SEEDED — owner must call seed_id_sequence() with the current max before any % id can be generated', p_kind, p_kind;
  end if;

  return v_prefix || '-25' || lpad(v_next::text, greatest(6, length(v_next::text)), '0');
end;
$$;

revoke all on function app.next_internal_id(text) from public, anon, authenticated;

create or replace function public.next_internal_id(p_kind text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Trusted context = NULL uid AND not a PostgREST user role; everything
  -- else must be active staff (004 pattern, unchanged).
  if not (auth.uid() is null
          and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated'))
     and not app.is_active_staff() then
    raise exception 'only active staff may generate internal ids';
  end if;
  return app.next_internal_id(p_kind);
end;
$$;

revoke all on function public.next_internal_id(text) from public, anon;
grant execute on function public.next_internal_id(text) to authenticated;

-- ============================================================
-- 1. bookings (brief §1.15 minimal — no trip_id in Sprint 1)
--    Created before proposals so proposals.booking_id can FK it.
-- ============================================================
create table if not exists public.bookings (
  id                uuid primary key default gen_random_uuid(),
  booking_no        text not null unique default public.next_internal_id('booking'),
  member_id         uuid not null references public.members(id),
  proposal_id       uuid,        -- FK added below (proposals created later in this file)
  enquiry_id        uuid references public.enquiries(id),
  type              text not null check (type in ('tour','flight','service')),
  description       text not null,
  total_amount      numeric(12,2) not null check (total_amount >= 0),
  fare_amount       numeric(12,2),
  markup_amount     numeric(12,2),
  service_fee       numeric(12,2),
  status            text not null default 'active' check (status in ('active','cancelled','completed')),
  cancellation_note text,
  payment_status    text not null default 'unpaid' check (payment_status in ('unpaid','partial','paid','refund_due')),
  travel_start      date,
  travel_end        date,
  owner_profile_id  uuid not null references public.profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_bookings_member   on public.bookings (member_id);
create index if not exists idx_bookings_proposal on public.bookings (proposal_id);
create index if not exists idx_bookings_enquiry  on public.bookings (enquiry_id);
create index if not exists idx_bookings_owner    on public.bookings (owner_profile_id);
create index if not exists idx_bookings_status   on public.bookings (status);

drop trigger if exists trg_bookings_updated_at on public.bookings;
create trigger trg_bookings_updated_at
  before update on public.bookings
  for each row execute function public.set_updated_at();

-- ============================================================
-- 2. proposals (brief §1.12)
-- ============================================================
create table if not exists public.proposals (
  id                          uuid primary key default gen_random_uuid(),
  proposal_no                 text not null unique default public.next_internal_id('proposal'),
  enquiry_id                  uuid not null references public.enquiries(id),
  member_id                   uuid references public.members(id),
  calc_scenario_id            uuid references public.calc_scenarios(id),
  title                       text not null,
  destination                 text,
  status                      text not null default 'draft'
                              check (status in ('draft','sent','viewed','accepted','declined','expired')),
  pricing_snapshot            jsonb,             -- frozen at send (trigger)
  per_pax_price               numeric(12,2),
  pax                         integer check (pax > 0),
  total_price                 numeric(12,2),
  valid_until                 date,
  sent_at                     timestamptz,
  viewed_at                   timestamptz,
  decided_at                  timestamptz,
  decline_reason              text,
  accept_consent_at           timestamptz,       -- DPDP consent (public accept form)
  accept_consent_text_version text,
  booking_id                  uuid,              -- set atomically on accept; FK below
  created_by                  uuid not null references public.profiles(id),
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

alter table public.proposals drop constraint if exists proposals_booking_id_fkey;
alter table public.proposals
  add constraint proposals_booking_id_fkey
  foreign key (booking_id) references public.bookings(id);

alter table public.bookings drop constraint if exists bookings_proposal_id_fkey;
alter table public.bookings
  add constraint bookings_proposal_id_fkey
  foreign key (proposal_id) references public.proposals(id);

create index if not exists idx_proposals_enquiry    on public.proposals (enquiry_id);
create index if not exists idx_proposals_member     on public.proposals (member_id);
create index if not exists idx_proposals_created_by on public.proposals (created_by);
create index if not exists idx_proposals_status     on public.proposals (status);
create index if not exists idx_proposals_booking    on public.proposals (booking_id);
create index if not exists idx_proposals_calc       on public.proposals (calc_scenario_id);

drop trigger if exists trg_proposals_updated_at on public.proposals;
create trigger trg_proposals_updated_at
  before update on public.proposals
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Immutability + transition whitelist (brief §1.12, rule 4):
--   draft→sent → viewed → accepted|declined|expired
--   (viewed may repeat; sent→accepted/declined allowed for offline responses)
-- Once status leaves draft, content fields are frozen; only status
-- transitions + decision/consent/booking stamps may change.
-- ------------------------------------------------------------
create or replace function public.guard_proposal_transition()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'draft'  then new.status = 'sent'
      when 'sent'   then new.status in ('viewed','accepted','declined','expired')
      when 'viewed' then new.status in ('accepted','declined','expired')
      else false   -- accepted/declined/expired are terminal
    end;
    if not v_ok then
      raise exception 'invalid proposal status transition: % -> %', old.status, new.status;
    end if;

    -- leaving draft requires everything the accept-flow needs later
    if old.status = 'draft' then
      if new.member_id is null then
        raise exception 'cannot send proposal: no member linked';
      end if;
      if new.total_price is null or new.per_pax_price is null or new.pax is null then
        raise exception 'cannot send proposal: pricing incomplete (per-pax, pax, total required)';
      end if;
      if new.sent_at is null then new.sent_at := now(); end if;
    end if;

    if new.status = 'viewed' and new.viewed_at is null then new.viewed_at := now(); end if;
    if new.status in ('accepted','declined') and new.decided_at is null then new.decided_at := now(); end if;
  end if;

  -- content freeze once out of draft (everything except status machinery)
  if old.status <> 'draft' then
    if new.proposal_no      is distinct from old.proposal_no
       or new.enquiry_id       is distinct from old.enquiry_id
       or new.member_id        is distinct from old.member_id
       or new.calc_scenario_id is distinct from old.calc_scenario_id
       or new.title            is distinct from old.title
       or new.destination      is distinct from old.destination
       or new.pricing_snapshot is distinct from old.pricing_snapshot
       or new.per_pax_price    is distinct from old.per_pax_price
       or new.pax              is distinct from old.pax
       or new.total_price      is distinct from old.total_price
       or new.valid_until      is distinct from old.valid_until
       or new.sent_at          is distinct from old.sent_at
       or new.created_by       is distinct from old.created_by
       or new.created_at       is distinct from old.created_at then
      raise exception 'proposal is immutable once sent — content fields are frozen';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.guard_proposal_transition() from public, anon, authenticated;

drop trigger if exists trg_proposals_transition on public.proposals;
create trigger trg_proposals_transition
  before update on public.proposals
  for each row execute function public.guard_proposal_transition();

-- only draft proposals may be deleted (cascade cleans items/tokens)
create or replace function public.guard_proposal_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'draft' then
    raise exception 'only draft proposals may be deleted';
  end if;
  return old;
end;
$$;
revoke all on function public.guard_proposal_delete() from public, anon, authenticated;

drop trigger if exists trg_proposals_delete_guard on public.proposals;
create trigger trg_proposals_delete_guard
  before delete on public.proposals
  for each row execute function public.guard_proposal_delete();

-- ============================================================
-- 3. proposal_items (brief §1.13) — editable in draft only
-- ============================================================
create table if not exists public.proposal_items (
  id          uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals(id) on delete cascade,
  position    integer not null,
  description text not null,
  quantity    numeric(10,2) not null default 1,
  unit_price  numeric(12,2),
  amount      numeric(12,2),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (proposal_id, position)
);

create index if not exists idx_proposal_items_proposal on public.proposal_items (proposal_id);

drop trigger if exists trg_proposal_items_updated_at on public.proposal_items;
create trigger trg_proposal_items_updated_at
  before update on public.proposal_items
  for each row execute function public.set_updated_at();

create or replace function public.guard_proposal_items_frozen()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  select status into v_status
    from proposals where id = coalesce(new.proposal_id, old.proposal_id);
  -- v_status null = parent already deleted (cascade path) → allow
  if v_status is not null and v_status <> 'draft' then
    raise exception 'proposal items are frozen once the proposal leaves draft';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.guard_proposal_items_frozen() from public, anon, authenticated;

drop trigger if exists trg_proposal_items_freeze on public.proposal_items;
create trigger trg_proposal_items_freeze
  before insert or update or delete on public.proposal_items
  for each row execute function public.guard_proposal_items_frozen();

-- ============================================================
-- 4. proposal_tokens (brief §1.14) — hash only, never the raw token.
--    window_* columns = per-token hourly rate-limit counter (simplest
--    mechanism satisfying the public-endpoint rule; no extra events table).
-- ============================================================
create table if not exists public.proposal_tokens (
  id                uuid primary key default gen_random_uuid(),
  proposal_id       uuid not null references public.proposals(id) on delete cascade,
  kind              text not null check (kind in ('view','accept','decline')),
  token_hash        text not null unique,   -- SHA-256 hex of the URL token
  single_use        boolean not null,       -- true for accept/decline nonces
  view_count        integer not null default 0,
  window_started_at timestamptz,            -- hourly rate-limit window
  window_count      integer not null default 0,
  expires_at        timestamptz not null,
  used_at           timestamptz,            -- consumed atomically; replay = reject
  revoked_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_proposal_tokens_proposal on public.proposal_tokens (proposal_id);

drop trigger if exists trg_proposal_tokens_updated_at on public.proposal_tokens;
create trigger trg_proposal_tokens_updated_at
  before update on public.proposal_tokens
  for each row execute function public.set_updated_at();

-- ============================================================
-- 5. payments (brief §1.17; payment_milestones deferred to the full
--    bookings slice — no gateway, manual recording only)
-- ============================================================
create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings(id),
  amount      numeric(12,2) not null check (amount > 0),
  method      text not null check (method in ('upi','bank','cash','cheque')),
  reference   text,
  notes       text,
  paid_at     timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_payments_booking  on public.payments (booking_id);
create index if not exists idx_payments_recorded on public.payments (recorded_by);

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Invariant (rule 5): sum(payments) per booking <= booking.total_amount.
-- BEFORE trigger takes a row lock on the booking so concurrent inserts
-- serialize; DB owns the invariant.
-- ------------------------------------------------------------
create or replace function public.guard_payment_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_total numeric(12,2);
  v_paid  numeric(12,2);
begin
  select total_amount into v_total
    from bookings where id = new.booking_id
    for update;                       -- serialize concurrent payment writes per booking
  if not found then
    raise exception 'booking not found';
  end if;

  select coalesce(sum(amount), 0) into v_paid
    from payments
   where booking_id = new.booking_id
     and id <> new.id;

  if v_paid + new.amount > v_total then
    raise exception 'payment of % would exceed booking total % (already received %)',
      new.amount, v_total, v_paid;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_payment_total() from public, anon, authenticated;

drop trigger if exists trg_payments_guard_total on public.payments;
create trigger trg_payments_guard_total
  before insert or update on public.payments
  for each row execute function public.guard_payment_total();

-- booking totals can never drop below what's already received
create or replace function public.guard_booking_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_paid numeric(12,2);
begin
  if new.total_amount < old.total_amount then
    select coalesce(sum(amount), 0) into v_paid
      from payments where booking_id = new.id;
    if new.total_amount < v_paid then
      raise exception 'booking total % cannot drop below payments already received (%)',
        new.total_amount, v_paid;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_booking_total() from public, anon, authenticated;

drop trigger if exists trg_bookings_guard_total on public.bookings;
create trigger trg_bookings_guard_total
  before update on public.bookings
  for each row execute function public.guard_booking_total();

-- ------------------------------------------------------------
-- payment_status stored rollup (brief §1.15): unpaid/partial/paid.
-- 'overdue' is computed in queries, never stored; 'refund_due' is a manual
-- state for cancellations and is preserved unless payments change it.
-- ------------------------------------------------------------
create or replace function public.rollup_booking_payment_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_booking uuid;
  v_paid    numeric(12,2);
  v_total   numeric(12,2);
begin
  for v_booking in
    select distinct b from (
      values (case when tg_op in ('INSERT','UPDATE') then new.booking_id end),
             (case when tg_op in ('UPDATE','DELETE') then old.booking_id end)
    ) t(b) where b is not null
  loop
    select coalesce(sum(amount), 0) into v_paid
      from payments where booking_id = v_booking;
    select total_amount into v_total from bookings where id = v_booking;
    if found then
      update bookings
         set payment_status = case
               when v_paid <= 0 then 'unpaid'
               when v_paid >= v_total then 'paid'
               else 'partial'
             end
       where id = v_booking;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.rollup_booking_payment_status() from public, anon, authenticated;

drop trigger if exists trg_payments_rollup on public.payments;
create trigger trg_payments_rollup
  after insert or update or delete on public.payments
  for each row execute function public.rollup_booking_payment_status();

-- ============================================================
-- 6. RPCs
-- ============================================================

-- ------------------------------------------------------------
-- issue_proposal_token — staff-only. Returns the RAW token exactly once;
-- only the sha256 hash is stored.
-- ------------------------------------------------------------
create or replace function public.issue_proposal_token(
  p_proposal_id uuid,
  p_kind        text,
  p_ttl_hours   integer default 168
)
returns table (o_token text, o_kind text, o_expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  prop      proposals;
  v_raw     text;
  v_exp     timestamptz;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  if p_kind not in ('view','accept','decline') then
    raise exception 'invalid token kind: %', p_kind;
  end if;
  if p_ttl_hours is null or p_ttl_hours < 1 or p_ttl_hours > 2160 then
    raise exception 'ttl must be between 1 and 2160 hours';
  end if;

  select * into prop from proposals where id = p_proposal_id;
  if not found then
    raise exception 'proposal not found';
  end if;
  if not v_trusted
     and not app.has_role(array['super_admin','admin'])
     and not (app.has_role(array['sales']) and prop.created_by = app.current_profile_id()) then
    raise exception 'not permitted to issue tokens for this proposal';
  end if;
  if prop.status not in ('draft','sent','viewed') then
    raise exception 'proposal is closed — no new tokens may be issued';
  end if;

  v_raw := encode(extensions.gen_random_bytes(32), 'hex');   -- 256-bit token
  v_exp := now() + make_interval(hours => p_ttl_hours);

  insert into proposal_tokens (proposal_id, kind, token_hash, single_use, expires_at)
  values (p_proposal_id, p_kind,
          encode(extensions.digest(v_raw, 'sha256'), 'hex'),
          p_kind <> 'view', v_exp);

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'proposal_token.issued', 'proposals', p_proposal_id,
          jsonb_build_object('kind', p_kind, 'expires_at', v_exp));

  return query select v_raw, p_kind, v_exp;
end;
$$;
revoke all on function public.issue_proposal_token(uuid, text, integer) from public, anon;
grant execute on function public.issue_proposal_token(uuid, text, integer) to authenticated;

-- ------------------------------------------------------------
-- public_get_proposal — anon-callable. Hash lookup + expiry + revocation +
-- per-token hourly rate limit (100/h) + audit row + sent→viewed flip.
-- Draft proposals are NEVER visible. Every failure mode raises the same
-- generic 'not found'.
-- ------------------------------------------------------------
create or replace function public.public_get_proposal(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t       proposal_tokens;
  prop    proposals;
  v_items jsonb;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'not found';
  end if;

  select * into t
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and kind = 'view'
   for update;
  if not found
     or t.revoked_at is not null
     or t.expires_at < now() then
    raise exception 'not found';
  end if;

  -- per-token hourly rate limit; successful lookups bump the committed
  -- counter, over-limit calls raise (their own bump rolls back, the
  -- committed count keeps the gate shut until the window resets)
  if t.window_started_at is null or t.window_started_at < now() - interval '1 hour' then
    update proposal_tokens
       set window_started_at = now(), window_count = 1, view_count = view_count + 1
     where id = t.id;
  elsif t.window_count >= 100 then
    raise exception 'not found';
  else
    update proposal_tokens
       set window_count = window_count + 1, view_count = view_count + 1
     where id = t.id;
  end if;

  select * into prop from proposals where id = t.proposal_id for update;
  if not found or prop.status = 'draft' then
    raise exception 'not found';
  end if;

  if prop.status = 'sent' then
    update proposals set status = 'viewed' where id = prop.id
    returning * into prop;
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (null, 'proposal.public_view', 'proposals', prop.id,
          jsonb_build_object('token_id', t.id));

  select coalesce(jsonb_agg(jsonb_build_object(
           'position', pi.position,
           'description', pi.description,
           'quantity', pi.quantity,
           'unit_price', pi.unit_price,
           'amount', pi.amount) order by pi.position), '[]'::jsonb)
    into v_items
    from proposal_items pi
   where pi.proposal_id = prop.id;

  return jsonb_build_object(
    'proposal_no',      prop.proposal_no,
    'title',            prop.title,
    'destination',      prop.destination,
    'status',           prop.status,
    'pricing_snapshot', prop.pricing_snapshot,
    'per_pax_price',    prop.per_pax_price,
    'pax',              prop.pax,
    'total_price',      prop.total_price,
    'valid_until',      prop.valid_until,
    'items',            v_items
  );
end;
$$;
revoke all on function public.public_get_proposal(text) from public;
grant execute on function public.public_get_proposal(text) to anon, authenticated;

-- ------------------------------------------------------------
-- public_respond_proposal — anon-callable (the accept/decline form on the
-- public page). Single-use nonce, row-locked proposal, atomic booking
-- creation on accept (same transaction), enquiry → won, sibling nonces
-- revoked, audit rows. Bad/expired/revoked tokens → generic 'not found';
-- consumed nonce or already-decided proposal → 'already responded'.
-- ------------------------------------------------------------
create or replace function public.public_respond_proposal(
  p_token  text,
  p_nonce  text,
  p_action text,
  p_note   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nonce   proposal_tokens;
  v_view    proposal_tokens;
  prop      proposals;
  v_booking bookings;
begin
  if p_action not in ('accept','decline')
     or p_token is null or p_nonce is null
     or length(p_token) < 16 or length(p_nonce) < 16 then
    raise exception 'not found';
  end if;

  -- lock + validate the single-use nonce
  select * into v_nonce
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_nonce, 'sha256'), 'hex')
     and kind = p_action
     and single_use
   for update;
  if not found or v_nonce.revoked_at is not null then
    raise exception 'not found';
  end if;
  if v_nonce.used_at is not null then
    raise exception 'already responded';
  end if;
  if v_nonce.expires_at < now() then
    raise exception 'not found';
  end if;

  -- the accompanying view token must be live and belong to the SAME proposal
  select * into v_view
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and kind = 'view'
     and proposal_id = v_nonce.proposal_id;
  if not found or v_view.revoked_at is not null or v_view.expires_at < now() then
    raise exception 'not found';
  end if;

  -- row-lock the proposal: concurrent responders serialize here
  select * into prop from proposals where id = v_nonce.proposal_id for update;
  if not found then
    raise exception 'not found';
  end if;
  if prop.status in ('accepted','declined') then
    raise exception 'already responded';
  end if;
  if prop.status not in ('sent','viewed') then
    raise exception 'not found';
  end if;

  -- consume the nonce (guarded update = atomic single use)
  update proposal_tokens set used_at = now()
   where id = v_nonce.id and used_at is null;
  if not found then
    raise exception 'already responded';
  end if;

  if p_action = 'accept' then
    if prop.valid_until is not null and prop.valid_until < current_date then
      raise exception 'proposal has expired';
    end if;

    -- minimal booking, same transaction (founder decision)
    insert into bookings
      (booking_no, member_id, proposal_id, enquiry_id, type,
       description, total_amount, owner_profile_id)
    values
      (app.next_internal_id('booking'), prop.member_id, prop.id, prop.enquiry_id, 'tour',
       prop.title, prop.total_price, prop.created_by)
    returning * into v_booking;

    update proposals
       set status = 'accepted', decided_at = now(), booking_id = v_booking.id,
           accept_consent_at = now(), accept_consent_text_version = 'v1'
     where id = prop.id;

    update enquiries set status = 'won'
     where id = prop.enquiry_id and status <> 'won';

    update proposal_tokens set revoked_at = now()
     where proposal_id = prop.id and single_use
       and used_at is null and revoked_at is null and id <> v_nonce.id;

    insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail) values
      (null, 'proposal.accepted', 'proposals', prop.id,
       jsonb_build_object('token_id', v_nonce.id, 'booking_id', v_booking.id, 'note', p_note)),
      (null, 'booking.created', 'bookings', v_booking.id,
       jsonb_build_object('booking_no', v_booking.booking_no, 'proposal_id', prop.id, 'source', 'proposal_accept'));

    return jsonb_build_object(
      'result', 'accepted',
      'proposal_no', prop.proposal_no,
      'booking_no', v_booking.booking_no);

  else
    update proposals
       set status = 'declined', decided_at = now(),
           decline_reason = nullif(btrim(coalesce(p_note, '')), '')
     where id = prop.id;

    update proposal_tokens set revoked_at = now()
     where proposal_id = prop.id and single_use
       and used_at is null and revoked_at is null and id <> v_nonce.id;

    insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
    values (null, 'proposal.declined', 'proposals', prop.id,
            jsonb_build_object('token_id', v_nonce.id, 'reason', nullif(btrim(coalesce(p_note, '')), '')));

    return jsonb_build_object(
      'result', 'declined',
      'proposal_no', prop.proposal_no);
  end if;
end;
$$;
revoke all on function public.public_respond_proposal(text, text, text, text) from public;
grant execute on function public.public_respond_proposal(text, text, text, text) to anon, authenticated;

-- ============================================================
-- 7. RLS — 5-role matrix (brief §4). Deny by default; no DELETE on
--    financial tables; zero anon table grants.
-- ============================================================
alter table public.proposals       enable row level security;
alter table public.proposal_items  enable row level security;
alter table public.proposal_tokens enable row level security;
alter table public.bookings        enable row level security;
alter table public.payments        enable row level security;

-- proposals: super_admin/admin all · sales S,I,U own (created_by) · ops S
drop policy if exists proposals_select on public.proposals;
create policy proposals_select on public.proposals for select
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales']) and created_by = app.current_profile_id()));

drop policy if exists proposals_insert on public.proposals;
create policy proposals_insert on public.proposals for insert
  with check (app.has_role(array['super_admin','admin','sales'])
              and created_by = app.current_profile_id());

drop policy if exists proposals_update on public.proposals;
create policy proposals_update on public.proposals for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales']) and created_by = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales']) and created_by = app.current_profile_id()));

drop policy if exists proposals_delete on public.proposals;
create policy proposals_delete on public.proposals for delete
  using (app.has_role(array['super_admin','admin']));   -- trigger restricts to drafts

-- proposal_items: scoped through the parent proposal
drop policy if exists proposal_items_select on public.proposal_items;
create policy proposal_items_select on public.proposal_items for select
  using (exists (select 1 from public.proposals p
                  where p.id = proposal_id
                    and (app.has_role(array['super_admin','admin','ops'])
                         or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));

drop policy if exists proposal_items_write on public.proposal_items;
create policy proposal_items_write on public.proposal_items for insert
  with check (exists (select 1 from public.proposals p
                       where p.id = proposal_id
                         and (app.has_role(array['super_admin','admin'])
                              or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));

drop policy if exists proposal_items_update on public.proposal_items;
create policy proposal_items_update on public.proposal_items for update
  using (exists (select 1 from public.proposals p
                  where p.id = proposal_id
                    and (app.has_role(array['super_admin','admin'])
                         or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))))
  with check (exists (select 1 from public.proposals p
                       where p.id = proposal_id
                         and (app.has_role(array['super_admin','admin'])
                              or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));

drop policy if exists proposal_items_delete on public.proposal_items;
create policy proposal_items_delete on public.proposal_items for delete
  using (exists (select 1 from public.proposals p
                  where p.id = proposal_id
                    and (app.has_role(array['super_admin','admin'])
                         or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));

-- proposal_tokens: S super_admin/admin + sales(own proposals); U super_admin/
-- admin only (revocation). NO insert policy — creation exclusively via
-- issue_proposal_token() so only hashes can ever be stored. Never anon.
drop policy if exists proposal_tokens_select on public.proposal_tokens;
create policy proposal_tokens_select on public.proposal_tokens for select
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales'])
             and exists (select 1 from public.proposals p
                          where p.id = proposal_id
                            and p.created_by = app.current_profile_id())));

drop policy if exists proposal_tokens_update on public.proposal_tokens;
create policy proposal_tokens_update on public.proposal_tokens for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

-- bookings: super_admin/admin all · sales S,I,U own (owner_profile_id) · ops S
drop policy if exists bookings_select on public.bookings;
create policy bookings_select on public.bookings for select
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()));

drop policy if exists bookings_insert on public.bookings;
create policy bookings_insert on public.bookings for insert
  with check (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()));

drop policy if exists bookings_update on public.bookings;
create policy bookings_update on public.bookings for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()));

-- payments: super_admin/admin all · sales S,I · ops S; recorded_by is always
-- the caller (anti-spoof, 002 pattern); corrections super_admin/admin only.
drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select
  using (app.has_role(array['super_admin','admin','sales','ops']));

drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert
  with check (app.has_role(array['super_admin','admin','sales'])
              and recorded_by = app.current_profile_id());

drop policy if exists payments_update on public.payments;
create policy payments_update on public.payments for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

-- anon/public: zero table grants (belt and braces per 004)
revoke all on public.proposals, public.proposal_items, public.proposal_tokens,
           public.bookings, public.payments from anon, public;
