-- 014_rate_limits.sql — durable fixed-window rate limit for public endpoints
-- (Meta lead webhook, /p/proposal/* actions). Survives serverless cold starts
-- and multiple instances, unlike an in-memory counter.
--   * rate_limits: one row per (key, window). RLS on, no policies — only the
--     service role (route handlers / server actions via createAdminClient)
--     can touch it.
--   * hit_rate_limit(key, window_seconds, max): counts this hit atomically and
--     returns true while the caller is within the limit.
-- Idempotent.

create table if not exists public.rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0,
  primary key (key, window_start)
);

create index if not exists idx_rate_limits_window on public.rate_limits (window_start);

alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from public, anon, authenticated;

create or replace function public.hit_rate_limit(
  p_key            text,
  p_window_seconds integer,
  p_max            integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_hits   integer;
begin
  if p_key is null or btrim(p_key) = '' or p_window_seconds < 1 or p_max < 1 then
    raise exception 'invalid rate limit arguments';
  end if;

  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into rate_limits as rl (key, window_start, hits)
  values (left(p_key, 200), v_window, 1)
  on conflict (key, window_start) do update set hits = rl.hits + 1
  returning rl.hits into v_hits;

  -- opportunistic cleanup (~1% of calls) keeps the table small without cron
  if random() < 0.01 then
    delete from rate_limits where window_start < now() - interval '1 day';
  end if;

  return v_hits <= p_max;
end;
$$;

revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
