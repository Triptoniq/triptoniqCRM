-- 052: Day 38 performance pass — indexes for queries the app actually runs.
-- Of the 33 unindexed foreign keys, the rest are "who did it" columns that
-- nothing filters or joins on, and profiles are never deleted.
--   * pre_trip_tasks.assignee_id — /tasks "Mine" (open tasks only)
--   * trip_travellers.booking_id — travellers by booking
--   * payment_reminders.milestone_id — on delete set null when a milestone goes
--   * audit_log.created_at desc — Settings → Compliance latest entries
-- Idempotent.

create index if not exists idx_pre_trip_tasks_assignee_open
  on public.pre_trip_tasks (assignee_id, due_date) where status = 'open';
create index if not exists idx_trip_travellers_booking on public.trip_travellers (booking_id);
create index if not exists idx_payment_reminders_milestone on public.payment_reminders (milestone_id);
create index if not exists idx_audit_log_created on public.audit_log (created_at desc);
