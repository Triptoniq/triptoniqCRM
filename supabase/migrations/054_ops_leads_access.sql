-- 054: Operations gets Leads, Customers, Calculator and Proposals
-- (founder 2026-10-21). Ops already READ all of these; now it writes them too.
--   * Leads: add (quick add, CSV import, Meta pipeline), edit and move ALL
--     enquiries like an admin, resolve the review queue. Delete stays admin.
--   * Auto-assignment: unchanged. The round-robin fallback stays Sales-only
--     (founder); a routing rule may still point at an Ops person.
--   * Customers: add and edit (billing, notes). Delete stays admin.
--   * Calculator: save and delete scenarios (any, like admin).
--   * Proposals: create, edit, send and mint links for ANY proposal, like
--     admin. Delete and token revocation stay admin.
-- Only role lists change: the 7 functions below are copied verbatim from
-- their latest migration with 'ops' added where 'admin' or 'sales' is allowed.
-- Not changed: bookings. A proposal an Ops user sends is owned by them, and on
-- accept the booking is too (owner = proposal creator); recording payments
-- and invoicing it still needs an admin (or a later migration).
-- Idempotent.

-- ------------------------------------------------------------
-- RLS policies
-- ------------------------------------------------------------
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert
  with check (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update
  using (app.has_role(array['super_admin','admin','sales','ops']))
  with check (app.has_role(array['super_admin','admin','sales','ops']));

drop policy if exists enquiries_insert on public.enquiries;
create policy enquiries_insert on public.enquiries for insert
  with check (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists enquiries_update on public.enquiries;
create policy enquiries_update on public.enquiries for update
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales']) and owner_profile_id = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin','sales','ops']));

drop policy if exists review_queue_insert on public.enquiry_review_queue;
create policy review_queue_insert on public.enquiry_review_queue for insert
  with check (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists review_queue_update on public.enquiry_review_queue;
create policy review_queue_update on public.enquiry_review_queue for update
  using (app.has_role(array['super_admin','admin','sales','ops']))
  with check (app.has_role(array['super_admin','admin','sales','ops']));

drop policy if exists import_batches_select on public.import_batches;
create policy import_batches_select on public.import_batches for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists import_batches_insert on public.import_batches;
create policy import_batches_insert on public.import_batches for insert
  with check (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists import_rows_select on public.import_rows;
create policy import_rows_select on public.import_rows for select
  using (app.has_role(array['super_admin','admin','sales','ops']));
drop policy if exists import_rows_insert on public.import_rows;
create policy import_rows_insert on public.import_rows for insert
  with check (app.has_role(array['super_admin','admin','sales','ops']));

drop policy if exists proposals_insert on public.proposals;
create policy proposals_insert on public.proposals for insert
  with check (app.has_role(array['super_admin','admin','sales','ops'])
              and created_by = app.current_profile_id());
drop policy if exists proposals_update on public.proposals;
create policy proposals_update on public.proposals for update
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales']) and created_by = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin','ops'])
              or (app.has_role(array['sales']) and created_by = app.current_profile_id()));

