-- 068: preferred call time from the Meta form ("when would you like us to call?").
-- A real column so it is editable and shows on the board; filled on insert from
-- any form answer whose key mentions "call" — the CSV import and the webhook
-- both land answers in meta, so neither path needs to know about it.
-- Idempotent.

alter table public.enquiries add column if not exists call_slot text
  check (call_slot in ('morning','afternoon','evening'));

-- 'morning_(10_am_–_1_pm)' → 'morning'; no call answer → null
create or replace function public.lead_call_slot(m jsonb) returns text
language sql immutable set search_path = public as $$
  select (regexp_match(lower(string_agg(v, ' ')), 'morning|afternoon|evening'))[1]
  from jsonb_each_text(coalesce(m, '{}'::jsonb)) as t(k, v)
  where k ilike '%call%';
$$;

create or replace function public.enquiries_fill_call_slot() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.call_slot is null then new.call_slot := lead_call_slot(new.meta); end if;
  return new;
end $$;

drop trigger if exists enquiries_fill_call_slot on public.enquiries;
create trigger enquiries_fill_call_slot before insert on public.enquiries
  for each row execute function public.enquiries_fill_call_slot();

-- leads already imported from the sheets
update public.enquiries set call_slot = public.lead_call_slot(meta) where call_slot is null;
