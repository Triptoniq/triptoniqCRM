-- 013_setup_gate.sql — Travis CRM
-- First-admin setup gate (PRD M1).
--   has_super_admin()        → boolean the app checks (login page + app layout)
--                              and fails closed on. Exposes one bit, nothing else.
--   bootstrap_super_admin(e) → promotes an existing auth user to active
--                              super_admin, ONLY while no active super_admin
--                              exists. Not callable via PostgREST — run it
--                              from the Supabase SQL editor (owner context).
-- Idempotent.

create or replace function public.has_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where role_key = 'super_admin' and active)
$$;

revoke all on function public.has_super_admin() from public;
grant execute on function public.has_super_admin() to anon, authenticated;

create or replace function public.bootstrap_super_admin(p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if exists (select 1 from profiles where role_key = 'super_admin' and active) then
    raise exception 'an active super_admin already exists — use Settings → Team instead';
  end if;

  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'no auth user with email % — create the user in Authentication → Users first', p_email;
  end if;

  -- handle_new_user() normally created the profile; cover the case it didn't.
  insert into profiles (id, role_key, name, email, active)
  select u.id, 'super_admin',
         coalesce(nullif(trim(u.raw_user_meta_data->>'name'), ''), split_part(u.email, '@', 1)),
         u.email, true
    from auth.users u where u.id = v_id
  on conflict (id) do update set role_key = 'super_admin', active = true;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (null, 'profile.bootstrap_super_admin', 'profiles', v_id,
          jsonb_build_object('email', p_email));
  return v_id;
end;
$$;

revoke all on function public.bootstrap_super_admin(text) from public, anon, authenticated;
