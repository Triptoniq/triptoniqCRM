-- 066: Sales reads every lead (founder 2026-12-11) so the Leads board can
-- show the whole team's pipeline with a staff filter. Writes are unchanged:
-- sales still edits, moves and assigns only unassigned leads or its own (054).
-- Idempotent.
drop policy if exists enquiries_select on public.enquiries;
create policy enquiries_select on public.enquiries for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
