-- 003_members_enquiries.sql — Travis CRM Sprint 1, Members + Enquiries slice
-- Per docs/briefs/db-sprint1.md §1.4–1.9, §4, §7.8/7.9.
-- Idempotent. Postgres 17 / Supabase.
-- Depends on 001 (app helpers, set_updated_at, next_internal_id, profiles) and 002.

-- ============================================================
-- Phone normalization → E.164, +91 default (brief global conventions)
-- Returns NULL when unparseable (caller routes to enquiry_review_queue).
-- ============================================================
create or replace function public.normalize_phone_e164(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  if p_raw is null then
    return null;
  end if;

  -- strip spaces, dashes, dots, parentheses
  v := regexp_replace(p_raw, '[[:space:]\-\.\(\)]', '', 'g');

  -- international 00 prefix → +
  if v like '00%' then
    v := '+' || substr(v, 3);
  end if;

  if v like '+%' then
    if v ~ '^\+[1-9][0-9]{7,14}$' then
      return v;
    end if;
    return null;
  end if;

  if v !~ '^[0-9]+$' then
    return null;
  end if;

  -- Indian defaults: bare 10-digit mobile, 0-prefixed, or 91-prefixed
  if length(v) = 10 and v ~ '^[6-9]' then
    return '+91' || v;
  end if;
  if length(v) = 11 and v ~ '^0[6-9]' then
    return '+91' || substr(v, 2);
  end if;
  if length(v) = 12 and v ~ '^91[6-9]' then
    return '+' || v;
  end if;

  return null;
end;
$$;

revoke all on function public.normalize_phone_e164(text) from public, anon;
grant execute on function public.normalize_phone_e164(text) to authenticated;

-- ============================================================
-- members (brief §1.4) — 1 member : N enquiries; soft delete via deleted_at
-- ============================================================
create table if not exists public.members (
  id              uuid primary key default gen_random_uuid(),
  member_no       text not null unique default public.next_internal_id('member'),
  name            text not null,
  phone           text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email           text,
  billing_address text,
  state_code      text,
  gstin           text check (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$' or gstin is null),
  notes           text,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists uq_members_phone_live
  on public.members (phone) where deleted_at is null;
create index if not exists idx_members_email_lower
  on public.members (lower(email)) where deleted_at is null;

drop trigger if exists trg_members_updated_at on public.members;
create trigger trg_members_updated_at
  before update on public.members
  for each row execute function public.set_updated_at();

-- ============================================================
-- import_batches (brief §1.8) — one row per CSV upload / synthetic webhook batch
-- ============================================================
create table if not exists public.import_batches (
  id             uuid primary key default gen_random_uuid(),
  source         text not null check (source in ('meta_csv','meta_webhook','manual')),
  filename       text,
  uploaded_by    uuid references public.profiles(id),
  row_count      integer not null default 0,
  imported_count integer not null default 0,
  rejected_count integer not null default 0,
  review_count   integer not null default 0,
  status         text not null default 'processing' check (status in ('processing','done','failed')),
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

drop trigger if exists trg_import_batches_updated_at on public.import_batches;
create trigger trg_import_batches_updated_at
  before update on public.import_batches
  for each row execute function public.set_updated_at();

-- ============================================================
-- import_rows (brief §1.9) — enquiry_id FK added after enquiries exists
-- ============================================================
create table if not exists public.import_rows (
  id         uuid primary key default gen_random_uuid(),
  batch_id   uuid not null references public.import_batches(id) on delete cascade,
  raw        jsonb not null,
  status     text not null default 'pending' check (status in ('pending','imported','duplicate','review','rejected')),
  error      text,
  enquiry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_import_rows_batch on public.import_rows (batch_id);

drop trigger if exists trg_import_rows_updated_at on public.import_rows;
create trigger trg_import_rows_updated_at
  before update on public.import_rows
  for each row execute function public.set_updated_at();

-- ============================================================
-- enquiries (brief §1.5) — every submission = NEW enquiry;
-- delivery-level dedupe on leadgen_id only.
-- ============================================================
create table if not exists public.enquiries (
  id                    uuid primary key default gen_random_uuid(),
  enquiry_no            text not null unique default public.next_internal_id('enquiry'),
  member_id             uuid references public.members(id),
  name                  text not null,
  phone                 text,                 -- raw as received
  phone_normalized      text,                 -- E.164 or null if unparseable
  email                 text,
  source                text not null check (source in ('meta_lead_ads','whatsapp','referral','walk_in','website','other')),
  leadgen_id            text,                 -- Meta leadgen id
  meta                  jsonb not null default '{}',
  destination_interest  text,
  budget                numeric(12,2),
  pax                   integer check (pax > 0),
  travel_type           text check (travel_type in ('FIT','GIT')),
  status                text not null default 'new' check (status in ('new','contacted','quoted','won','lost')),
  lost_reason           text,
  owner_profile_id      uuid references public.profiles(id),
  referred_by_member_id uuid references public.members(id),
  import_row_id         uuid references public.import_rows(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create unique index if not exists uq_enquiries_leadgen_id
  on public.enquiries (leadgen_id) where leadgen_id is not null;
create index if not exists idx_enquiries_status           on public.enquiries (status);
create index if not exists idx_enquiries_owner            on public.enquiries (owner_profile_id);
create index if not exists idx_enquiries_member           on public.enquiries (member_id);
create index if not exists idx_enquiries_phone_normalized on public.enquiries (phone_normalized);

drop trigger if exists trg_enquiries_updated_at on public.enquiries;
create trigger trg_enquiries_updated_at
  before update on public.enquiries
  for each row execute function public.set_updated_at();

-- Derive phone_normalized from raw phone on insert / phone change
create or replace function public.enquiries_normalize_phone()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.phone is distinct from old.phone then
    new.phone_normalized := public.normalize_phone_e164(new.phone);
  end if;
  return new;
end;
$$;
revoke all on function public.enquiries_normalize_phone() from public, anon, authenticated;

drop trigger if exists trg_enquiries_normalize_phone on public.enquiries;
create trigger trg_enquiries_normalize_phone
  before insert or update on public.enquiries
  for each row execute function public.enquiries_normalize_phone();

-- Close the import_rows → enquiries FK cycle
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_import_rows_enquiry' and conrelid = 'public.import_rows'::regclass
  ) then
    alter table public.import_rows
      add constraint fk_import_rows_enquiry
      foreign key (enquiry_id) references public.enquiries(id);
  end if;
end;
$$;

create index if not exists idx_import_rows_enquiry on public.import_rows (enquiry_id);

-- ============================================================
-- enquiry_review_queue (brief §1.6) — human review; NEVER auto-merge
-- ============================================================
create table if not exists public.enquiry_review_queue (
  id                  uuid primary key default gen_random_uuid(),
  enquiry_id          uuid not null references public.enquiries(id),
  candidate_member_id uuid references public.members(id),
  reason              text not null check (reason in ('phone_conflict_name','shared_phone','unparseable_phone','email_only_match','manual_flag')),
  detail              text,
  status              text not null default 'open' check (status in ('open','linked','new_member','dismissed')),
  resolved_by         uuid references public.profiles(id),
  resolved_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_review_queue_open
  on public.enquiry_review_queue (status) where status = 'open';
create index if not exists idx_review_queue_enquiry
  on public.enquiry_review_queue (enquiry_id);

drop trigger if exists trg_review_queue_updated_at on public.enquiry_review_queue;
create trigger trg_review_queue_updated_at
  before update on public.enquiry_review_queue
  for each row execute function public.set_updated_at();

-- ============================================================
-- routing_rules (brief §1.7) — destination → salesperson; lower priority wins.
-- last_assigned_at is the round-robin pointer among equal-priority matches.
-- ============================================================
create table if not exists public.routing_rules (
  id                  uuid primary key default gen_random_uuid(),
  destination_pattern text not null,
  assignee_profile_id uuid not null references public.profiles(id),
  priority            integer not null default 100,
  active              boolean not null default true,
  last_assigned_at    timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_routing_rules_active
  on public.routing_rules (priority) where active;

drop trigger if exists trg_routing_rules_updated_at on public.routing_rules;
create trigger trg_routing_rules_updated_at
  before update on public.routing_rules
  for each row execute function public.set_updated_at();

-- ============================================================
-- Member matching helper (brief §1.5/§7.8): phone primary, email secondary.
-- Returns one row for exact/email_only/none; multiple rows when 'conflict'
-- (each row a candidate member). Never links anything itself.
-- ============================================================
create or replace function public.find_member_match(p_phone text, p_email text)
returns table (match_kind text, member_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_phone   text := public.normalize_phone_e164(p_phone);
  v_email   text := nullif(lower(trim(p_email)), '');
  v_phone_m uuid;
  v_email_hit boolean;
begin
  -- roles with members read access only (matrix: hr has none)
  if auth.uid() is not null and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to run member matching';
  end if;

  select m.id into v_phone_m
    from members m
   where m.deleted_at is null and m.phone = v_phone;

  v_email_hit := v_email is not null and exists (
    select 1 from members m
     where m.deleted_at is null and lower(m.email) = v_email);

  if v_phone_m is not null then
    if v_email_hit and exists (
         select 1 from members m
          where m.deleted_at is null and lower(m.email) = v_email and m.id <> v_phone_m) then
      -- phone and email point at different members → human review
      return query
        select 'conflict'::text, m.id from members m
         where m.deleted_at is null
           and (m.id = v_phone_m or lower(m.email) = v_email);
      return;
    end if;
    return query select 'exact'::text, v_phone_m;
    return;
  end if;

  if v_email_hit then
    -- secondary signal only — goes to review ('email_only_match'), never auto-link
    return query
      select 'email_only'::text, m.id from members m
       where m.deleted_at is null and lower(m.email) = v_email;
    return;
  end if;

  return query select 'none'::text, null::uuid;
end;
$$;

revoke all on function public.find_member_match(text, text) from public, anon;
grant execute on function public.find_member_match(text, text) to authenticated;

-- ============================================================
-- Round-robin assignment (brief §1.7). Concurrency-safe via advisory xact
-- lock (single company, low volume — one serialization point is fine).
-- Rule match: lowest priority wins; equal priorities rotate via
-- last_assigned_at. No rule match → rotate across active sales profiles.
-- Assigns owner_profile_id on the enquiry and returns the assignee (null if
-- nobody assignable).
-- ============================================================
create or replace function public.assign_enquiry_owner(p_enquiry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dest     text;
  v_rule_id  uuid;
  v_assignee uuid;
begin
  -- roles with enquiry write access only
  if auth.uid() is not null and not app.has_role(array['super_admin','admin','sales']) then
    raise exception 'not permitted to assign enquiries';
  end if;

  -- serialize all round-robin decisions
  perform pg_advisory_xact_lock(hashtext('routing_round_robin'));

  select destination_interest into v_dest
    from enquiries where id = p_enquiry_id;
  if not found then
    raise exception 'enquiry % not found', p_enquiry_id;
  end if;

  select rr.id, rr.assignee_profile_id
    into v_rule_id, v_assignee
    from routing_rules rr
    join profiles p on p.id = rr.assignee_profile_id and p.active
   where rr.active
     and v_dest is not null
     and v_dest ilike '%' || rr.destination_pattern || '%'
   order by rr.priority asc, rr.last_assigned_at asc nulls first, rr.id
   limit 1;

  if v_rule_id is not null then
    update routing_rules set last_assigned_at = now() where id = v_rule_id;
  else
    -- fallback: least-recently-loaded active salesperson
    select p.id into v_assignee
      from profiles p
     where p.active and p.role_key = 'sales'
     order by (select max(e.created_at) from enquiries e
                where e.owner_profile_id = p.id) asc nulls first, p.id
     limit 1;
  end if;

  if v_assignee is null then
    return null;   -- no rules, no active sales staff — stays unassigned
  end if;

  update enquiries set owner_profile_id = v_assignee where id = p_enquiry_id;
  return v_assignee;
end;
$$;

revoke all on function public.assign_enquiry_owner(uuid) from public, anon;
grant execute on function public.assign_enquiry_owner(uuid) to authenticated;

-- ============================================================
-- RLS (brief §4 matrix) — deny by default, zero anon grants
-- ============================================================
alter table public.members              enable row level security;
alter table public.enquiries            enable row level security;
alter table public.enquiry_review_queue enable row level security;
alter table public.routing_rules        enable row level security;
alter table public.import_batches       enable row level security;
alter table public.import_rows          enable row level security;

-- members: sa/admin all; sales S,I,U; ops S; hr none
drop policy if exists members_select on public.members;
create policy members_select on public.members for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update
  using (app.has_role(array['super_admin','admin','sales']))
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete
  using (app.has_role(array['super_admin','admin']));

-- enquiries: sa/admin all; sales S(own+unassigned), I, U(own); ops S (brief pattern 1b)
drop policy if exists enquiries_select on public.enquiries;
create policy enquiries_select on public.enquiries for select
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales'])
             and (owner_profile_id = app.current_profile_id() or owner_profile_id is null)));
drop policy if exists enquiries_insert on public.enquiries;
create policy enquiries_insert on public.enquiries for insert
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists enquiries_update on public.enquiries;
create policy enquiries_update on public.enquiries for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists enquiries_delete on public.enquiries;
create policy enquiries_delete on public.enquiries for delete
  using (app.has_role(array['super_admin','admin']));

-- enquiry_review_queue: sa/admin all; sales S,I,U; ops S
drop policy if exists review_queue_select on public.enquiry_review_queue;
create policy review_queue_select on public.enquiry_review_queue for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists review_queue_insert on public.enquiry_review_queue;
create policy review_queue_insert on public.enquiry_review_queue for insert
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists review_queue_update on public.enquiry_review_queue;
create policy review_queue_update on public.enquiry_review_queue for update
  using (app.has_role(array['super_admin','admin','sales']))
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists review_queue_delete on public.enquiry_review_queue;
create policy review_queue_delete on public.enquiry_review_queue for delete
  using (app.has_role(array['super_admin','admin']));

-- routing_rules: sa/admin all; sales/ops S (writes for staff go through admin UI;
-- last_assigned_at is bumped by the SECURITY DEFINER assign fn)
drop policy if exists routing_rules_select on public.routing_rules;
create policy routing_rules_select on public.routing_rules for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists routing_rules_admin on public.routing_rules;
create policy routing_rules_admin on public.routing_rules for all
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

-- import_batches / import_rows: sa/admin all; sales S,I; ops/hr none
drop policy if exists import_batches_select on public.import_batches;
create policy import_batches_select on public.import_batches for select
  using (app.has_role(array['super_admin','admin','sales']));
drop policy if exists import_batches_insert on public.import_batches;
create policy import_batches_insert on public.import_batches for insert
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists import_batches_update on public.import_batches;
create policy import_batches_update on public.import_batches for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));
drop policy if exists import_batches_delete on public.import_batches;
create policy import_batches_delete on public.import_batches for delete
  using (app.has_role(array['super_admin','admin']));

drop policy if exists import_rows_select on public.import_rows;
create policy import_rows_select on public.import_rows for select
  using (app.has_role(array['super_admin','admin','sales']));
drop policy if exists import_rows_insert on public.import_rows;
create policy import_rows_insert on public.import_rows for insert
  with check (app.has_role(array['super_admin','admin','sales']));
drop policy if exists import_rows_update on public.import_rows;
create policy import_rows_update on public.import_rows for update
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));
drop policy if exists import_rows_delete on public.import_rows;
create policy import_rows_delete on public.import_rows for delete
  using (app.has_role(array['super_admin','admin']));

-- anon: zero table grants
revoke all on public.members, public.enquiries, public.enquiry_review_queue,
           public.routing_rules, public.import_batches, public.import_rows
  from anon;
