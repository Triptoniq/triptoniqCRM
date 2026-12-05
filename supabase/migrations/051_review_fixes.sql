-- 051: Sprint 3 review fixes (2026-10-07).
--   * S1 consent forgery: staff could set proposals.accept_consent_at /
--     accept_consent_text_version directly (sales on their own proposals), and
--     050's trigger turned that into a "given" consent record — future-dated, it
--     outranked any later withdrawal. Now only public_respond_proposal (security
--     definer) may set them, and the trigger records consent only on an actual
--     accept, stamped with the database clock.
--   * #4 trip_pnl: a tour with no proposal snapshot (e.g. legacy import) had
--     GST/TCS counted as revenue. Now worked back from the total with the same
--     rates invoicing uses (027): GST, and TCS on international trips.
--   * #6 an expense may link only a vendor payment whose booking is on the
--     same trip.
--   * #9 reopening restores the status the trip had before closing (was always
--     'confirmed').
--   * #10 the overdue-task sync skips tasks already notified to their owner.
--   * #8 log_read(): sensitive-read audit row as the caller, skipped when the
--     same person logged the same read in the last 10 minutes (re-renders after
--     unrelated saves were flooding the log). Staff can't read audit_log, so
--     the check has to live in the database.
-- Idempotent.

-- ------------------------------------------------------------
-- S1
-- ------------------------------------------------------------
create or replace function public.guard_proposal_consent()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.accept_consent_at is distinct from old.accept_consent_at
          or new.accept_consent_text_version is distinct from old.accept_consent_text_version) then
    raise exception 'consent is recorded only when the customer accepts online';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_proposal_consent() from public, anon, authenticated;

drop trigger if exists trg_proposals_consent_guard on public.proposals;
create trigger trg_proposals_consent_guard
  before update on public.proposals
  for each row execute function public.guard_proposal_consent();

