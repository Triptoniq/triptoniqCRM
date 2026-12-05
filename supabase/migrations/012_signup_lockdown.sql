-- 012_signup_lockdown.sql — Travis CRM
-- Closes the open-signup hole: handle_new_user() (001) created an ACTIVE
-- 'sales' profile for every auth.users insert — before email confirmation —
-- so any public signup became staff and joined the enquiry round-robin.
--
-- Now every new profile starts INACTIVE. Inactive = locked out everywhere
-- already: middleware/login sign-out, RLS (app.is_active_staff / has_role),
-- and assign_enquiry_owner (joins p.active). Only an active super_admin/admin
-- can flip active (profiles_update policy), so a signup can't self-activate.
-- Invited staff are activated by an admin in Settings → Team.
--
-- Defence in depth: public signup should ALSO be disabled in the Supabase
-- dashboard (Auth → Sign In / Providers → "Allow new users to sign up" off).
-- Existing profiles are untouched. Idempotent.

alter table public.profiles alter column active set default false;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_profile_id uuid;
begin
  insert into public.profiles (id, role_key, name, email, active)
  values (
    new.id,
    'sales',
    coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''),
             split_part(new.email, '@', 1), 'Unnamed'),
    new.email,
    false
  )
  on conflict (id) do nothing
  returning id into v_profile_id;

  if v_profile_id is not null then
    insert into public.audit_log (actor_profile_id, action, entity_table, entity_id, detail)
    values (null, 'profile.created_inactive', 'profiles', v_profile_id,
            jsonb_build_object('email', new.email,
                               'invited', new.invited_at is not null));
  end if;
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
