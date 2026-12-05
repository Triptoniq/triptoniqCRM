-- 016_direct_booking.sql — create flight/service bookings without a proposal
-- (PLAN Day 5, gap #5). Flight tickets are sold without a quote, so staff need
-- to record them directly. Tours still come only from proposal accept.
--
-- create_direct_booking() is the only write path the app uses:
--   * owner_profile_id is always the caller (no spoofing another owner)
--   * total_amount is computed here, never trusted from the client
--       flight  : fare + markup + service_fee  (fare required, > 0)
--       service : service_fee                  (> 0; fare/markup must be null)
--   * member must exist and not be soft-deleted
--   * optional enquiry must belong to the same member; its status is untouched
--   * writes a booking.created audit row (source = 'direct')
-- Also: tour (package) bookings can never carry a service fee — the fee is
-- charged only on flight-only / service sales.
-- Idempotent.
--
-- To remove the tour service-fee rule later (e.g. in a new migration):
--   alter table public.bookings drop constraint if exists bookings_service_fee_not_on_tour;

alter table public.bookings drop constraint if exists bookings_service_fee_not_on_tour;
alter table public.bookings
  add constraint bookings_service_fee_not_on_tour
  check (type <> 'tour' or service_fee is null);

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
  v_actor   uuid := app.current_profile_id();
  v_desc    text := nullif(btrim(coalesce(p_description, '')), '');
  v_total   numeric(12,2);
  v_booking bookings;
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
    v_total := p_fare_amount + coalesce(p_markup_amount, 0) + coalesce(p_service_fee, 0);
  else
    if p_fare_amount is not null or p_markup_amount is not null then
      raise exception 'service bookings take a single amount (service fee) only';
    end if;
    if p_service_fee is null or p_service_fee <= 0 then
      raise exception 'service bookings need an amount greater than 0';
    end if;
    v_total := p_service_fee;
  end if;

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
                        fare_amount, markup_amount, service_fee,
                        travel_start, travel_end, owner_profile_id)
  values (p_member_id, p_enquiry_id, p_type, v_desc, v_total,
          case when p_type = 'flight' then p_fare_amount end,
          case when p_type = 'flight' then p_markup_amount end,
          p_service_fee,
          p_travel_start, p_travel_end, v_actor)
  returning * into v_booking;

  insert into audit_log (actor_profile_id, action, entity_table, entity_id, detail)
  values (v_actor, 'booking.created', 'bookings', v_booking.id,
          jsonb_build_object('booking_no', v_booking.booking_no, 'type', p_type,
                             'total_amount', v_total, 'source', 'direct'));

  return jsonb_build_object('id', v_booking.id, 'booking_no', v_booking.booking_no);
end;
$$;
revoke all on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid) from public, anon;
grant execute on function public.create_direct_booking(uuid, text, text, numeric, numeric, numeric, date, date, uuid) to authenticated;
