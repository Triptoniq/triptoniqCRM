-- 058: CA-confirmed tax rules (27 Oct 2026).
--   SAC 998552 on every invoice line (was 9985), tour GST 5%, TCS 2% flat on
--   international packages (on the GST-inclusive amount, as before). The rates
--   match the built-in defaults, so totals don't change; seeding them just
--   replaces the "default rates" fallback with confirmed rows for FY 26-27.
--   Draft invoice lines move to the new SAC; issued ones keep what they printed.
-- Idempotent.

alter table public.invoice_items alter column hsn_sac set default '998552';

update public.invoice_items ii
   set hsn_sac = '998552'
  from public.invoices i
 where i.id = ii.invoice_id and i.status = 'draft' and ii.hsn_sac = '9985';

insert into public.tax_rules (rule_key, rate_percent, tcs_base, fy, notes) values
  ('gst_tour', 5, null, '26-27', 'CA confirmed 27 Oct 2026 · SAC 998552'),
  ('tcs_intl_package', 2, 'incl_gst', '26-27', 'CA confirmed 27 Oct 2026 · flat, international packages')
on conflict (rule_key, fy, coalesce(threshold_min, -1)) do nothing;