drop policy if exists proposal_items_write on public.proposal_items;
create policy proposal_items_write on public.proposal_items for insert
  with check (exists (select 1 from public.proposals p
                       where p.id = proposal_id
                         and (app.has_role(array['super_admin','admin','ops'])
                              or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));
drop policy if exists proposal_items_update on public.proposal_items;
create policy proposal_items_update on public.proposal_items for update
  using (exists (select 1 from public.proposals p
                  where p.id = proposal_id
                    and (app.has_role(array['super_admin','admin','ops'])
                         or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))))
  with check (exists (select 1 from public.proposals p
                       where p.id = proposal_id
                         and (app.has_role(array['super_admin','admin','ops'])
                              or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));
drop policy if exists proposal_items_delete on public.proposal_items;
create policy proposal_items_delete on public.proposal_items for delete
  using (exists (select 1 from public.proposals p
                  where p.id = proposal_id
                    and (app.has_role(array['super_admin','admin','ops'])
                         or (app.has_role(array['sales']) and p.created_by = app.current_profile_id()))));

-- link status (views, expiry) on proposals Ops now works, as for admins
drop policy if exists proposal_tokens_select on public.proposal_tokens;
create policy proposal_tokens_select on public.proposal_tokens for select
  using (app.has_role(array['super_admin','admin','ops'])
         or (app.has_role(array['sales'])
             and exists (select 1 from public.proposals p
                          where p.id = proposal_id
                            and p.created_by = app.current_profile_id())));

-- ------------------------------------------------------------
-- SECURITY DEFINER functions (grants are kept by create or replace)
-- ------------------------------------------------------------
-- create_enquiry_pipeline: from 006_pipeline_rpc.sql, only the role lists changed
create or replace function public.create_enquiry_pipeline(
  p_name          text,
  p_phone         text default null,
  p_email         text default null,
  p_source        text default 'other',
  p_destination   text default null,
  p_budget        numeric default null,
  p_pax           integer default null,
  p_note          text default null,
  p_leadgen_id    text default null,
  p_meta          jsonb default '{}'::jsonb,
  p_import_row_id uuid default null
)
returns table (enquiry_id uuid, enquiry_no text, outcome text, member_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted        boolean;
  v_match_kind     text;
  v_candidates     uuid[];
  v_member         uuid;
  v_member_created boolean := false;
  v_reason         text;
  v_norm           text;
  v_meta           jsonb;
  v_enq_id         uuid;
  v_enq_no         text;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role (004/005 pattern).
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  -- matches enquiries_insert RLS: super_admin/admin/sales (active staff only)
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to create enquiries';
  end if;

  if p_name is null or btrim(p_name) = '' then
    raise exception 'lead name is required';
  end if;

  -- fast-path duplicate check (the race window is closed atomically below)
  if p_leadgen_id is not null then
    select e.id, e.enquiry_no into v_enq_id, v_enq_no
      from enquiries e where e.leadgen_id = p_leadgen_id;
    if found then
      return query select v_enq_id, v_enq_no, 'duplicate'::text, null::uuid;
      return;
    end if;
  end if;

  begin -- subtransaction: a unique violation rolls back ALL writes inside
    select fm.match_kind, array_agg(fm.member_id)
      into v_match_kind, v_candidates
      from public.find_member_match(p_phone, p_email) fm
     group by fm.match_kind;

    if v_match_kind = 'exact' then
      v_member := v_candidates[1];
    elsif v_match_kind = 'email_only' then
      v_reason := 'email_only_match';
    elsif v_match_kind = 'conflict' then
      v_reason := 'phone_conflict_name';
    else
      -- none — create member + link when the phone normalizes to E.164
      v_norm := public.normalize_phone_e164(p_phone);
      if v_norm is not null then
        insert into members (name, phone, email)
        values (btrim(p_name), v_norm, nullif(btrim(coalesce(p_email, '')), ''))
        on conflict (phone) where deleted_at is null do nothing
        returning members.id into v_member;
        if v_member is not null then
          v_member_created := true;
        else
          -- concurrent create raced us on uq_members_phone_live — link to the winner
          select m.id into v_member
            from members m
           where m.deleted_at is null and m.phone = v_norm;
          if v_member is null then
            raise exception 'member create raced but no live member found for %', v_norm;
          end if;
        end if;
      else
        v_reason := 'unparseable_phone';
        v_candidates := array[null::uuid];
      end if;
    end if;

    v_meta := coalesce(p_meta, '{}'::jsonb)
              || case when p_note is not null and btrim(p_note) <> ''
                      then jsonb_build_object('note', p_note)
                      else '{}'::jsonb end;

    insert into enquiries
      (name, phone, email, source, leadgen_id, meta,
       destination_interest, budget, pax, member_id, import_row_id)
    values
      (btrim(p_name), p_phone, nullif(btrim(coalesce(p_email, '')), ''), p_source,
       p_leadgen_id, v_meta, p_destination, p_budget, p_pax, v_member, p_import_row_id)
    returning enquiries.id, enquiries.enquiry_no into v_enq_id, v_enq_no;

    if v_reason is not null then
      insert into enquiry_review_queue (enquiry_id, candidate_member_id, reason)
      select v_enq_id, c, v_reason from unnest(v_candidates) as c;
    end if;

    -- round-robin owner assignment (null result = stays unassigned)
    perform public.assign_enquiry_owner(v_enq_id);

  exception when unique_violation then
    -- concurrent import delivered the same Meta lead — atomic duplicate, no partial writes
    if p_leadgen_id is not null then
      select e.id, e.enquiry_no into v_enq_id, v_enq_no
        from enquiries e where e.leadgen_id = p_leadgen_id;
      if found then
        return query select v_enq_id, v_enq_no, 'duplicate'::text, null::uuid;
        return;
      end if;
    end if;
    raise;
  end;

  return query select
    v_enq_id, v_enq_no,
    case when v_reason is not null then 'review'
         when v_member_created then 'member_created'
         else 'linked' end,
    v_member;
end;
$$;

-- resolve_review: from 006_pipeline_rpc.sql, only the role lists changed
create or replace function public.resolve_review(
  p_queue_id  uuid,
  p_action    text,
  p_member_id uuid default null
)
returns table (enquiry_id uuid, resolution text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  q         record;
  e         record;
  v_member  uuid;
  v_res     text;
  v_by      uuid;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  -- matches review_queue_update RLS: super_admin/admin/sales
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to resolve reviews';
  end if;
  v_by := app.current_profile_id();

  select rq.* into q from enquiry_review_queue rq where rq.id = p_queue_id for update;
  if not found then
    raise exception 'review item not found';
  end if;
  if q.status <> 'open' then
    raise exception 'review item already resolved';
  end if;

  if p_action = 'link' then
    if p_member_id is null then
      raise exception 'no candidate member selected';
    end if;
    if p_member_id is distinct from q.candidate_member_id
       and not exists (
         select 1 from enquiry_review_queue rq2
          where rq2.enquiry_id = q.enquiry_id
            and rq2.status = 'open'
            and rq2.candidate_member_id = p_member_id) then
      raise exception 'selected member is not a listed candidate for this review';
    end if;
    if not exists (select 1 from members m where m.id = p_member_id and m.deleted_at is null) then
      raise exception 'candidate member no longer exists';
    end if;
    update enquiries en set member_id = p_member_id where en.id = q.enquiry_id;
    update enquiry_review_queue rq
       set status = 'linked', resolved_by = v_by, resolved_at = now()
     where rq.id = p_queue_id;
    v_res := 'linked';

  elsif p_action = 'create_new' then
    -- phone already belongs to a live member for these reasons — never fork it
    if q.reason in ('shared_phone', 'phone_conflict_name') then
      raise exception 'phone already belongs to an existing member — link instead';
    end if;
    select en.* into e from enquiries en where en.id = q.enquiry_id;
    if not found then
      raise exception 'enquiry for this review no longer exists';
    end if;
    if e.phone_normalized is null then
      raise exception 'phone is unparseable — fix the enquiry phone first';
    end if;
    insert into members (name, phone, email)
    values (e.name, e.phone_normalized, e.email)
    on conflict (phone) where deleted_at is null do nothing
    returning members.id into v_member;
    if v_member is null then
      -- someone created this member since the review was queued
      raise exception 'phone already belongs to an existing member — link instead';
    end if;
    update enquiries en set member_id = v_member where en.id = q.enquiry_id;
    update enquiry_review_queue rq
       set status = 'new_member', resolved_by = v_by, resolved_at = now()
     where rq.id = p_queue_id;
    v_res := 'new_member';

  elsif p_action = 'dismiss' then
    update enquiry_review_queue rq
       set status = 'dismissed', resolved_by = v_by, resolved_at = now()
     where rq.id = p_queue_id;
    v_res := 'dismissed';

  else
    raise exception 'unknown review action: %', p_action;
  end if;

  -- close any remaining open rows for this enquiry
  update enquiry_review_queue rq
     set status = 'dismissed', resolved_by = v_by, resolved_at = now()
   where rq.enquiry_id = q.enquiry_id and rq.status = 'open' and rq.id <> p_queue_id;

  return query select q.enquiry_id, v_res;
end;
$$;

-- assign_enquiry_owner: from 005_assignment_hardening.sql, only the role lists changed
create or replace function public.assign_enquiry_owner(p_enquiry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted  boolean;
  v_dest     text;
  v_owner    uuid;
  v_rule_id  uuid;
  v_assignee uuid;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role.
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  -- roles with enquiry write access only
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to assign enquiries';
  end if;

  -- serialize all round-robin decisions
  perform pg_advisory_xact_lock(hashtext('routing_round_robin'));

  select destination_interest, owner_profile_id
    into v_dest, v_owner
    from enquiries where id = p_enquiry_id;
  if not found then
    raise exception 'enquiry % not found', p_enquiry_id;
  end if;

  -- Sales (non-admin) callers may only assign unassigned or their own
  -- enquiries — mirrors the enquiries UPDATE RLS policy this SECURITY
  -- DEFINER function would otherwise bypass.
  if not v_trusted
     and app.has_role(array['sales'])
     and not app.has_role(array['super_admin','admin','ops']) then
    if v_owner is not null and v_owner is distinct from app.current_profile_id() then
      raise exception 'sales may only assign unassigned enquiries or their own';
    end if;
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

-- save_calc_scenario: from 009_calc_write_integrity.sql, only the role lists changed
create or replace function public.save_calc_scenario(p_payload jsonb)
returns table (
  id             uuid,
  scenario_no    text,
  name           text,
  inputs         jsonb,
  pax            integer,
  per_pax_price  numeric,
  margin_percent numeric,
  created_at     timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  v_name    text;
  v_inputs  jsonb;
  v_outputs jsonb;
  v_pax     integer;
  v_per_pax numeric;
  v_total   numeric;
  v_margin  numeric;
  v_fy      text;
  v_enquiry uuid;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role (004/005 pattern).
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  -- mirrors the old calc_scenarios_insert RLS: super_admin/admin/sales
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to save scenarios';
  end if;

  v_name := btrim(coalesce(p_payload->>'name', ''));
  if v_name = '' or char_length(v_name) > 200 then
    raise exception 'invalid scenario name';
  end if;

  -- minimal server-side shape check; deep sanitize + recompute live in TS
  v_inputs  := p_payload->'inputs';
  v_outputs := p_payload->'outputs';
  if jsonb_typeof(v_inputs) is distinct from 'object'
     or jsonb_typeof(v_inputs->'engine') is distinct from 'object'
     or jsonb_typeof(v_outputs) is distinct from 'object' then
    raise exception 'invalid scenario payload shape';
  end if;

  v_fy := p_payload->>'tax_rules_fy';
  if v_fy is null or v_fy !~ '^\d{2}-\d{2}$' then
    raise exception 'invalid tax_rules fy';
  end if;

  v_pax     := (p_payload->>'pax')::integer;
  v_per_pax := (p_payload->>'per_pax_price')::numeric;
  v_total   := (p_payload->>'total_price')::numeric;
  v_margin  := (p_payload->>'margin_percent')::numeric;  -- nullable
  if v_pax is null or v_pax < 1 or v_pax > 999 then
    raise exception 'invalid pax';
  end if;
  if v_per_pax is null or v_per_pax < 0 or v_per_pax > 9999999999.99
     or v_total is distinct from v_per_pax * v_pax
     or v_total > 9999999999.99 then
    raise exception 'invalid price columns';
  end if;
  if v_margin is not null and abs(v_margin) > 999.999 then
    raise exception 'invalid margin';
  end if;
  v_enquiry := nullif(p_payload->>'enquiry_id', '')::uuid;

  return query
  insert into calc_scenarios
    (name, inputs, outputs, per_pax_price, pax, total_price, margin_percent,
     tax_rules_fy, enquiry_id, created_by)
  values
    (v_name, v_inputs, v_outputs, v_per_pax, v_pax, v_per_pax * v_pax,
     v_margin, v_fy, v_enquiry, app.current_profile_id())
  returning calc_scenarios.id, calc_scenarios.scenario_no, calc_scenarios.name,
            calc_scenarios.inputs, calc_scenarios.pax, calc_scenarios.per_pax_price,
            calc_scenarios.margin_percent, calc_scenarios.created_at;
end;
$$;

-- delete_calc_scenario: from 009_calc_write_integrity.sql, only the role lists changed
create or replace function public.delete_calc_scenario(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  v_row     record;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');
  if not v_trusted and not app.has_role(array['super_admin','admin','sales','ops']) then
    raise exception 'not permitted to delete scenarios';
  end if;

  select s.created_by, s.deleted_at into v_row
    from calc_scenarios s where s.id = p_id for update;
  if not found or v_row.deleted_at is not null then
    return false;  -- gone already (idempotent from the UI's point of view)
  end if;

  if not v_trusted
     and not app.has_role(array['super_admin','admin','ops'])
     and v_row.created_by is distinct from app.current_profile_id() then
    raise exception 'not permitted to delete this scenario';
  end if;

  update calc_scenarios s set deleted_at = now() where s.id = p_id;
  return true;
end;
$$;

-- replace_proposal_items: from 010_proposal_followups.sql, only the role lists changed
create or replace function public.replace_proposal_items(
  p_proposal_id uuid,
  p_items       jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  prop      proposals;
  it        jsonb;
  i         integer := 0;
  v_desc    text;
  v_qty     numeric;
  v_price   numeric;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'line items payload must be a JSON array';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'too many line items — the limit is 50';
  end if;

  select * into prop from proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'proposal not found';
  end if;
  if not v_trusted
     and not app.has_role(array['super_admin','admin','ops'])
     and not (app.has_role(array['sales']) and prop.created_by = app.current_profile_id()) then
    raise exception 'not permitted to edit this proposal';
  end if;
  if prop.status <> 'draft' then
    raise exception 'proposal items are frozen once the proposal leaves draft';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    i := i + 1;
    v_desc := btrim(coalesce(it->>'description', ''));
    if v_desc = '' or length(v_desc) > 500 then
      raise exception 'line item %: description is required (max 500 characters)', i;
    end if;
    if jsonb_typeof(it->'quantity') <> 'number' then
      raise exception 'line item %: quantity must be between 1 and 9999', i;
    end if;
    v_qty := (it->>'quantity')::numeric;
    if v_qty < 1 or v_qty > 9999 then
      raise exception 'line item %: quantity must be between 1 and 9999', i;
    end if;
    if it->'unit_price' is not null and jsonb_typeof(it->'unit_price') <> 'null' then
      if jsonb_typeof(it->'unit_price') <> 'number' then
        raise exception 'line item %: unit price must be between 0 and 9999999999.99', i;
      end if;
      v_price := (it->>'unit_price')::numeric;
      if v_price < 0 or v_price > 9999999999.99 then
        raise exception 'line item %: unit price must be between 0 and 9999999999.99', i;
      end if;
    end if;
  end loop;

  -- atomic replace: both statements share this transaction, so a failure
  -- anywhere leaves the previous items untouched
  delete from proposal_items where proposal_id = p_proposal_id;

  insert into proposal_items (proposal_id, position, description, quantity, unit_price, amount)
  select p_proposal_id,
         t.ord,
         btrim(t.e->>'description'),
         (t.e->>'quantity')::numeric,
         (t.e->>'unit_price')::numeric,
         case when t.e->>'unit_price' is null then null
              else round((t.e->>'quantity')::numeric * (t.e->>'unit_price')::numeric, 2)
         end
    from jsonb_array_elements(p_items) with ordinality t(e, ord);
end;
$$;

-- issue_proposal_token: from 008_proposals_bookings.sql, only the role lists changed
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
     and not app.has_role(array['super_admin','admin','ops'])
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

