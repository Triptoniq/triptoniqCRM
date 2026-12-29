-- 070: two-step login for admins.
-- An admin / super_admin session that has not passed the second factor
-- (JWT aal <> 'aal2') counts as no staff at all, so a password-only token used
-- directly against the REST API sees nothing. The rule lives in
-- app.current_profile_id(); is_active_staff() and has_role() derive from it.
-- The own profile row stays readable at aal1 so the app can read role_key and
-- route the user to /login/enroll or /login/verify.
-- Requires TOTP enabled under Authentication → Multi-Factor in the dashboard.

create or replace function app.current_profile_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from profiles
   where id = auth.uid() and active
     and (role_key not in ('super_admin', 'admin')
          or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2')
$$;

create or replace function app.is_active_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select app.current_profile_id() is not null
$$;

create or replace function app.has_role(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                  where id = app.current_profile_id() and role_key = any(p_roles))
$$;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select
  using (app.is_active_staff() or id = auth.uid());
