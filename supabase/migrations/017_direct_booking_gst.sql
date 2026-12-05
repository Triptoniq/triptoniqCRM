-- 017_direct_booking_gst.sql — GST on direct flight/service bookings.
-- Founder decision 2026-09-28: GST is 5% on the FLIGHT FARE only.
--   flight  : gst = round(fare × rate, 2)
--             total = fare + markup + service_fee + gst
--   service : no GST (gst_rate null, gst_amount 0); total = amount
-- total includes GST because payments are capped at it; otherwise the last
-- payment would be refused.
-- The rate is read from tax_rules (rule_key 'gst_tour', current Indian FY,
-- flat row) — same rule the calculator uses, so one row changes GST for all.
-- While no row is seeded (CA pending) it falls back to 5%, matching the app's
-- DEFAULT_TAX_RATES. The rate used is snapshotted on the booking.
-- Idempotent. Replaces create_direct_booking() from 016 (same signature).

alter table public.bookings add column if not exists gst_rate   numeric(6,3);
alter table public.bookings add column if not exists gst_amount numeric(12,2);

alter table public.bookings drop constraint if exists bookings_gst_nonneg;
alter table public.bookings
  add constraint bookings_gst_nonneg
  check ((gst_rate is null or gst_rate >= 0) and (gst_amount is null or gst_amount >= 0));

-- ------------------------------------------------------------
-- Current GST rate (percent) for bookings. Indian FY in IST, e.g. '26-27'.
-- Exactly one flat gst_tour row for the FY → that rate; otherwise 5.
-- ------------------------------------------------------------
create or replace function public.current_booking_gst_rate()
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start int  := case when extract(month from v_today) >= 4
                       then extract(year from v_today)::int
                       else extract(year from v_today)::int - 1 end;
  v_fy    text := lpad((v_start % 100)::text, 2, '0') || '-' ||
                  lpad(((v_start + 1) % 100)::text, 2, '0');
  v_rates numeric[];
begin
  select array_agg(rate_percent) into v_rates
    from tax_rules
   where rule_key = 'gst_tour' and fy = v_fy and threshold_min is null;
  if coalesce(array_length(v_rates, 1), 0) = 1 then
    return v_rates[1];
  end if;
  return 5;
end;
$$;
revoke all on function public.current_booking_gst_rate() from public, anon;
grant execute on function public.current_booking_gst_rate() to authenticated;

create or replace function public.create_direct_booking(
  p_member_id     uuid,
  p_type          text,
  p_description   text,
  p_fare_amount   numeric default null,
  p_markup_amount numeric default null,
  p_service_fee   numeric default null,
  p_travel_start  date    default null,
  p_travel_end    date    default null,
  p_enquiry_id    uuid    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor    uuid := app.current_profile_id();
  v_desc     text := nullif(btrim(coalesce(p_description, '')), '');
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
  if v_desc is null then
    raise exception 'description is required';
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
                        travel_start, travel_end, owner_profile_id)
  values (p_member_id, p_enquiry_id, p_type, v_desc, v_total,
          case when p_type = 'flight' then p_fare_amount end,
          case when p_type = 'flight' then p_markup_amount end,
          p_service_fee, v_rate, v_gst,
          p_travel_start, p_travel_end, v_actor)
  returning * into v_booking;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (v_actor, 'booking.created', 'bookings', v_booking.id,
          jsonb_build_object('booking_no', v_booking.booking_no, 'type', p_type,
                             'subtotal', v_subtotal, 'gst_rate', v_rate, 'gst_amount', v_gst,
                             'total_amount', v_total, 'source', 'direct'));

  return jsonb_build_object('id', v_booking.id, 'booking_no', v_booking.booking_no,
                            'gst_rate', v_rate, 'total_amount', v_total);
end;
$$;
revoke all on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid) from public, anon;
grant execute on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid) to authenticated;
