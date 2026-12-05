-- 021_doc_sequence_fy_rollover.sql — new FY numbering opens itself at 0.
--   * 020 blocked issuing whenever the FY had no doc_sequences row, so every
--     1 April invoicing stopped until a super admin seeded 0 by hand
--   * now: if an EARLIER FY of the same doc type exists, the missing FY row is
--     created at 0 on first issue (numbers restart each FY)
--   * the first FY (26-27, continuing the filed count) still must be seeded —
--     no earlier row exists, so the NOT SEEDED error stays for it
--   * insert … on conflict do nothing, then the same UPDATE … RETURNING row
--     lock, so concurrent first issues of a new FY still get 1, 2
-- Idempotent.

create or replace function public.next_doc_number(p_doc_type text, p_fy text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v int;
begin
  -- 'YY-YY' compares correctly as text until FY 99-00
  if exists (select 1 from doc_sequences where doc_type = p_doc_type and fy < p_fy) then
    insert into doc_sequences (doc_type, fy, last_value)
    values (p_doc_type, p_fy, 0)
    on conflict (doc_type, fy) do nothing;
  end if;

  update doc_sequences
     set last_value = last_value + 1
   where doc_type = p_doc_type and fy = p_fy
   returning last_value into v;
  if v is null then
    raise exception 'doc sequence %/% NOT SEEDED — the super admin must set the last filed number first',
      p_doc_type, p_fy;
  end if;
  return case p_doc_type
           when 'invoice'     then 'T/'    || p_fy || '/' || lpad(v::text, 4, '0')
           when 'credit_note' then 'T-CN/' || p_fy || '/' || lpad(v::text, 4, '0')
         end;
end;
$$;
revoke all on function public.next_doc_number(text, text) from public, anon, authenticated;
