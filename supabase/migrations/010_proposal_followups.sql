-- 010_proposal_followups.sql — Travis CRM: proposals follow-up fixes.
-- 1. public_get_proposal: link-preview bot tolerance (young tokens don't flip
--    sent→viewed or count a view).
-- 2. public_respond_proposal: explicit consent evidence params on accept;
--    decline note truncated server-side to 1000 chars.
-- 3. replace_proposal_items(): atomic draft item replace (closes the
--    delete-then-insert data-loss window in the app's saveDraft).
-- Rate limiting (correcting the stale 008 header note): the per-token hourly
-- window counter is the ONLY throttle. Invalid-token calls are unthrottled
-- anon DB work (one hash + one index miss each) — acceptable at current scale.
-- Conventions per 006/008: SECURITY DEFINER, set search_path, hardened
-- NULL-uid trust test, generic 'not found' errors, audit_log rows.
-- Idempotent. Postgres 17 / Supabase.

-- ============================================================
-- 1. public_get_proposal — young-token bot tolerance
-- ============================================================
create or replace function public.public_get_proposal(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t       proposal_tokens;
  prop    proposals;
  v_items jsonb;
  v_young boolean;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'not found';
  end if;

  select * into t
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and kind = 'view'
   for update;
  if not found
     or t.revoked_at is not null
     or t.expires_at < now() then
    raise exception 'not found';
  end if;

  -- ponytail: 5-minute token-age heuristic — WhatsApp/Telegram fetch the link
  -- for a preview at compose time, which used to flip sent→viewed instantly.
  -- Ceiling: a real human opening within 5 min of minting isn't counted or
  -- flipped either. Upgrade path: client-side JS beacon that confirms a real
  -- render, then flips via a dedicated RPC.
  v_young := t.created_at > now() - interval '5 minutes';

  -- per-token hourly rate limit; successful lookups bump the committed
  -- counter, over-limit calls raise (their own bump rolls back, the
  -- committed count keeps the gate shut until the window resets).
  -- Young (probably-bot) fetches still consume rate-limit budget but do
  -- not count as views.
  if t.window_started_at is null or t.window_started_at < now() - interval '1 hour' then
    update proposal_tokens
       set window_started_at = now(), window_count = 1,
           view_count = view_count + (case when v_young then 0 else 1 end)
     where id = t.id;
  elsif t.window_count >= 100 then
    raise exception 'not found';
  else
    update proposal_tokens
       set window_count = window_count + 1,
           view_count = view_count + (case when v_young then 0 else 1 end)
     where id = t.id;
  end if;

  select * into prop from proposals where id = t.proposal_id for update;
  if not found or prop.status = 'draft' then
    raise exception 'not found';
  end if;

  if prop.status = 'sent' and not v_young then
    update proposals set status = 'viewed' where id = prop.id
    returning * into prop;
  end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (null, 'proposal.public_view', 'proposals', prop.id,
          jsonb_build_object('token_id', t.id, 'young_token', v_young));

  select coalesce(jsonb_agg(jsonb_build_object(
           'position', pi.position,
           'description', pi.description,
           'quantity', pi.quantity,
           'unit_price', pi.unit_price,
           'amount', pi.amount) order by pi.position), '[]'::jsonb)
    into v_items
    from proposal_items pi
   where pi.proposal_id = prop.id;

  return jsonb_build_object(
    'proposal_no',      prop.proposal_no,
    'title',            prop.title,
    'destination',      prop.destination,
    'status',           prop.status,
    'pricing_snapshot', prop.pricing_snapshot,
    'per_pax_price',    prop.per_pax_price,
    'pax',              prop.pax,
    'total_price',      prop.total_price,
    'valid_until',      prop.valid_until,
    'items',            v_items
  );
end;
$$;
revoke all on function public.public_get_proposal(text) from public;
grant execute on function public.public_get_proposal(text) to anon, authenticated;

-- ============================================================
-- 2. public_respond_proposal — consent evidence + note truncation.
--    Signature changes (2 new defaulted params) so the old 4-arg overload
--    must be dropped to keep the RPC name unambiguous for PostgREST.
-- ============================================================
drop function if exists public.public_respond_proposal(text, text, text, text);

create or replace function public.public_respond_proposal(
  p_token           text,
  p_nonce           text,
  p_action          text,
  p_note            text default null,
  p_consent         boolean default false,
  p_consent_version text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nonce   proposal_tokens;
  v_view    proposal_tokens;
  prop      proposals;
  v_booking bookings;
  v_note    text;
begin
  if p_action not in ('accept','decline')
     or p_token is null or p_nonce is null
     or length(p_token) < 16 or length(p_nonce) < 16 then
    raise exception 'not found';
  end if;

  -- server-side truncation: decline_reason and audit detail never store
  -- more than 1000 chars regardless of what the client sends
  v_note := nullif(left(btrim(coalesce(p_note, '')), 1000), '');

  -- lock + validate the single-use nonce
  select * into v_nonce
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_nonce, 'sha256'), 'hex')
     and kind = p_action
     and single_use
   for update;
  if not found or v_nonce.revoked_at is not null then
    raise exception 'not found';
  end if;
  if v_nonce.used_at is not null then
    raise exception 'already responded';
  end if;
  if v_nonce.expires_at < now() then
    raise exception 'not found';
  end if;

  -- the accompanying view token must be live and belong to the SAME proposal
  select * into v_view
    from proposal_tokens
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and kind = 'view'
     and proposal_id = v_nonce.proposal_id;
  if not found or v_view.revoked_at is not null or v_view.expires_at < now() then
    raise exception 'not found';
  end if;

  -- row-lock the proposal: concurrent responders serialize here
  select * into prop from proposals where id = v_nonce.proposal_id for update;
  if not found then
    raise exception 'not found';
  end if;
  if prop.status in ('accepted','declined') then
    raise exception 'already responded';
  end if;
  if prop.status not in ('sent','viewed') then
    raise exception 'not found';
  end if;

  -- accept requires recorded consent BEFORE the nonce is consumed, so a
  -- consent-less attempt doesn't burn the single-use token
  if p_action = 'accept' and not coalesce(p_consent, false) then
    raise exception 'consent required to accept';
  end if;

  -- consume the nonce (guarded update = atomic single use)
  update proposal_tokens set used_at = now()
   where id = v_nonce.id and used_at is null;
  if not found then
    raise exception 'already responded';
  end if;

  if p_action = 'accept' then
    if prop.valid_until is not null and prop.valid_until < current_date then
      raise exception 'proposal has expired';
    end if;

    -- minimal booking, same transaction (founder decision)
    insert into bookings
      (booking_no, member_id, proposal_id, enquiry_id, type,
       description, total_amount, owner_profile_id)
    values
      (app.next_internal_id('booking'), prop.member_id, prop.id, prop.enquiry_id, 'tour',
       prop.title, prop.total_price, prop.created_by)
    returning * into v_booking;

    update proposals
       set status = 'accepted', decided_at = now(), booking_id = v_booking.id,
           accept_consent_at = now(), accept_consent_text_version = p_consent_version
     where id = prop.id;

    update enquiries set status = 'won'
     where id = prop.enquiry_id and status <> 'won';

    update proposal_tokens set revoked_at = now()
     where proposal_id = prop.id and single_use
       and used_at is null and revoked_at is null and id <> v_nonce.id;

    insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail) values
      (null, 'proposal.accepted', 'proposals', prop.id,
       jsonb_build_object('token_id', v_nonce.id, 'booking_id', v_booking.id, 'note', v_note,
                          'consent_version', p_consent_version)),
      (null, 'booking.created', 'bookings', v_booking.id,
       jsonb_build_object('booking_no', v_booking.booking_no, 'proposal_id', prop.id, 'source', 'proposal_accept'));

    return jsonb_build_object(
      'result', 'accepted',
      'proposal_no', prop.proposal_no,
      'booking_no', v_booking.booking_no);

  else
    update proposals
       set status = 'declined', decided_at = now(),
           decline_reason = v_note
     where id = prop.id;

    update proposal_tokens set revoked_at = now()
     where proposal_id = prop.id and single_use
       and used_at is null and revoked_at is null and id <> v_nonce.id;

    insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
    values (null, 'proposal.declined', 'proposals', prop.id,
            jsonb_build_object('token_id', v_nonce.id, 'reason', v_note));

    return jsonb_build_object(
      'result', 'declined',
      'proposal_no', prop.proposal_no);
  end if;
