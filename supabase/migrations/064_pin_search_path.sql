-- 064: pin search_path on the last four functions without one (Supabase
-- security advisor "function_search_path_mutable"). None is SECURITY DEFINER,
-- so this is hardening, not a hole: guard_invoice / guard_credit_note protect
-- issued documents and should resolve tables the same way for every caller.
-- No behaviour change. Idempotent.

alter function public.fy_of(date)         set search_path = public;
alter function public.today_ist()         set search_path = public;
alter function public.guard_invoice()     set search_path = public;
alter function public.guard_credit_note() set search_path = public;
