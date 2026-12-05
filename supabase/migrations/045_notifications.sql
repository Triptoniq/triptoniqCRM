-- 045: M11 notifications (Sprint 2 Day 23).
--   * notifications: one row per recipient per event. dedupe_key stops the
--     same event notifying twice. Nobody inserts from the app — only the
--     triggers / RPCs below (security definer).
--   * Who gets one: the person who owns the thing (proposal creator, booking
--     owner) AND every active admin/super_admin (founder decision 2026-10-07).
--   * Events: proposal viewed (first view), accepted, declined — trigger on
--     proposals. Payment due — milestones are date-based, so no trigger can
--     see them; sync_payment_due_notifications() runs when the bell loads.
--     Task overdue comes with M9 (Day 29).
--   * Access: read your own; mark read only via mark_notifications_read().
-- Idempotent.

create table if not exists public.notifications (
  id            uuid primary key default gen_random_uuid(),
  recipient_id  uuid not null references public.profiles(id),
  kind          text not null check (kind in ('proposal_viewed','proposal_accepted','proposal_declined','payment_due')),
  title         text not null,
  body          text,
  href          text,
  dedupe_key    text not null,
  read_at       timestamptz,
  created_at    timestamptz not null default now(),
  unique (recipient_id, dedupe_key)
);
create index if not exists idx_notifications_recipient on public.notifications (recipient_id, created_at desc);

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications for select to authenticated
  using (recipient_id = app.current_profile_id());

-- ------------------------------------------------------------
-- notify(): owner + active admins, once per dedupe key.
-- ------------------------------------------------------------
create or replace function app.notify(p_owner uuid, p_kind text, p_title text, p_body text, p_href text, p_key text)
returns void language sql security definer set search_path = public as $$
  insert into notifications (recipient_id, kind, title, body, href, dedupe_key)
  select r.id, p_kind, p_title, p_body, p_href, p_key
    from (select id from profiles where id = p_owner and active
          union
          select id from profiles where active and role_key in ('super_admin','admin')) r
  on conflict (recipient_id, dedupe_key) do nothing
$$;
revoke all on function app.notify(uuid, text, text, text, text, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- Proposal viewed / accepted / declined → notify the creator.
-- ------------------------------------------------------------
create or replace function public.notify_proposal_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_who text;
begin
  if new.status is not distinct from old.status
     or new.status not in ('viewed','accepted','declined') then
    return null;
  end if;
  select name into v_who from members where id = new.member_id;
  perform app.notify(
    new.created_by,
    'proposal_' || new.status,
    new.proposal_no || ' ' || new.status,
    coalesce(v_who || ' · ', '') || new.title,
    case when new.status = 'accepted' and new.booking_id is not null
         then '/bookings/' || new.booking_id
         else '/proposals/' || new.id end,
    'proposal:' || new.id || ':' || new.status);
  return null;
end;
$$;
revoke all on function public.notify_proposal_status() from public, anon, authenticated;

drop trigger if exists trg_proposals_notify on public.proposals;
create trigger trg_proposals_notify
  after update of status on public.proposals
  for each row execute function public.notify_proposal_status();

-- ------------------------------------------------------------
-- Payment due: unpaid milestones overdue or due within 3 days (IST), on
-- active bookings the caller can see. Payments fill milestones in order
-- (position, created_at) — same rule as allocateToMilestones() in the app.
-- One notification per milestone per due date (a moved date re-notifies).
-- Called by the bell on every load; cheap and idempotent.
-- ------------------------------------------------------------
create or replace function public.sync_payment_due_notifications()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
begin
  if not app.is_active_staff() then
    raise exception 'not allowed';
  end if;
  for r in
    select m.id, m.label, m.due_date, b.id as booking_id, b.booking_no, b.owner_profile_id,
           greatest(0, least(m.amount, m.cum - b.received)) as outstanding
      from (select pm.*, sum(pm.amount) over (partition by pm.booking_id
                                              order by pm.position, pm.created_at, pm.id) as cum
              from payment_milestones pm) m
      join (select bk.id, bk.booking_no, bk.owner_profile_id,
                   coalesce((select sum(p.amount) from payments p where p.booking_id = bk.id), 0) as received
              from bookings bk
             where bk.status = 'active'
               and (app.has_role(array['super_admin','admin','ops'])
                    or bk.owner_profile_id = app.current_profile_id())) b
        on b.id = m.booking_id
     where m.due_date is not null and m.due_date <= v_today + 3
  loop
    continue when r.outstanding <= 0;
    perform app.notify(
      r.owner_profile_id,
      'payment_due',
      r.booking_no || ' ' || r.label || case when r.due_date < v_today then ' overdue' else ' due' end,
      '₹' || to_char(r.outstanding, 'FM99,99,99,990.00') || ' due ' || to_char(r.due_date, 'DD Mon YYYY'),
      '/bookings/' || r.booking_id,
      'milestone:' || r.id || ':' || r.due_date);
  end loop;
end;
$$;
revoke all on function public.sync_payment_due_notifications() from public, anon;
grant execute on function public.sync_payment_due_notifications() to authenticated;

-- ------------------------------------------------------------
-- Mark read: given ids, or all of mine when p_ids is null.
-- ------------------------------------------------------------
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns void language sql security definer set search_path = public as $$
  update notifications set read_at = now()
   where recipient_id = app.current_profile_id()
     and read_at is null
     and (p_ids is null or id = any(p_ids))
$$;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
