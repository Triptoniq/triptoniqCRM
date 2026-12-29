-- 071: the Leads board took 15-20 s (sales) because enquiries_select called
-- app.has_role() / app.current_profile_id() once per row (7k rows x 8 pages).
-- Wrapping the call in (select ...) makes Postgres evaluate it once per query.
-- Also carries the 066 rule (sales reads every lead), which was never applied
-- on production. Idempotent.
-- ponytail: 77 other policies still call app.* per row; wrap them the same way
-- when another page is slow.
drop policy if exists enquiries_select on public.enquiries;
create policy enquiries_select on public.enquiries for select
  using ((select app.has_role(array['super_admin','admin','ops','sales'])));
