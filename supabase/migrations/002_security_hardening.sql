-- 002_security_hardening.sql — Travis CRM security fixes
-- Fixes: bootstrap deadlock, lpad truncation, role-guard gaps (INSERT/PK/super_admin rows),
--        deactivated-staff id generation, audit actor spoofing, seed NULL handling.
-- Idempotent. Context rule: auth.uid() IS NULL = owner/service_role context → trusted.

-- ============================================================
-- 1+3. Role guard: allow NULL-uid (owner/service) context; extend to INSERT;
--      block PK reassignment and edits to super_admin rows by non-super_admins.
-- ============================================================
create or replace function public.guard_profile_role_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Owner / service_role / auth-hook context: no JWT, fully trusted.
  if auth.uid() is null then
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

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard
  before insert or update on public.profiles
  for each row execute function public.guard_profile_role_change();

-- ============================================================
-- 1+6. seed_id_sequence: allow NULL-uid context; reject NULL/negative seed.
-- ============================================================
create or replace function public.seed_id_sequence(p_kind text, p_current_max bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not app.has_role(array['super_admin']) then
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
-- 2+4. next_internal_id: block deactivated staff; fix lpad truncation.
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
  -- Real user contexts must be active staff; NULL-uid service context allowed.
  if auth.uid() is not null and not app.is_active_staff() then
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
-- 5. audit_log insert: actor must be the caller (no spoofing).
-- ============================================================
drop policy if exists audit_log_insert on public.audit_log;
create policy audit_log_insert on public.audit_log for insert
  with check (app.is_active_staff() and actor_profile_id = app.current_profile_id());
