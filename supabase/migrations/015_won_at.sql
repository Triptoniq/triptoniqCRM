-- 015_won_at.sql — dedicated won date on enquiries (fixes DEVIATIONS #18).
-- The WON column's "this month" sum used updated_at, so any later edit to a
-- won enquiry re-dated it. won_at is owned by a trigger:
--   * status becomes 'won'  → won_at = now()
--   * status leaves 'won'   → won_at = null (reopened)
--   * anything else         → won_at kept as-is (clients can't overwrite it)
-- Existing won rows are backfilled from updated_at (best available signal).
-- Idempotent.

alter table public.enquiries add column if not exists won_at timestamptz;

create or replace function public.enquiries_set_won_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.won_at := case when new.status = 'won' then now() else null end;
  elsif new.status = 'won' and old.status is distinct from 'won' then
    new.won_at := now();
  elsif new.status <> 'won' then
    new.won_at := null;
  else
    new.won_at := old.won_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enquiries_won_at on public.enquiries;
create trigger trg_enquiries_won_at
  before insert or update on public.enquiries
  for each row execute function public.enquiries_set_won_at();

-- Backfill before the trigger matters for these rows. The UPDATE fires the
-- trigger with status unchanged, which would keep old.won_at (null), and
-- would bump updated_at — so disable both for the backfill only.
alter table public.enquiries disable trigger trg_enquiries_won_at;
alter table public.enquiries disable trigger trg_enquiries_updated_at;
update public.enquiries
   set won_at = updated_at
 where status = 'won' and won_at is null;
alter table public.enquiries enable trigger trg_enquiries_updated_at;
alter table public.enquiries enable trigger trg_enquiries_won_at;

create index if not exists idx_enquiries_won_at on public.enquiries (won_at) where won_at is not null;