create or replace function public.record_proposal_consent()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.accept_consent_at is not null and old.accept_consent_at is null
     and new.status = 'accepted' and new.member_id is not null then
    insert into consent_records (member_id, granted, policy_version, source, proposal_id)
    values (new.member_id, true, new.accept_consent_text_version, 'public_proposal', new.id)
    on conflict (proposal_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public.record_proposal_consent() from public, anon, authenticated;

-- ------------------------------------------------------------
-- #6 + (unchanged) closed-trip lock
-- ------------------------------------------------------------
create or replace function public.guard_trip_expense()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_trip uuid := case when tg_op = 'DELETE' then old.trip_id else new.trip_id end;
begin
  if tg_op = 'UPDATE' and new.trip_id <> old.trip_id then
    raise exception 'an expense cannot move to another trip';
  end if;
  if exists (select 1 from trips where id = v_trip and closed_at is not null) then
    raise exception 'trip is closed — reopen it to change expenses';
  end if;
  if tg_op <> 'DELETE' and new.vendor_payment_id is not null
     and not exists (select 1 from vendor_payments vp join bookings b on b.id = vp.booking_id
                      where vp.id = new.vendor_payment_id and b.trip_id = new.trip_id) then
    raise exception 'that vendor payment is not for a booking on this trip';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.guard_trip_expense() from public, anon, authenticated;

-- ------------------------------------------------------------
-- #4 revenue for tours without a snapshot
-- ------------------------------------------------------------
create or replace function public.trip_pnl(p_trip_ids uuid[])
returns table (trip_id uuid, pnl jsonb)
language plpgsql stable security definer set search_path = public as $$
declare
  v_gst numeric := current_booking_gst_rate();
  v_tcs numeric := current_tcs_intl_rate();
begin
  if not app.has_role(array['super_admin','admin','ops']) then
    raise exception 'not permitted';
  end if;
  return query
  with b as (
    select bk.trip_id,
           case when bk.type = 'tour' and (p.pricing_snapshot ? 'totalNetRevenue')
                  then (p.pricing_snapshot->>'totalNetRevenue')::numeric
                when bk.type = 'tour'   -- same work-back as the invoice draft (027)
                  then round(bk.total_amount / (1 + v_gst / 100)
                             / (1 + case when tr.international then v_tcs else 0 end / 100), 2)
                else bk.total_amount - coalesce(bk.gst_amount, 0) end as revenue,
           case when bk.type = 'tour' and (p.pricing_snapshot ? 'totalCost')
                  then (p.pricing_snapshot->>'totalCost')::numeric
                when bk.type = 'flight' then bk.fare_amount
                else null end as planned
      from bookings bk
      join trips tr on tr.id = bk.trip_id
      left join proposals p on p.id = bk.proposal_id
     where bk.trip_id = any(p_trip_ids) and bk.status <> 'cancelled'
  ),
  bs as (
    select b.trip_id,
           count(*)::int as n,
           round(sum(b.revenue), 2) as revenue,
           round(sum(coalesce(b.planned, 0)), 2) as planned,
           bool_and(b.planned is not null) as planned_complete
      from b group by b.trip_id
  ),
  es as (
    select e.trip_id, round(sum(e.cat_total), 2) as actual,
           jsonb_object_agg(e.category, e.cat_total) as by_category
      from (select x.trip_id, x.category, sum(x.amount) as cat_total
              from trip_expenses x where x.trip_id = any(p_trip_ids)
             group by x.trip_id, x.category) e
     group by e.trip_id
  )
  select t.id,
         jsonb_build_object(
           'bookings',         coalesce(bs.n, 0),
           'revenue',          coalesce(bs.revenue, 0),
           'planned_cost',     coalesce(bs.planned, 0),
           'planned_complete', coalesce(bs.planned_complete, true),
           'actual_cost',      coalesce(es.actual, 0),
           'by_category',      coalesce(es.by_category, '{}'::jsonb),
           'planned_margin',   coalesce(bs.revenue, 0) - coalesce(bs.planned, 0),
           'actual_margin',    coalesce(bs.revenue, 0) - coalesce(es.actual, 0))
    from trips t
    left join bs on bs.trip_id = t.id
    left join es on es.trip_id = t.id
   where t.id = any(p_trip_ids);
end;
$$;
revoke all on function public.trip_pnl(uuid[]) from public, anon;
grant execute on function public.trip_pnl(uuid[]) to authenticated;

-- ------------------------------------------------------------
-- #9 remember the status before closing
-- ------------------------------------------------------------
alter table public.trip_pnl_snapshots add column if not exists prev_status text
  check (prev_status is null or prev_status in ('planning','confirmed','completed'));

create or replace function public.close_trip_pnl(p_trip_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t trips;
  v jsonb;
begin
  if not app.has_role(array['super_admin','admin','ops']) then
    raise exception 'not permitted';
  end if;
  select * into t from trips where id = p_trip_id for update;
  if not found then raise exception 'trip not found'; end if;
  if t.status = 'cancelled' then raise exception 'trip is cancelled'; end if;
  if t.closed_at is not null then raise exception 'trip is already closed'; end if;
  select x.pnl into v from trip_pnl(array[p_trip_id]) x;
  update trips set status = 'completed', closed_at = now(), closed_by = app.current_profile_id()
   where id = p_trip_id;
  insert into trip_pnl_snapshots (trip_id, pnl, closed_by, prev_status)
  values (p_trip_id, v, app.current_profile_id(), t.status)
  on conflict (trip_id) do update
    set pnl = excluded.pnl, closed_at = now(), closed_by = excluded.closed_by, prev_status = excluded.prev_status;
  return v;
end;
$$;
revoke all on function public.close_trip_pnl(uuid) from public, anon;
grant execute on function public.close_trip_pnl(uuid) to authenticated;

create or replace function public.reopen_trip_pnl(p_trip_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_prev text;
begin
  if not app.has_role(array['super_admin','admin']) then
    raise exception 'not permitted';
  end if;
  select prev_status into v_prev from trip_pnl_snapshots where trip_id = p_trip_id;
  update trips set closed_at = null, closed_by = null, status = coalesce(v_prev, 'confirmed')
   where id = p_trip_id and closed_at is not null;
  if not found then raise exception 'trip is not closed'; end if;
  delete from trip_pnl_snapshots where trip_id = p_trip_id;
end;
$$;
revoke all on function public.reopen_trip_pnl(uuid) from public, anon;
grant execute on function public.reopen_trip_pnl(uuid) to authenticated;

-- ------------------------------------------------------------
-- #10 skip tasks already notified to their owner
-- ------------------------------------------------------------
create or replace function public.sync_task_notifications()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    return;   -- hr: nothing to sync, and the bell must still load
  end if;
  for r in
    select k.id, k.title, k.due_date, k.trip_id, coalesce(k.assignee_id, t.created_by) as owner, t.name as trip
      from pre_trip_tasks k
      join trips t on t.id = k.trip_id
     where k.status = 'open'
       and k.due_date < v_today
       and t.status in ('planning','confirmed')
       and not exists (select 1 from notifications n
                        where n.dedupe_key = 'task:' || k.id || ':' || k.due_date
                          and n.recipient_id = coalesce(k.assignee_id, t.created_by))
  loop
    perform app.notify(
      r.owner,
      'task_overdue',
      r.title || ' overdue',
      r.trip || ' · was due ' || to_char(r.due_date, 'DD Mon YYYY'),
      '/trips/' || r.trip_id,
      'task:' || r.id || ':' || r.due_date);
  end loop;
end;
$$;
revoke all on function public.sync_task_notifications() from public, anon;
grant execute on function public.sync_task_notifications() to authenticated;

-- ------------------------------------------------------------
-- #8 deduplicated read log
-- ------------------------------------------------------------
create index if not exists idx_audit_log_actor_recent on public.audit_log (actor_profile_id, entity_id, created_at desc);

create or replace function public.log_read(p_entity_table text, p_entity_id uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := app.current_profile_id();
begin
  if v_me is null or p_action !~ '^read:[a-z_]+$' then
    return;
  end if;
  if exists (select 1 from audit_log
              where actor_profile_id = v_me and entity_id = p_entity_id and action = p_action
                and created_at > now() - interval '10 minutes') then
    return;
  end if;
  insert into audit_log (actor_profile_id, action, entity_table, entity_id)
  values (v_me, p_action, p_entity_table, p_entity_id);
end;
$$;
revoke all on function public.log_read(text, uuid, text) from public, anon;
grant execute on function public.log_read(text, uuid, text) to authenticated;