end;
$$;
revoke all on function public.public_respond_proposal(text, text, text, text, boolean, text) from public;
grant execute on function public.public_respond_proposal(text, text, text, text, boolean, text) to anon, authenticated;

-- ============================================================
-- 3. replace_proposal_items — atomic replace of a DRAFT's line items.
--    Closes the app's delete-then-insert window (a crash between the two
--    calls lost all items). Ownership + draft checks inside mirror the RLS
--    matrix; item bounds mirror the app's validation.
-- ============================================================
create or replace function public.replace_proposal_items(
  p_proposal_id uuid,
  p_items       jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trusted boolean;
  prop      proposals;
  it        jsonb;
  i         integer := 0;
  v_desc    text;
  v_qty     numeric;
  v_price   numeric;
begin
  v_trusted := auth.uid() is null
               and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated');

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'line items payload must be a JSON array';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'too many line items — the limit is 50';
  end if;

  select * into prop from proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'proposal not found';
  end if;
  if not v_trusted
     and not app.has_role(array['super_admin','admin'])
     and not (app.has_role(array['sales']) and prop.created_by = app.current_profile_id()) then
    raise exception 'not permitted to edit this proposal';
  end if;
  if prop.status <> 'draft' then
    raise exception 'proposal items are frozen once the proposal leaves draft';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    i := i + 1;
    v_desc := btrim(coalesce(it->>'description', ''));
    if v_desc = '' or length(v_desc) > 500 then
      raise exception 'line item %: description is required (max 500 characters)', i;
    end if;
    if jsonb_typeof(it->'quantity') <> 'number' then
      raise exception 'line item %: quantity must be between 1 and 9999', i;
    end if;
    v_qty := (it->>'quantity')::numeric;
    if v_qty < 1 or v_qty > 9999 then
      raise exception 'line item %: quantity must be between 1 and 9999', i;
    end if;
    if it->'unit_price' is not null and jsonb_typeof(it->'unit_price') <> 'null' then
      if jsonb_typeof(it->'unit_price') <> 'number' then
        raise exception 'line item %: unit price must be between 0 and 9999999999.99', i;
      end if;
      v_price := (it->>'unit_price')::numeric;
      if v_price < 0 or v_price > 9999999999.99 then
        raise exception 'line item %: unit price must be between 0 and 9999999999.99', i;
      end if;
    end if;
  end loop;

  -- atomic replace: both statements share this transaction, so a failure
  -- anywhere leaves the previous items untouched
  delete from proposal_items where proposal_id = p_proposal_id;

  insert into proposal_items (proposal_id, position, description, quantity, unit_price, amount)
  select p_proposal_id,
         t.ord,
         btrim(t.e->>'description'),
         (t.e->>'quantity')::numeric,
         (t.e->>'unit_price')::numeric,
         case when t.e->>'unit_price' is null then null
              else round((t.e->>'quantity')::numeric * (t.e->>'unit_price')::numeric, 2)
         end
    from jsonb_array_elements(p_items) with ordinality t(e, ord);
end;
$$;
revoke all on function public.replace_proposal_items(uuid, jsonb) from public, anon;
grant execute on function public.replace_proposal_items(uuid, jsonb) to authenticated;
