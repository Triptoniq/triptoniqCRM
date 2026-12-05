-- 057: logging a lead update no longer resets the lead's stage age.
--   The board reads enquiries.updated_at as "in stage since" / "won|lost on",
--   and keeps closed leads for 30 days by it. 055's rollup writes
--   last_update_on / last_update_note / next_follow_up_on onto the lead, which
--   fired trg_enquiries_updated_at, so every note (or edit / delete of one)
--   moved that date. The trigger now skips updates that change only those
--   rollup columns (or nothing at all).
-- Idempotent.

drop trigger if exists trg_enquiries_updated_at on public.enquiries;
create trigger trg_enquiries_updated_at
  before update on public.enquiries
  for each row
  when ((to_jsonb(old) - array['updated_at','last_update_on','last_update_note','next_follow_up_on'])
        is distinct from
        (to_jsonb(new) - array['updated_at','last_update_on','last_update_note','next_follow_up_on']))
  execute function public.set_updated_at();
