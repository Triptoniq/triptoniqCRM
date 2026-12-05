-- 055: lead updates + follow-ups (founder 2026-10-21).
--   * enquiry_updates: a dated log per lead of what the customer said after
--     being contacted. Optional status (the app also moves the card) and an
--     optional next follow-up date.
--   * The latest update (by its date, then entry time) is copied onto the
--     lead by trigger: enquiries.last_update_on / last_update_note /
--     next_follow_up_on, so the board and dashboard read one row per lead.
--     A newer update without a follow-up date clears the follow-up: the call
--     happened, nothing is pending until someone sets a new date.
--   * Who may write: whoever may edit the lead (enquiries_update RLS: admins
--     and ops any lead, sales their own). Edit / delete: the writer, or admins.
--     created_by is always the caller; enquiry_id and created_by never change.
--   * Follow-up due → bell: sync_follow_up_notifications() runs when the bell
--     loads (like 045/048). Only the lead's owner is told (not every admin:
--     follow-ups are routine); unassigned leads, or an owner who has left, go
--     to admins. Open leads only.
-- Idempotent.

create table if not exists public.enquiry_updates (
  id            uuid primary key default gen_random_uuid(),
  enquiry_id    uuid not null references public.enquiries(id) on delete cascade,
  update_on     date not null default public.today_ist(),
  note          text not null check (length(btrim(note)) between 1 and 2000),
  status_after  text check (status_after in ('new','contacted','quoted','won','lost')),
  follow_up_on  date,
  created_by    uuid not null references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint enquiry_updates_follow_up_after check (follow_up_on is null or follow_up_on >= update_on)
);
create index if not exists idx_enquiry_updates_enquiry
  on public.enquiry_updates (enquiry_id, update_on desc, created_at desc);

alter table public.enquiries add column if not exists last_update_on    date;
alter table public.enquiries add column if not exists last_update_note  text;
alter table public.enquiries add column if not exists next_follow_up_on date;
create index if not exists idx_enquiries_next_follow_up
  on public.enquiries (next_follow_up_on) where next_follow_up_on is not null;

-- ------------------------------------------------------------
-- stamp: caller is the writer; the row can't move to another lead or writer;
-- no dates in the future (an update records what already happened)
-- ------------------------------------------------------------
create or replace function public.stamp_enquiry_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := app.current_profile_id();
    if new.created_by is null then raise exception 'not permitted to add lead updates'; end if;
  else
    new.created_by := old.created_by;
    new.enquiry_id := old.enquiry_id;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  new.note := btrim(new.note);
  if new.update_on > public.today_ist() then
    raise exception 'update date cannot be in the future';
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_enquiry_update() from public, anon, authenticated;
drop trigger if exists trg_enquiry_updates_stamp on public.enquiry_updates;
create trigger trg_enquiry_updates_stamp
  before insert or update on public.enquiry_updates
  for each row execute function public.stamp_enquiry_update();

-- ------------------------------------------------------------
-- roll the latest update onto the lead (definer: runs whoever wrote it)
-- ------------------------------------------------------------
create or replace function public.rollup_enquiry_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_enq uuid := coalesce(new.enquiry_id, old.enquiry_id);
  u     enquiry_updates;
begin
  select * into u from enquiry_updates
   where enquiry_id = v_enq
   order by update_on desc, created_at desc
   limit 1;
  update enquiries
     set last_update_on    = u.update_on,
         last_update_note  = left(u.note, 280),
         next_follow_up_on = u.follow_up_on
   where id = v_enq;
  return null;
end;
$$;
revoke all on function public.rollup_enquiry_update() from public, anon, authenticated;
drop trigger if exists trg_enquiry_updates_rollup on public.enquiry_updates;
create trigger trg_enquiry_updates_rollup
  after insert or update or delete on public.enquiry_updates
  for each row execute function public.rollup_enquiry_update();

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
alter table public.enquiry_updates enable row level security;
revoke all on public.enquiry_updates from anon;
grant select, insert, update, delete on public.enquiry_updates to authenticated;

-- see the updates of every lead you can see (enquiries RLS applies inside)
drop policy if exists enquiry_updates_select on public.enquiry_updates;
create policy enquiry_updates_select on public.enquiry_updates for select
  using (exists (select 1 from public.enquiries e where e.id = enquiry_id));

-- add: whoever may edit the lead (mirrors enquiries_update)
drop policy if exists enquiry_updates_insert on public.enquiry_updates;
create policy enquiry_updates_insert on public.enquiry_updates for insert
  with check (app.has_role(array['super_admin','admin','ops'])
              or (app.has_role(array['sales']) and exists (
                    select 1 from public.enquiries e
                     where e.id = enquiry_id and e.owner_profile_id = app.current_profile_id())));

-- edit / delete: the writer (while still staff who work leads), or admins
drop policy if exists enquiry_updates_update on public.enquiry_updates;
create policy enquiry_updates_update on public.enquiry_updates for update
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales','ops']) and created_by = app.current_profile_id()))
  with check (app.has_role(array['super_admin','admin'])
              or (app.has_role(array['sales','ops']) and created_by = app.current_profile_id()));
drop policy if exists enquiry_updates_delete on public.enquiry_updates;
create policy enquiry_updates_delete on public.enquiry_updates for delete
  using (app.has_role(array['super_admin','admin'])
         or (app.has_role(array['sales','ops']) and created_by = app.current_profile_id()));

-- ------------------------------------------------------------
-- follow-up due → notification
-- ------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('proposal_viewed','proposal_accepted','proposal_declined','payment_due',
                  'task_overdue','follow_up_due'));

create or replace function public.sync_follow_up_notifications()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := public.today_ist();
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    return;   -- hr: nothing to sync, and the bell must still load
  end if;
  insert into notifications (recipient_id, kind, title, body, href, dedupe_key)
  select r.id,
         'follow_up_due',
         'Follow up: ' || e.name,
         coalesce(e.destination_interest || ' · ', '')
           || case when e.next_follow_up_on < v_today
                   then 'was due ' || to_char(e.next_follow_up_on, 'DD Mon YYYY')
                   else 'due today' end,
         '/leads/' || e.id,
         'followup:' || e.id || ':' || e.next_follow_up_on
    from enquiries e
    join lateral (
      select p.id from profiles p where p.id = e.owner_profile_id and p.active
      union all
      select p.id from profiles p   -- unassigned, or the owner has left
       where p.active and p.role_key in ('super_admin','admin')
         and not exists (select 1 from profiles o where o.id = e.owner_profile_id and o.active)
    ) r on true
   where e.next_follow_up_on <= v_today
     and e.status in ('new','contacted','quoted')
  on conflict (recipient_id, dedupe_key) do nothing;
end;
$$;
revoke all on function public.sync_follow_up_notifications() from public, anon;
grant execute on function public.sync_follow_up_notifications() to authenticated;
