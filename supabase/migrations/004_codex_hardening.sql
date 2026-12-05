-- 004_codex_hardening.sql — Travis CRM codex review fixes
-- 1. Explicit (belt-and-braces) EXECUTE revokes for anon/public on id functions.
-- 2. Tighten the trusted NULL-uid context test: a NULL auth.uid() is only
--    trusted when the current role is NOT a PostgREST user role
--    ('anon'/'authenticated'). Prevents a hypothetical anon/authenticated
--    call path with no JWT claims from being treated as owner/service context.
-- Idempotent.

-- ============================================================
-- guard_profile_role_change: NULL-uid trusted only outside PostgREST roles.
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
    if old.role_key = 'super_admin' then
      raise exception 'only super_admin may modify a super_admin profile';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_profile_role_change() from public, anon, authenticated;

-- ============================================================
-- seed_id_sequence: NULL-uid trusted only outside PostgREST roles.
-- ============================================================
create or replace function public.seed_id_sequence(p_kind text, p_current_max bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Trusted context = NULL uid AND not a PostgREST user role; everything
  -- else must be super_admin.
  if not (auth.uid() is null
          and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated'))
     and not app.has_role(array['super_admin']) then
    raise exception 'only super_admin may seed id sequences';
  end if;
  if p_current_max is null then
    raise exception 'seed value must not be NULL';
  end if;
  if p_current_max < 0 then
    raise exception 'seed value must be >= 0';
  end if;

  update id_sequences
     set current_value = p_current_max,
         seeded_at = now(),
         seeded_by = app.current_profile_id()
   where kind = p_kind
     and current_value is null;      -- refuse overwrite once live

  if not found then
    raise exception 'id sequence "%" unknown or already seeded', p_kind;
  end if;
end;
$$;

-- ============================================================
-- next_internal_id: NULL-uid trusted only outside PostgREST roles.
-- ============================================================
create or replace function public.next_internal_id(p_kind text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_next   bigint;
begin
  -- Trusted context = NULL uid AND not a PostgREST user role; everything
  -- else must be active staff.
  if not (auth.uid() is null
          and coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated'))
     and not app.is_active_staff() then
    raise exception 'only active staff may generate internal ids';
  end if;

  update id_sequences
     set current_value = current_value + 1,
         updated_at = now()
   where kind = p_kind
     and current_value is not null
   returning prefix, current_value
    into v_prefix, v_next;

  if v_next is null then
    if not exists (select 1 from id_sequences where kind = p_kind) then
      raise exception 'unknown internal id kind: %', p_kind;
    end if;
    raise exception 'id sequence "%" is NOT SEEDED — owner must call seed_id_sequence() with the current max before any % id can be generated', p_kind, p_kind;
  end if;

  -- pad to at least 6 digits, never truncate beyond 999999
  return v_prefix || '-25' || lpad(v_next::text, greatest(6, length(v_next::text)), '0');
end;
$$;

-- ============================================================
-- Explicit function-privilege lockdown (belt-and-braces; CREATE OR REPLACE
-- preserves existing ACLs, but make the intent explicit and future-proof).
-- ============================================================
revoke all on function public.next_internal_id(text) from public, anon;
grant execute on function public.next_internal_id(text) to authenticated;
revoke all on function public.seed_id_sequence(text, bigint) from public, anon;
grant execute on function public.seed_id_sequence(text, bigint) to authenticated; -- role check inside
