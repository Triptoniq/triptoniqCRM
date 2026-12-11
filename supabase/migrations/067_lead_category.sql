-- 067: lead category (hot / warm / cold), set by whoever may edit the lead.
-- Idempotent.
alter table public.enquiries add column if not exists category text
  check (category in ('hot','warm','cold'));
