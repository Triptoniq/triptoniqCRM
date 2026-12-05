-- 018_flight_route.sql — From/To airports on flight bookings.
-- Founder decision 2026-09-28: flights pick From/To from an airport dropdown
-- (like a flight site) instead of typing the route.
--   * bookings.from_airport / to_airport: 3-letter IATA codes (DEL, BOM, DXB)
--     — flight bookings only; the airport list itself lives in the app
--   * direct flights REQUIRE both, and they must differ
--   * the flight description is built here: 'DEL → BOM', plus the optional
--     notes the form sends in p_description ('DEL → BOM · IndiGo 6E-203 · 2 pax')
--   * service bookings are unchanged (description required, no airports)
-- create_direct_booking() gains two params at the end, so the 017 signature
-- is dropped first (otherwise both overloads would exist). GST rules unchanged.
-- Idempotent.

alter table public.bookings add column if not exists from_airport text;
alter table public.bookings add column if not exists to_airport   text;

alter table public.bookings drop constraint if exists bookings_airports_format;
alter table public.bookings
  add constraint bookings_airports_format
  check ((from_airport is null or from_airport ~ '^[A-Z]{3}$')
     and (to_airport   is null or to_airport   ~ '^[A-Z]{3}$'));

alter table public.bookings drop constraint if exists bookings_airports_flight_only;
alter table public.bookings
  add constraint bookings_airports_flight_only
  check (type = 'flight' or (from_airport is null and to_airport is null));

create index if not exists idx_bookings_route
  on public.bookings (from_airport, to_airport) where from_airport is not null;

drop function if exists public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid);

create or replace function public.create_direct_booking(
  p_member_id     uuid,
  p_type          text,
  p_description   text,            -- service: required · flight: optional notes
  p_fare_amount   numeric default null,
  p_markup_amount numeric default null,
  p_service_fee   numeric default null,
  p_travel_start  date    default null,
  p_travel_end    date    default null,
  p_enquiry_id    uuid    default null,
  p_from_airport  text    default null,
  p_to_airport    text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor    uuid := app.current_profile_id();
  v_desc     text := nullif(btrim(coalesce(p_description, '')), '');
  v_from     text := upper(nullif(btrim(coalesce(p_from_airport, '')), ''));
  v_to       text := upper(nullif(btrim(coalesce(p_to_airport, '')), ''));
  v_subtotal numeric(12,2);
  v_gst_base numeric(12,2);
  v_rate     numeric(6,3);
  v_gst      numeric(12,2);
  v_total    numeric(12,2);
  v_booking  bookings;
begin
  if v_actor is null or not app.has_role(array['super_admin','admin','sales']) then
    raise exception 'not permitted to create bookings';
  end if;

  if p_type not in ('flight','service') then
    raise exception 'direct bookings must be flight or service (tours come from proposals)';
  end if;

  if p_type = 'flight' then
    if v_from is null or v_to is null then
      raise exception 'flight bookings need a from and to airport';
    end if;
    if v_from !~ '^[A-Z]{3}$' or v_to !~ '^[A-Z]{3}$' then
      raise exception 'airport codes must be 3 letters';
    end if;
    if v_from = v_to then
      raise exception 'from and to airports must be different';
    end if;
    v_desc := v_from || ' → ' || v_to || coalesce(' · ' || v_desc, '');
  else
    if v_from is not null or v_to is not null then
      raise exception 'service bookings have no airports';
    end if;
    if v_desc is null then
      raise exception 'description is required';
    end if;
  end if;
  if length(v_desc) > 500 then
    raise exception 'description is too long (max 500 characters)';
  end if;

  if p_fare_amount < 0 or p_markup_amount < 0 or p_service_fee < 0 then
    raise exception 'amounts cannot be negative';
  end if;

  if p_type = 'flight' then
    if p_fare_amount is null or p_fare_amount <= 0 then
      raise exception 'flight bookings need a fare greater than 0';
    end if;
    v_subtotal := p_fare_amount + coalesce(p_markup_amount, 0) + coalesce(p_service_fee, 0);
    v_gst_base := p_fare_amount;
  else
    if p_fare_amount is not null or p_markup_amount is not null then
      raise exception 'service bookings take a single amount (service fee) only';
    end if;
    if p_service_fee is null or p_service_fee <= 0 then
      raise exception 'service bookings need an amount greater than 0';
    end if;
    v_subtotal := p_service_fee;
    v_gst_base := null;   -- no GST on service bookings
  end if;

  if v_gst_base is not null then
    v_rate := public.current_booking_gst_rate();
    v_gst  := round(v_gst_base * v_rate / 100, 2);
  else
    v_rate := null;
    v_gst  := 0;
  end if;
  v_total := v_subtotal + v_gst;

  if p_travel_start is not null and p_travel_end is not null and p_travel_end < p_travel_start then
    raise exception 'travel end date is before the start date';
  end if;

  perform 1 from members where id = p_member_id and deleted_at is null;
  if not found then
    raise exception 'member not found';
  end if;

  if p_enquiry_id is not null then
    perform 1 from enquiries where id = p_enquiry_id and member_id = p_member_id;
    if not found then
      raise exception 'enquiry not found for this member';
    end if;
  end if;

  insert into bookings (member_id, enquiry_id, type, description, total_amount,
                        fare_amount, markup_amount, service_fee, gst_rate, gst_amount,
                        from_airport, to_airport,
                        travel_start, travel_end, owner_profile_id)
  values (p_member_id, p_enquiry_id, p_type, v_desc, v_total,
          case when p_type = 'flight' then p_fare_amount end,
          case when p_type = 'flight' then p_markup_amount end,
          p_service_fee, v_rate, v_gst,
          v_from, v_to,
          p_travel_start, p_travel_end, v_actor)
  returning * into v_booking;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (v_actor, 'booking.created', 'bookings', v_booking.id,
          jsonb_build_object('booking_no', v_booking.booking_no, 'type', p_type,
                             'route', case when v_from is not null then v_from || '-' || v_to end,
                             'subtotal', v_subtotal, 'gst_rate', v_rate, 'gst_amount', v_gst,
                             'total_amount', v_total, 'source', 'direct'));

  return jsonb_build_object('id', v_booking.id, 'booking_no', v_booking.booking_no,
                            'gst_rate', v_rate, 'total_amount', v_total);
end;
$$;
revoke all on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid, text, text) from public, anon;
grant execute on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid, text, text) to authenticated;
