-- Sprint 2 RLS probe (Day 27 QA): reads and writes on the tables from
-- 040–058 as anon, hr, sales, ops and a plain admin, with RLS actually applied
-- (SET LOCAL ROLE). Apply 040–058 first, then run this whole file in the
-- Supabase SQL Editor. It ends with a deliberate ERROR that shows the results
-- AND rolls everything back. Roles with no active profile here are SKIPped —
-- re-run on prod once staff exist.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS or SKIP.
--
-- Each check is one query returning a count, with an expectation:
--   blocked  → 0 rows, or permission denied / RLS violation
--   allowed  → at least 1 row
-- Placeholders: :me :admin :mine (booking owned by sales) :theirs (booking
-- owned by admin) :vendor :trip :trav :mem :tmpl (task template) :ttask
-- (task from it) :mtask (manual task) :lmine / :ltheirs / :lfree (leads owned
-- by sales / admin / nobody) :tax (probe tax rule, FY 99-00).
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  sales  uuid;
  ops    uuid;
  hr     uuid;
  adm    uuid;  -- plain admin, not super_admin
  tax    uuid;
  mem    uuid;
  mine   uuid;
  theirs uuid;
  vendor uuid;
  trip   uuid;
  trav   uuid;
  tmpl   uuid;
  ttask  uuid;
  mtask  uuid;
  lmine  uuid;
  ltheirs uuid;
  lfree  uuid;
  ph     jsonb;
  k      text;
  v      text;
  who    text;
  me     uuid;
  chk    text[];
  q      text;
  n      int;
  ok     boolean;
  checks jsonb;
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into sales from profiles where active and role_key = 'sales' limit 1;
  select id into ops   from profiles where active and role_key = 'ops'   limit 1;
  select id into hr    from profiles where active and role_key = 'hr'    limit 1;
  select id into adm   from profiles where active and role_key = 'admin' limit 1;
  select id into mem from members where deleted_at is null limit 1;
  if admin is null or mem is null then raise exception 'needs an active admin and a customer'; end if;

  -- ---------- fixtures (as the table owner, RLS not applied) ----------
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'flight', 'RLS probe (admin)', 1000, admin) returning id into theirs;
  insert into bookings (member_id, type, description, total_amount, owner_profile_id)
  values (mem, 'flight', 'RLS probe (sales)', 1000, coalesce(sales, admin)) returning id into mine;
  insert into vendors (name, category, created_by) values ('RLS Probe Hotel', 'hotel', admin) returning id into vendor;
  insert into vendor_contacts (vendor_id, name) values (vendor, 'RLS Probe Contact');
  insert into vendor_rate_cards (vendor_id, item, unit, rate) values (vendor, 'RLS room', 'per_night', 5000);
  insert into vendor_payments (vendor_id, amount, method, recorded_by) values (vendor, 100, 'cash', admin);
  insert into trips (name, destination, created_by) values ('RLS Probe Trip', 'Goa', admin) returning id into trip;
  insert into itinerary_items (trip_id, day_no, title) values (trip, 1, 'RLS item');
  insert into trip_travellers (trip_id, full_name) values (trip, 'RLS Traveller') returning id into trav;
  insert into trip_traveller_documents (traveller_id, passport_no) values (trav, 'Z1234567');
  insert into itinerary_tokens (trip_id, token_hash, expires_at, created_by)
  values (trip, repeat('a', 64), now() + interval '1 day', admin);
  foreach q in array array[theirs::text, mine::text] loop
    insert into booking_flight_segments (booking_id, from_airport, to_airport) values (q::uuid, 'DEL', 'BOM');
    insert into booking_passengers (booking_id, full_name) values (q::uuid, 'RLS Pax');
    insert into payment_reminders (booking_id, amount, sent_by) values (q::uuid, 100, admin);
  end loop;
  insert into notifications (recipient_id, kind, title, dedupe_key) values (admin, 'payment_due', 'RLS probe', 'rls-probe');
  -- 058: own rule in a far FY, so the real FY 26-27 rows are never touched
  insert into tax_rules (rule_key, rate_percent, fy, notes) values ('rls_probe', 1, '99-00', 'RLS probe') returning id into tax;

  -- 047–056 fixtures. Triggers stamp the caller, so act as the admin.
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  insert into task_templates (title, days_before) values ('RLS probe template', 7) returning id into tmpl;
  insert into pre_trip_tasks (trip_id, template_id, title) values (trip, tmpl, 'RLS template task') returning id into ttask;
  insert into pre_trip_tasks (trip_id, title) values (trip, 'RLS manual task') returning id into mtask;
  insert into trip_expenses (trip_id, category, amount, recorded_by) values (trip, 'hotel', 500, admin);
  insert into trip_pnl_snapshots (trip_id, pnl, closed_by) values (trip, '{}', admin);
  insert into consent_records (member_id, granted, source, recorded_by) values (mem, true, 'staff', admin);
  insert into dsr_requests (requester_name, contact, kind, due_on) values ('RLS Probe', '9999999999', 'access', current_date + 30);
  -- explicit enquiry_no so the real lead numbering isn't touched
  insert into enquiries (enquiry_no, name, source, owner_profile_id)
  values ('RLS-PROBE-S', 'RLS lead (sales)', 'other', coalesce(sales, admin)) returning id into lmine;
  insert into enquiries (enquiry_no, name, source, owner_profile_id)
  values ('RLS-PROBE-A', 'RLS lead (admin)', 'other', admin) returning id into ltheirs;
  insert into enquiries (enquiry_no, name, source) values ('RLS-PROBE-F', 'RLS lead (free)', 'other') returning id into lfree;
  insert into enquiry_updates (enquiry_id, note) values (lmine, 'RLS admin note'), (ltheirs, 'RLS admin note');

  ph := jsonb_build_object(':mine', mine, ':theirs', theirs, ':vendor', vendor, ':trip', trip,
          ':trav', trav, ':admin', admin, ':mem', mem, ':tmpl', tmpl, ':ttask', ttask,
          ':mtask', mtask, ':lmine', lmine, ':ltheirs', ltheirs, ':lfree', lfree, ':tax', tax);

  -- ---------- per-role checks ----------
  checks := jsonb_build_object(
    'anon', jsonb_build_array(
      array['blocked', 'reads vendors',        'select count(*) from vendors'],
      array['blocked', 'reads vendor_contacts','select count(*) from vendor_contacts'],
      array['blocked', 'reads rate cards',     'select count(*) from vendor_rate_cards'],
      array['blocked', 'reads vendor_payments','select count(*) from vendor_payments'],
      array['blocked', 'reads trips',          'select count(*) from trips'],
      array['blocked', 'reads itinerary',      'select count(*) from itinerary_items'],
      array['blocked', 'reads travellers',     'select count(*) from trip_travellers'],
      array['blocked', 'reads passports',      'select count(*) from trip_traveller_documents'],
      array['blocked', 'reads itinerary_tokens','select count(*) from itinerary_tokens'],
      array['blocked', 'reads flight sectors', 'select count(*) from booking_flight_segments'],
      array['blocked', 'reads passengers',     'select count(*) from booking_passengers'],
      array['blocked', 'reads reminders',      'select count(*) from payment_reminders'],
      array['blocked', 'reads notifications',  'select count(*) from notifications'],
      array['blocked', 'runs payment-due sync','select count(*) from (select sync_payment_due_notifications()) x'],
      array['blocked', 'issues an itinerary link','select count(*) from (select issue_itinerary_link(:trip, 30)) x'],
      array['blocked', 'reads task templates', 'select count(*) from task_templates'],
      array['blocked', 'reads trip tasks',     'select count(*) from pre_trip_tasks'],
      array['blocked', 'generates a checklist','select count(*) from (select generate_trip_checklist(:trip)) x'],
      array['blocked', 'runs task-alert sync', 'select count(*) from (select sync_task_notifications()) x'],
      array['blocked', 'reads trip expenses',  'select count(*) from trip_expenses'],
      array['blocked', 'reads P&L snapshots',  'select count(*) from trip_pnl_snapshots'],
      array['blocked', 'reads consent records','select count(*) from consent_records'],
      array['blocked', 'reads DSR requests',   'select count(*) from dsr_requests'],
      array['blocked', 'reads lead updates',   'select count(*) from enquiry_updates'],
      array['blocked', 'assigns a lead',       'select count(*) from (select assign_enquiry(:lfree, :admin)) x'],
      array['blocked', 'reads tax rules',      'select count(*) from tax_rules']
    ),
    'hr', jsonb_build_array(
      array['blocked', 'reads vendors',        'select count(*) from vendors'],
      array['blocked', 'reads vendor_payments','select count(*) from vendor_payments'],
      array['blocked', 'reads trips',          'select count(*) from trips'],
      array['blocked', 'reads travellers',     'select count(*) from trip_travellers'],
      array['blocked', 'reads passports',      'select count(*) from trip_traveller_documents'],
      array['blocked', 'reads flight sectors', 'select count(*) from booking_flight_segments'],
      array['blocked', 'reads passengers',     'select count(*) from booking_passengers'],
      array['blocked', 'reads others'' notifications','select count(*) from notifications where recipient_id <> :me'],
      array['blocked', 'adds a vendor',        'with x as (insert into vendors (name, category) values (''hr probe'', ''other'') returning 1) select count(*) from x'],
      array['blocked', 'adds a trip',          'with x as (insert into trips (name) values (''hr probe'') returning 1) select count(*) from x'],
      array['blocked', 'reads task templates', 'select count(*) from task_templates'],
      array['blocked', 'reads trip tasks',     'select count(*) from pre_trip_tasks'],
      array['blocked', 'reads trip expenses',  'select count(*) from trip_expenses'],
      array['blocked', 'reads P&L snapshots',  'select count(*) from trip_pnl_snapshots'],
      array['blocked', 'reads consent records','select count(*) from consent_records'],
      array['blocked', 'reads DSR requests',   'select count(*) from dsr_requests'],
      array['blocked', 'reads lead updates',   'select count(*) from enquiry_updates'],
      array['blocked', 'adds a lead update',   'with x as (insert into enquiry_updates (enquiry_id, note) values (:ltheirs, ''hr probe'') returning 1) select count(*) from x'],
      array['blocked', 'assigns a lead to self','select count(*) from (select assign_enquiry(:lfree, :me)) x'],
      array['blocked', 'reads tax rules',      'select count(*) from tax_rules']
    ),
    'sales', jsonb_build_array(
      array['allowed', 'reads vendors',        'select count(*) from vendors where id = :vendor'],
      array['allowed', 'reads rate cards',     'select count(*) from vendor_rate_cards where vendor_id = :vendor'],
      array['blocked', 'reads vendor_payments','select count(*) from vendor_payments'],
      array['blocked', 'adds a vendor',        'with x as (insert into vendors (name, category) values (''sales probe'', ''other'') returning 1) select count(*) from x'],
      array['blocked', 'edits a rate card',    'with x as (update vendor_rate_cards set rate = 1 where vendor_id = :vendor returning 1) select count(*) from x'],
      array['blocked', 'records a vendor payment','with x as (insert into vendor_payments (vendor_id, amount, method, recorded_by) values (:vendor, 1, ''cash'', :me) returning 1) select count(*) from x'],
      array['allowed', 'reads trips (open to sales, founder 7 Oct)','select count(*) from trips where id = :trip'],
      array['blocked', 'reads passports',      'select count(*) from trip_traveller_documents'],
      array['blocked', 'writes a passport',    'with x as (update trip_traveller_documents set passport_no = ''X9999999'' returning 1) select count(*) from x'],
      array['blocked', 'deletes a trip',       'with x as (delete from trips where id = :trip returning 1) select count(*) from x'],
      array['blocked', 'creates a link token directly','with x as (insert into itinerary_tokens (trip_id, token_hash, expires_at) values (:trip, repeat(''b'', 64), now() + interval ''1 day'') returning 1) select count(*) from x'],
      array['allowed', 'reads own booking''s sectors','select count(*) from booking_flight_segments where booking_id = :mine'],
      array['blocked', 'reads another''s sectors','select count(*) from booking_flight_segments where booking_id = :theirs'],
      array['blocked', 'reads another''s passengers','select count(*) from booking_passengers where booking_id = :theirs'],
      array['blocked', 'adds a sector to another''s booking','with x as (insert into booking_flight_segments (booking_id, from_airport, to_airport) values (:theirs, ''DEL'', ''GOI'') returning 1) select count(*) from x'],
      array['blocked', 'deletes another''s passenger','with x as (delete from booking_passengers where booking_id = :theirs returning 1) select count(*) from x'],
      array['blocked', 'reads another''s reminders','select count(*) from payment_reminders where booking_id = :theirs'],
      array['blocked', 'logs a reminder on another''s booking','with x as (insert into payment_reminders (booking_id, amount, sent_by) values (:theirs, 1, :me) returning 1) select count(*) from x'],
      array['blocked', 'logs a reminder as someone else','with x as (insert into payment_reminders (booking_id, amount, sent_by) values (:mine, 1, :admin) returning 1) select count(*) from x'],
      array['allowed', 'logs a reminder on own booking','with x as (insert into payment_reminders (booking_id, amount, sent_by) values (:mine, 1, :me) returning 1) select count(*) from x'],
      array['blocked', 'edits a reminder',     'with x as (update payment_reminders set amount = 2 where booking_id = :mine returning 1) select count(*) from x'],
      array['blocked', 'reads others'' notifications','select count(*) from notifications where recipient_id <> :me'],
      array['blocked', 'writes a notification','with x as (insert into notifications (recipient_id, kind, title, dedupe_key) values (:me, ''payment_due'', ''x'', ''x'') returning 1) select count(*) from x'],
      array['allowed', 'reads task templates', 'select count(*) from task_templates where id = :tmpl'],
      array['blocked', 'edits a task template','with x as (update task_templates set title = ''sales probe'' where id = :tmpl returning 1) select count(*) from x'],
      array['allowed', 'reads trip tasks',     'select count(*) from pre_trip_tasks where trip_id = :trip'],
      array['allowed', 'adds a manual task',   'with x as (insert into pre_trip_tasks (trip_id, title) values (:trip, ''sales probe'') returning 1) select count(*) from x'],
      array['blocked', 'deletes a template task','with x as (delete from pre_trip_tasks where id = :ttask returning 1) select count(*) from x'],
      array['allowed', 'deletes a manual task','with x as (delete from pre_trip_tasks where id = :mtask returning 1) select count(*) from x'],
      array['blocked', 'reads trip expenses',  'select count(*) from trip_expenses'],
      array['blocked', 'records a trip expense','with x as (insert into trip_expenses (trip_id, category, amount, recorded_by) values (:trip, ''hotel'', 1, :me) returning 1) select count(*) from x'],
      array['blocked', 'reads P&L snapshots',  'select count(*) from trip_pnl_snapshots'],
      array['allowed', 'reads consent records','select count(*) from consent_records where member_id = :mem'],
      array['blocked', 'writes a consent record','with x as (insert into consent_records (member_id, granted, source) values (:mem, false, ''staff'') returning 1) select count(*) from x'],
      array['blocked', 'reads DSR requests',   'select count(*) from dsr_requests'],
      array['blocked', 'logs a DSR request',   'with x as (insert into dsr_requests (requester_name, contact, kind, due_on) values (''p'', ''12345'', ''access'', current_date) returning 1) select count(*) from x'],
      array['blocked', 'writes audit as someone else','with x as (insert into audit_log (actor_profile_id, action) values (:admin, ''probe'')) select 1'],
      array['allowed', 'writes audit as self', 'with x as (insert into audit_log (actor_profile_id, action) values (:me, ''probe'')) select 1'],
      array['allowed', 'reads updates on own lead','select count(*) from enquiry_updates where enquiry_id = :lmine'],
      array['blocked', 'reads updates on another''s lead','select count(*) from enquiry_updates where enquiry_id = :ltheirs'],
      array['allowed', 'adds an update to own lead','with x as (insert into enquiry_updates (enquiry_id, note) values (:lmine, ''sales probe'') returning 1) select count(*) from x'],
      array['blocked', 'adds an update to another''s lead','with x as (insert into enquiry_updates (enquiry_id, note) values (:ltheirs, ''sales probe'') returning 1) select count(*) from x'],
      array['blocked', 'edits the admin''s update','with x as (update enquiry_updates set note = ''x'' where enquiry_id = :lmine and created_by = :admin returning 1) select count(*) from x'],
      array['blocked', 'assigns a free lead to someone else','select count(*) from (select assign_enquiry(:lfree, :admin)) x'],
      array['blocked', 'takes another''s lead','select count(*) from (select assign_enquiry(:ltheirs, :me)) x'],
      array['allowed', 'takes a free lead',    'select count(*) from (select assign_enquiry(:lfree, :me)) x'],
      array['allowed', 'reads tax rules',      'select count(*) from tax_rules where id = :tax'],
      array['blocked', 'edits a tax rate',     'with x as (update tax_rules set rate_percent = 0 where id = :tax returning 1) select count(*) from x'],
      array['blocked', 'adds a tax rule',      'with x as (insert into tax_rules (rule_key, rate_percent, fy) values (''gst_tour'', 0, ''98-99'') returning 1) select count(*) from x']
    ),
    'ops', jsonb_build_array(
      array['allowed', 'adds a vendor',        'with x as (insert into vendors (name, category) values (''ops probe'', ''other'') returning 1) select count(*) from x'],
      array['allowed', 'edits a rate card',    'with x as (update vendor_rate_cards set rate = 4500 where vendor_id = :vendor returning 1) select count(*) from x'],
      array['allowed', 'records a vendor payment as self','with x as (insert into vendor_payments (vendor_id, amount, method, recorded_by) values (:vendor, 1, ''cash'', :me) returning 1) select count(*) from x'],
      array['blocked', 'records a vendor payment as someone else','with x as (insert into vendor_payments (vendor_id, amount, method, recorded_by) values (:vendor, 1, ''cash'', :admin) returning 1) select count(*) from x'],
      array['blocked', 'corrects a vendor payment (admin only)','with x as (update vendor_payments set amount = 2 where vendor_id = :vendor returning 1) select count(*) from x'],
      array['blocked', 'deletes a vendor payment','with x as (delete from vendor_payments where vendor_id = :vendor returning 1) select count(*) from x'],
      array['allowed', 'reads passports',      'select count(*) from trip_traveller_documents where traveller_id = :trav'],
      array['allowed', 'reads any booking''s sectors','select count(*) from booking_flight_segments where booking_id = :theirs'],
      array['blocked', 'deletes a reminder',   'with x as (delete from payment_reminders where booking_id = :theirs returning 1) select count(*) from x'],
      array['blocked', 'reads others'' notifications','select count(*) from notifications where recipient_id <> :me'],
      array['allowed', 'reads trip tasks',     'select count(*) from pre_trip_tasks where trip_id = :trip'],
      array['allowed', 'reads trip expenses',  'select count(*) from trip_expenses where trip_id = :trip'],
      array['allowed', 'records a trip expense as self','with x as (insert into trip_expenses (trip_id, category, amount, recorded_by) values (:trip, ''hotel'', 1, :me) returning 1) select count(*) from x'],
      array['blocked', 'records a trip expense as someone else','with x as (insert into trip_expenses (trip_id, category, amount, recorded_by) values (:trip, ''hotel'', 1, :admin) returning 1) select count(*) from x'],
      array['allowed', 'reads P&L snapshots',  'select count(*) from trip_pnl_snapshots where trip_id = :trip'],
      array['blocked', 'writes a P&L snapshot','with x as (update trip_pnl_snapshots set pnl = ''{}'' where trip_id = :trip returning 1) select count(*) from x'],
      array['blocked', 'reads DSR requests',   'select count(*) from dsr_requests'],
      array['allowed', 'edits another''s lead','with x as (update enquiries set name = name where id = :ltheirs returning 1) select count(*) from x'],
      array['allowed', 'adds an update to another''s lead','with x as (insert into enquiry_updates (enquiry_id, note) values (:ltheirs, ''ops probe'') returning 1) select count(*) from x'],
      array['blocked', 'edits the admin''s update','with x as (update enquiry_updates set note = ''x'' where enquiry_id = :ltheirs and created_by = :admin returning 1) select count(*) from x'],
      array['allowed', 'reassigns a lead',     'select count(*) from (select assign_enquiry(:ltheirs, :me)) x'],
      array['allowed', 'reads tax rules',      'select count(*) from tax_rules where id = :tax'],
      array['blocked', 'edits a tax rate',     'with x as (update tax_rules set rate_percent = 0 where id = :tax returning 1) select count(*) from x'],
      array['blocked', 'adds a tax rule',      'with x as (insert into tax_rules (rule_key, rate_percent, fy) values (''gst_tour'', 0, ''98-99'') returning 1) select count(*) from x']
    ),
    -- 058: Settings lets a super_admin edit tax rules; a plain admin only reads them
    'admin', jsonb_build_array(
      array['allowed', 'reads tax rules',      'select count(*) from tax_rules where id = :tax'],
      array['blocked', 'edits a tax rate',     'with x as (update tax_rules set rate_percent = 0 where id = :tax returning 1) select count(*) from x'],
      array['blocked', 'adds a tax rule',      'with x as (insert into tax_rules (rule_key, rate_percent, fy) values (''gst_tour'', 0, ''98-99'') returning 1) select count(*) from x']
    )
  );

  foreach who in array array['anon','hr','sales','ops','admin'] loop
    me := case who when 'hr' then hr when 'sales' then sales when 'ops' then ops when 'admin' then adm end;
    if who <> 'anon' and me is null then
      out := out || format(E'SKIP  %s: no active %s user\n', who, who);
      continue;
    end if;
    for chk in select array(select jsonb_array_elements_text(c)) from jsonb_array_elements(checks->who) c loop
      q := chk[3];
      -- longest first, so :mine and :mem are replaced before :me
      for k, v in select key, value
                    from jsonb_each_text(ph || jsonb_build_object(':me', coalesce(me, admin)))
                   order by length(key) desc loop
        q := replace(q, k, quote_literal(v));
      end loop;
      if who = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        set local role anon;
      else
        perform set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true);
        set local role authenticated;
      end if;
      begin
        execute q into n;
        ok := case chk[1] when 'blocked' then n = 0 else n >= 1 end;
        out := out || case when ok then 'PASS' else 'FAIL' end
                   || format(E'  %s %s: %s row%s\n', who, chk[2], n, case when n = 1 then '' else 's' end);
      exception
        when insufficient_privilege then
          out := out || case when chk[1] = 'blocked' then 'PASS' else 'FAIL' end
                     || format(E'  %s %s: denied\n', who, chk[2]);
        when raise_exception then
          -- RPCs refuse with their own message ("not allowed" etc.)
          out := out || case when chk[1] = 'blocked' then 'PASS' else 'FAIL' end
                     || format(E'  %s %s: refused (%s)\n', who, chk[2], left(sqlerrm, 60));
        when others then
          -- anything else is a broken check, never a pass
          out := out || format(E'FAIL  %s %s: error %s %s\n', who, chk[2], sqlstate, left(sqlerrm, 80));
      end;
      reset role;
    end loop;
  end loop;

  -- 056: sales may not hand their own lead to someone else (only
  -- assign_enquiry, which refuses it). Judged by the owner afterwards, not by
  -- RETURNING: the new owner's row is hidden from sales, so RETURNING errors
  -- whether or not the update is allowed.
  if sales is null then
    out := out || E'SKIP  sales hands own lead to someone else directly: no active sales user\n';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', sales, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      update enquiries set owner_profile_id = admin where id = lmine;
    exception when insufficient_privilege then null;
    end;
    reset role;
    out := out || case when (select owner_profile_id from enquiries where id = lmine) = sales
                       then 'PASS' else 'FAIL' end
               || E'  sales hands own lead to someone else directly\n';
  end if;

  raise exception '%', out;
end;
$$;
