-- 047: M9 pre-trip tasks (Sprint 3 Day 28). Founder 2026-10-07: build with
-- the starter templates below; changes later.
--   * task_templates: one row per standard task. applies_to all / domestic /
--     international (trips.international), days_before departure.
--     Admins edit; staff who work trips read.
--   * pre_trip_tasks: the checklist on a trip. Status open / done / skipped;
--     done_by + done_at stamped by trigger (never from the client).
--   * generate_trip_checklist(trip): copies active templates that fit the trip,
--     due = start_date - days_before. Re-running adds only templates not yet
--     on the trip (unique trip_id + template_id). Needs a start date; refused
--     for cancelled / completed trips.
--   * Access as trips (042): admin, ops and sales see and work tasks (trips are
--     open to sales, founder 7 Oct). hr / anon nothing. No hard delete of
--     template-made tasks: skip them; one-off tasks can be deleted.
-- Idempotent.

create table if not exists public.task_templates (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (length(trim(title)) between 1 and 160),
  details      text,
  applies_to   text not null default 'all' check (applies_to in ('all','domestic','international')),
  days_before  integer not null check (days_before between 0 and 365),
  active       boolean not null default true,
  position     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists trg_task_templates_updated_at on public.task_templates;
create trigger trg_task_templates_updated_at
  before update on public.task_templates
  for each row execute function public.set_updated_at();

create table if not exists public.pre_trip_tasks (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips(id),
  template_id  uuid references public.task_templates(id),
  title        text not null check (length(trim(title)) between 1 and 160),
  details      text,
  due_date     date,
  assignee_id  uuid references public.profiles(id),
  status       text not null default 'open' check (status in ('open','done','skipped')),
  done_by      uuid references public.profiles(id),
  done_at      timestamptz,
  created_by   uuid references public.profiles(id) default app.current_profile_id(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (trip_id, template_id)
);
create index if not exists idx_pre_trip_tasks_trip on public.pre_trip_tasks (trip_id, due_date);
create index if not exists idx_pre_trip_tasks_open_due on public.pre_trip_tasks (due_date) where status = 'open';

drop trigger if exists trg_pre_trip_tasks_updated_at on public.pre_trip_tasks;
create trigger trg_pre_trip_tasks_updated_at
  before update on public.pre_trip_tasks
  for each row execute function public.set_updated_at();

-- Who closed it and when: always the caller, never client-supplied.
create or replace function public.stamp_pre_trip_task()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'open' then
    new.done_by := null;
    new.done_at := null;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    new.done_by := app.current_profile_id();
    new.done_at := now();
  else
    new.done_by := old.done_by;
    new.done_at := old.done_at;
  end if;
  if tg_op = 'UPDATE' and (new.trip_id <> old.trip_id or new.template_id is distinct from old.template_id) then
    raise exception 'a task cannot move to another trip or template';
  end if;
  return new;
end;
$$;

revoke all on function public.stamp_pre_trip_task() from public, anon, authenticated;

drop trigger if exists trg_pre_trip_tasks_stamp on public.pre_trip_tasks;
create trigger trg_pre_trip_tasks_stamp
  before insert or update on public.pre_trip_tasks
  for each row execute function public.stamp_pre_trip_task();

-- ------------------------------------------------------------
-- Generate / top up a trip's checklist from the active templates.
-- Returns how many tasks were added.
-- ------------------------------------------------------------
create or replace function public.generate_trip_checklist(p_trip_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  t trips;
  n integer;
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    raise exception 'not permitted';
  end if;
  select * into t from trips where id = p_trip_id;
  if not found then raise exception 'trip not found'; end if;
  if t.status in ('cancelled','completed') then raise exception 'trip is %', t.status; end if;
  if t.start_date is null then raise exception 'set the trip start date first'; end if;

  insert into pre_trip_tasks (trip_id, template_id, title, details, due_date)
  select t.id, tt.id, tt.title, tt.details, t.start_date - tt.days_before
    from task_templates tt
   where tt.active
     and (tt.applies_to = 'all'
          or (tt.applies_to = 'international' and t.international)
          or (tt.applies_to = 'domestic' and not t.international))
   order by tt.days_before desc, tt.position
  on conflict (trip_id, template_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.generate_trip_checklist(uuid) from public, anon;
grant execute on function public.generate_trip_checklist(uuid) to authenticated;

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
alter table public.task_templates enable row level security;
alter table public.pre_trip_tasks enable row level security;

drop policy if exists task_templates_select on public.task_templates;
create policy task_templates_select on public.task_templates for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists task_templates_write on public.task_templates;
create policy task_templates_write on public.task_templates for all
  using (app.has_role(array['super_admin','admin']))
  with check (app.has_role(array['super_admin','admin']));

drop policy if exists pre_trip_tasks_select on public.pre_trip_tasks;
create policy pre_trip_tasks_select on public.pre_trip_tasks for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists pre_trip_tasks_insert on public.pre_trip_tasks;
create policy pre_trip_tasks_insert on public.pre_trip_tasks for insert
  with check (app.has_role(array['super_admin','admin','ops','sales']) and template_id is null);
drop policy if exists pre_trip_tasks_update on public.pre_trip_tasks;
create policy pre_trip_tasks_update on public.pre_trip_tasks for update
  using (app.has_role(array['super_admin','admin','ops','sales']))
  with check (app.has_role(array['super_admin','admin','ops','sales']));
drop policy if exists pre_trip_tasks_delete on public.pre_trip_tasks;
create policy pre_trip_tasks_delete on public.pre_trip_tasks for delete
  using (app.has_role(array['super_admin','admin','ops','sales']) and template_id is null);

revoke all on public.task_templates, public.pre_trip_tasks from anon, public;
revoke delete on public.task_templates from authenticated;

-- ------------------------------------------------------------
-- Starter templates (founder 7 Oct: use these, adjust later). Seeded once.
-- ------------------------------------------------------------
insert into public.task_templates (title, applies_to, days_before, position)
select v.title, v.applies_to, v.days_before, v.position
  from (values
    ('Collect passport copies',          'international', 45, 1),
    ('Visa application submitted',       'international', 30, 2),
    ('Travel insurance issued',          'international', 21, 3),
    ('Forex / TCS documents collected',  'international', 14, 4),
    ('Hotels reconfirmed',               'all',           14, 5),
    ('Final itinerary sent to customer', 'all',            7, 6),
    ('Vouchers and tickets shared',      'all',            3, 7),
    ('Pre-departure call / WhatsApp',    'all',            1, 8)
  ) as v(title, applies_to, days_before, position)
 where not exists (select 1 from public.task_templates);
