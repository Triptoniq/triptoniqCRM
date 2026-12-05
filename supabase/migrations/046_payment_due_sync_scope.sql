-- 046: sync_payment_due_notifications() (045) narrowed before the window sum.
--   045 summed every payment_milestones row and every booking's payments on
--   each bell load. Now only bookings that can owe something soon are touched:
--   active, unpaid/partial, visible to the caller, with a milestone due by
--   today + 3 (IST). Same results as 045 — paid bookings never notified anyway.
-- Idempotent.

create index if not exists idx_payment_milestones_due on public.payment_milestones (due_date);

create or replace function public.sync_payment_due_notifications()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
begin
  if not app.is_active_staff() then
    raise exception 'not allowed';
  end if;
  for r in
    with b as (
      select bk.id, bk.booking_no, bk.owner_profile_id,
             coalesce((select sum(p.amount) from payments p where p.booking_id = bk.id), 0) as received
        from bookings bk
       where bk.status = 'active'
         and bk.payment_status in ('unpaid','partial')
         and (app.has_role(array['super_admin','admin','ops'])
              or bk.owner_profile_id = app.current_profile_id())
         and exists (select 1 from payment_milestones d
                      where d.booking_id = bk.id and d.due_date <= v_today + 3)
    ),
    m as (
      select pm.id, pm.label, pm.amount, pm.due_date, pm.booking_id,
             sum(pm.amount) over (partition by pm.booking_id
                                  order by pm.position, pm.created_at, pm.id) as cum
        from payment_milestones pm
       where pm.booking_id in (select id from b)
    )
    select m.id, m.label, m.due_date, b.id as booking_id, b.booking_no, b.owner_profile_id,
           greatest(0, least(m.amount, m.cum - b.received)) as outstanding
      from m join b on b.id = m.booking_id
     where m.due_date is not null and m.due_date <= v_today + 3
  loop
    continue when r.outstanding <= 0;
    perform app.notify(
      r.owner_profile_id,
      'payment_due',
      r.booking_no || ' ' || r.label || case when r.due_date < v_today then ' overdue' else ' due' end,
      '₹' || to_char(r.outstanding, 'FM99,99,99,990.00') || ' due ' || to_char(r.due_date, 'DD Mon YYYY'),
      '/bookings/' || r.booking_id,
      'milestone:' || r.id || ':' || r.due_date);
  end loop;
end;
$$;
revoke all on function public.sync_payment_due_notifications() from public, anon;
grant execute on function public.sync_payment_due_notifications() to authenticated;
