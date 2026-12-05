-- Test for 055 lead updates + follow-ups. Apply 055 first, then run this whole
-- file in the Supabase SQL Editor. It ends with a deliberate ERROR that shows
-- the results AND rolls everything back.
-- Expect: ERROR: P0001: TEST RESULTS ... with every line PASS.
do $$
declare
  out    text := E'TEST RESULTS (everything rolled back)\n';
  admin  uuid;
  enq    uuid;
  u1     uuid;
  u2     uuid;
  e      enquiries;
  n      int;
  v_today date := today_ist();
begin
  select id into admin from profiles where active and role_key in ('super_admin','admin') limit 1;
  select id into enq from enquiries limit 1;
  if admin is null or enq is null then raise exception 'needs an active admin and one lead in dev'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update enquiries set owner_profile_id = admin, status = 'contacted' where id = enq;

  -- 1. first update with a follow-up rolls onto the lead; writer is the caller
  insert into enquiry_updates (enquiry_id, update_on, note, follow_up_on, created_by)
  values (enq, v_today - 2, '  Wants Bali in Dec  ', v_today, gen_random_uuid())
  returning id into u1;
  select * into e from enquiries where id = enq;
  out := out || case when e.last_update_on = v_today - 2 and e.last_update_note = 'Wants Bali in Dec'
                       and e.next_follow_up_on = v_today
                     then E'PASS  latest update + follow-up copied onto the lead (note trimmed)\n'
                     else 'FAIL  rollup: ' || row(e.last_update_on, e.last_update_note, e.next_follow_up_on)::text || E'\n' end;
  select count(*) into n from enquiry_updates where id = u1 and created_by = admin;
  out := out || case when n = 1 then E'PASS  created_by forced to the caller\n' else E'FAIL  created_by spoofed\n' end;

  -- 2. follow-up due → one notification to the owner, deduped
  perform sync_follow_up_notifications();
  perform sync_follow_up_notifications();
  select count(*) into n from notifications
   where recipient_id = admin and dedupe_key = 'followup:' || enq || ':' || v_today;
  out := out || case when n = 1 then E'PASS  follow-up due notified once\n' else 'FAIL  notifications: ' || n || E'\n' end;

  -- 3. a newer update without a follow-up clears it
  insert into enquiry_updates (enquiry_id, update_on, note) values (enq, v_today, 'Called, sent quote')
  returning id into u2;
  select * into e from enquiries where id = enq;
  out := out || case when e.next_follow_up_on is null and e.last_update_note = 'Called, sent quote'
                     then E'PASS  newer update clears the follow-up\n'
                     else 'FAIL  clear: ' || row(e.next_follow_up_on, e.last_update_note)::text || E'\n' end;

  -- 4. deleting the newest falls back to the previous one
  delete from enquiry_updates where id = u2;
  select * into e from enquiries where id = enq;
  out := out || case when e.next_follow_up_on = v_today and e.last_update_on = v_today - 2
                     then E'PASS  delete restores the previous update\n'
                     else 'FAIL  delete fallback: ' || row(e.next_follow_up_on, e.last_update_on)::text || E'\n' end;

  -- 5. edits can't move the row or change the writer
  update enquiry_updates set created_by = gen_random_uuid(), note = 'Wants Bali, 4 pax' where id = u1;
  select count(*) into n from enquiry_updates where id = u1 and created_by = admin and note = 'Wants Bali, 4 pax';
  out := out || case when n = 1 then E'PASS  edit kept the writer\n' else E'FAIL  edit changed the writer\n' end;

  -- 6. refusals
  begin
    insert into enquiry_updates (enquiry_id, update_on, note) values (enq, v_today + 1, 'tomorrow');
    out := out || E'FAIL  future date accepted\n';
  exception when others then out := out || E'PASS  future date refused\n'; end;
  begin
    insert into enquiry_updates (enquiry_id, update_on, note, follow_up_on) values (enq, v_today, 'x', v_today - 1);
    out := out || E'FAIL  follow-up before the update accepted\n';
  exception when others then out := out || E'PASS  follow-up before the update refused\n'; end;
  begin
    insert into enquiry_updates (enquiry_id, note) values (enq, '   ');
    out := out || E'FAIL  empty note accepted\n';
  exception when others then out := out || E'PASS  empty note refused\n'; end;

  raise exception '%', out;
end;
$$;
