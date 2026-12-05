-- 043: public itinerary link (M3, Sprint 2 Day 21). Same rules as proposal
-- links (008): only the SHA-256 of the token is stored, expiry, per-token
-- hourly rate limit (100/h), view count, audit row, every failure = 'not found'.
--   * issue_itinerary_link(trip, days): sales/ops/admin. One live link per
--     trip — issuing a new one revokes the old, so a forwarded link can be
--     killed. Returns the raw token once.
--   * revoke_itinerary_links(trip): turn sharing off.
--   * public_get_itinerary(token): anon. Trip name, destination, dates and the
--     day-by-day plan incl. vendor (hotel) names. Never travellers, passports,
--     prices or internal notes. Cancelled trips are not shown.
-- Idempotent.

create table if not exists public.itinerary_tokens (
  id                uuid primary key default gen_random_uuid(),
  trip_id           uuid not null references public.trips(id),
  token_hash        text not null unique,
  view_count        integer not null default 0,
  window_started_at timestamptz,
  window_count      integer not null default 0,
  expires_at        timestamptz not null,
  revoked_at        timestamptz,
  created_by        uuid references public.profiles(id) default app.current_profile_id(),
  created_at        timestamptz not null default now()
);

create index if not exists idx_itinerary_tokens_trip on public.itinerary_tokens (trip_id);

-- staff see link status (views, expiry) through RLS; all writes go through the functions
alter table public.itinerary_tokens enable row level security;
drop policy if exists itinerary_tokens_select on public.itinerary_tokens;
create policy itinerary_tokens_select on public.itinerary_tokens for select
  using (app.has_role(array['super_admin','admin','ops','sales']));
revoke all on public.itinerary_tokens from anon, public;
revoke insert, update, delete on public.itinerary_tokens from authenticated;

create or replace function public.issue_itinerary_link(p_trip_id uuid, p_days integer default 30)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_raw text;
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    raise exception 'not permitted';
  end if;
  if p_days is null or p_days < 1 or p_days > 180 then
    raise exception 'link must last 1 to 180 days';
  end if;
  if not exists (select 1 from trips where id = p_trip_id and status <> 'cancelled') then
    raise exception 'trip not found or cancelled';
  end if;

  update itinerary_tokens set revoked_at = now()
   where trip_id = p_trip_id and revoked_at is null;

  v_raw := encode(extensions.gen_random_bytes(32), 'hex');
  insert into itinerary_tokens (trip_id, token_hash, expires_at)
  values (p_trip_id, encode(extensions.digest(v_raw, 'sha256'), 'hex'),
          now() + make_interval(days => p_days));

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'itinerary_link.issued', 'trips', p_trip_id,
          jsonb_build_object('days', p_days));
  return v_raw;
end;
$$;
revoke all on function public.issue_itinerary_link(uuid, integer) from public, anon;
grant execute on function public.issue_itinerary_link(uuid, integer) to authenticated;

create or replace function public.revoke_itinerary_links(p_trip_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not app.has_role(array['super_admin','admin','ops','sales']) then
    raise exception 'not permitted';
  end if;
  update itinerary_tokens set revoked_at = now()
   where trip_id = p_trip_id and revoked_at is null;
  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (app.current_profile_id(), 'itinerary_link.revoked', 'trips', p_trip_id, '{}'::jsonb);
end;
$$;
revoke all on function public.revoke_itinerary_links(uuid) from public, anon;
grant execute on function public.revoke_itinerary_links(uuid) to authenticated;

create or replace function public.public_get_itinerary(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t      itinerary_tokens;
  tr     trips;
  v_days jsonb;
begin
  if p_token is null or length(p_token) < 16 then raise exception 'not found'; end if;

  select * into t from itinerary_tokens
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
   for update;
  if not found or t.revoked_at is not null or t.expires_at < now() then
    raise exception 'not found';
  end if;

  -- per-token hourly rate limit (same mechanism as public_get_proposal)
  if t.window_started_at is null or t.window_started_at < now() - interval '1 hour' then
    update itinerary_tokens
       set window_started_at = now(), window_count = 1, view_count = view_count + 1
     where id = t.id;
  elsif t.window_count >= 100 then
    raise exception 'not found';
  else
    update itinerary_tokens
       set window_count = window_count + 1, view_count = view_count + 1
     where id = t.id;
  end if;

  select * into tr from trips where id = t.trip_id;
  if not found or tr.status = 'cancelled' then raise exception 'not found'; end if;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (null, 'itinerary.public_view', 'trips', tr.id, jsonb_build_object('token_id', t.id));

  select coalesce(jsonb_agg(jsonb_build_object(
           'day_no', i.day_no,
           'kind', i.kind,
           'time_text', i.time_text,
           'title', i.title,
           'details', i.details,
           'vendor_name', v.name) order by i.day_no, i.position), '[]'::jsonb)
    into v_days
    from itinerary_items i
    left join vendors v on v.id = i.vendor_id
   where i.trip_id = tr.id;

  return jsonb_build_object(
    'name',        tr.name,
    'destination', tr.destination,
    'start_date',  tr.start_date,
    'end_date',    tr.end_date,
    'items',       v_days
  );
end;
$$;
revoke all on function public.public_get_itinerary(text) from public;
grant execute on function public.public_get_itinerary(text) to anon, authenticated;
