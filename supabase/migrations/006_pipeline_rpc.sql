-- 006_pipeline_rpc.sql — Travis CRM Slice 2 review fixes (architectural)
-- Moves the whole dedupe pipeline + review resolution + import bookkeeping
-- into SECURITY DEFINER RPCs so each app operation is ONE transaction:
--   1. create_enquiry_pipeline — normalize → match → link/create/review →
--      assign, atomic. Fixes the concurrent-member-create race (ON CONFLICT
--      on uq_members_phone_live → re-match + link) and makes leadgen_id
--      duplicates atomic (unique violation → outcome 'duplicate', no partial
--      writes — the whole subtransaction rolls back).
--   2. resolve_review — queue-row validation + enquiry link + resolution in
--      one statement path; create_new rejected for reasons where the phone
--      already belongs to a live member.
--   3. record_import_row / finalize_import_batch — definer fns with
--      uploader-or-admin checks. Chosen over widening import UPDATE RLS
--      because it keeps writes scoped to "your own batch" instead of handing
--      sales/ops blanket UPDATE on import tables.
-- All role checks use the hardened trusted-context test from 004/005:
-- NULL auth.uid() is only trusted when current role is not a PostgREST
-- user role. Idempotent.

-- ============================================================
-- 1. create_enquiry_pipeline
-- ============================================================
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
  if not v_trusted and not app.has_role(array['super_admin','admin','sales']) then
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

revoke all on function public.create_enquiry_pipeline(text,text,text,text,text,numeric,integer,text,text,jsonb,uuid) from public, anon;
grant execute on function public.create_enquiry_pipeline(text,text,text,text,text,numeric,integer,text,text,jsonb,uuid) to authenticated;

-- ============================================================
-- 2. resolve_review
-- ============================================================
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
  if not v_trusted and not app.has_role(array['super_admin','admin','sales']) then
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

revoke all on function public.resolve_review(uuid,text,uuid) from public, anon;
grant execute on function public.resolve_review(uuid,text,uuid) to authenticated;

-- ============================================================
-- 3. Import bookkeeping — uploader-or-admin scoped definer fns
-- (chosen over widening import UPDATE RLS: writes stay scoped to own batch)
-- ============================================================
create or replace function public.record_import_row(
  p_row_id     uuid,
  p_status     text,
  p_error      text default null,
  p_enquiry_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted  boolean;
  v_uploader uuid;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  select b.uploaded_by into v_uploader
    from import_rows r join import_batches b on b.id = r.batch_id
   where r.id = p_row_id;
  if not found then
    raise exception 'import row not found';
  end if;
  if not v_trusted
     and not app.has_role(array['super_admin','admin'])
     and (v_uploader is null or v_uploader is distinct from app.current_profile_id()) then
    raise exception 'not permitted to update this import row';
  end if;
  if p_status not in ('pending','imported','duplicate','review','rejected') then
    raise exception 'invalid import row status: %', p_status;
  end if;

  update import_rows r
     set status = p_status, error = p_error,
         enquiry_id = coalesce(p_enquiry_id, r.enquiry_id)
   where r.id = p_row_id;
end;
$$;

revoke all on function public.record_import_row(uuid,text,text,uuid) from public, anon;
grant execute on function public.record_import_row(uuid,text,text,uuid) to authenticated;

create or replace function public.finalize_import_batch(
  p_batch_id uuid,
  p_imported integer,
  p_review   integer,
  p_rejected integer,
  p_status   text default 'done',
  p_error    text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted  boolean;
  v_uploader uuid;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  select b.uploaded_by into v_uploader from import_batches b where b.id = p_batch_id;
  if not found then
    raise exception 'import batch not found';
  end if;
  if not v_trusted
     and not app.has_role(array['super_admin','admin'])
     and (v_uploader is null or v_uploader is distinct from app.current_profile_id()) then
    raise exception 'not permitted to finalize this import batch';
  end if;
  if p_status not in ('done','failed') then
    raise exception 'invalid import batch status: %', p_status;
  end if;

  update import_batches b
     set imported_count = greatest(coalesce(p_imported, 0), 0),
         review_count   = greatest(coalesce(p_review, 0), 0),
         rejected_count = greatest(coalesce(p_rejected, 0), 0),
         status = p_status,
         error = p_error
   where b.id = p_batch_id;
end;
$$;

revoke all on function public.finalize_import_batch(uuid,integer,integer,integer,text,text) from public, anon;
grant execute on function public.finalize_import_batch(uuid,integer,integer,integer,text,text) to authenticated;
