-- 069: security review follow-ups (code review of 28 Dec 2026)
--  1. profiles.email is frozen for everyone but the super admin, like
--     role_key: the access-link flow now reads the login email from
--     auth.users, and nobody below super_admin should be able to point a
--     profile at another address.
--  2. public_get_proposal no longer returns internal pricing: the customer
--     page shows the package price only, so pricing_snapshot and the per-item
--     unit_price / amount (cost side, before margin) leave the payload.

-- ============================================================
-- 1. guard_profile_role_change — also guard email (same body as 004 + 1 check)
-- ============================================================
create or replace function public.guard_profile_role_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Owner / service_role / auth-hook context: no JWT AND not running as a
  -- PostgREST user role → fully trusted.
  if auth.uid() is null
     and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Non-super_admin user contexts may only create 'sales' profiles.
    if new.role_key <> 'sales' and not app.has_role(array['super_admin']) then
      raise exception 'only super_admin may insert profiles with role_key %', new.role_key;
    end if;
    return new;
  end if;

  -- UPDATE, real user context
  if not app.has_role(array['super_admin']) then
    if new.role_key is distinct from old.role_key then
      raise exception 'only super_admin may change role_key';
    end if;
    if new.id is distinct from old.id then
      raise exception 'only super_admin may change a profile id';
    end if;
    if new.email is distinct from old.email then
      raise exception 'only super_admin may change a profile email';
    end if;
    if old.role_key = 'super_admin' then
      raise exception 'only super_admin may modify a super_admin profile';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_role_change() from public, anon, authenticated;

-- ============================================================
-- 2. public_get_proposal — same body as 010 minus internal pricing fields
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
  v_young := t.created_at > now() - interval '5 minutes';

  -- per-token hourly rate limit; young (probably-bot) fetches still consume
  -- budget but do not count as views.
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

  -- inclusions only: no unit_price / amount (cost side, before margin)
  select coalesce(jsonb_agg(jsonb_build_object(
           'position', pi.position,
           'description', pi.description,
           'quantity', pi.quantity) order by pi.position), '[]'::jsonb)
    into v_items
    from proposal_items pi
   where pi.proposal_id = prop.id;

  return jsonb_build_object(
    'proposal_no',   prop.proposal_no,
    'title',         prop.title,
    'destination',   prop.destination,
    'status',        prop.status,
    'per_pax_price', prop.per_pax_price,
    'pax',           prop.pax,
    'total_price',   prop.total_price,
    'valid_until',   prop.valid_until,
    'items',         v_items
  );
end;
$$;
revoke all on function public.public_get_proposal(text) from public;
grant execute on function public.public_get_proposal(text) to anon, authenticated;
