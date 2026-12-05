-- 023: private Storage bucket for issued-invoice PDFs.
-- No storage.objects policies on purpose: only the service role (the
-- /api/invoices/[id]/pdf route, after its role + RLS check) reads or writes,
-- and users download through short-lived signed URLs.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 5242880, array['application/pdf'])
on conflict (id) do nothing;

-- Supplier address printed on the PDF. 020 defaulted it to 'Delhi'; issued
-- invoices keep their snapshot (immutable), only new drafts get the full one.
alter table public.invoices
  alter column supplier_address
  set default '13/29 Block E, Innov8 Harsha Bhawan, Connaught Place, New Delhi 110001';
