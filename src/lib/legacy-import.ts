/**
 * Legacy spreadsheet import (PLAN Day 12). Checks members/bookings/payments
 * CSVs and turns them into ONE SQL block for the Supabase SQL editor, so the
 * import is all-or-nothing. Runner: scripts/import-legacy.ts.
 */

import { NUMERIC_12_2_MAX } from "./forms.ts";

export type LegacyMember = {
  ref: string;
  name: string;
  phone: string;
  email: string | null;
  billing_address: string | null;
  state_code: string | null;
  gstin: string | null;
  notes: string | null;
};
export type LegacyBooking = {
  ref: string;
  member_ref: string;
  type: "tour" | "flight" | "service";
  description: string;
  total_amount: number;
  travel_start: string | null;
  travel_end: string | null;
  status: "active" | "completed";
  owner_email: string | null;
};
export type LegacyPayment = {
  booking_ref: string;
  amount: number;
  method: "upi" | "bank" | "cash" | "cheque";
  paid_at: string;
  reference: string | null;
  notes: string | null;
};
export type LegacyData = {
  members: LegacyMember[];
  bookings: LegacyBooking[];
  payments: LegacyPayment[];
};

export const COLUMNS = {
  members: ["ref", "name", "phone", "email", "billing_address", "state_code", "gstin", "notes"],
  bookings: ["ref", "member_ref", "type", "description", "total_amount", "travel_start", "travel_end", "status", "owner_email"],
  payments: ["booking_ref", "amount", "method", "paid_at", "reference", "notes"],
} as const;
const REQUIRED = {
  members: ["ref", "name", "phone"],
  bookings: ["ref", "member_ref", "type", "description", "total_amount"],
  payments: ["booking_ref", "amount", "method", "paid_at"],
} as const;

/** Mirror of DB normalize_phone_e164() (003): +91 default for Indian numbers. */
export function normalizePhone(raw: string): string | null {
  let v = raw.replace(/[\s\-.()]/g, "");
  if (v.startsWith("00")) v = "+" + v.slice(2);
  if (v.startsWith("+")) return /^\+[1-9][0-9]{7,14}$/.test(v) ? v : null;
  if (!/^[0-9]+$/.test(v)) return null;
  if (v.length === 10 && /^[6-9]/.test(v)) return "+91" + v;
  if (v.length === 11 && /^0[6-9]/.test(v)) return "+91" + v.slice(1);
  if (v.length === 12 && /^91[6-9]/.test(v)) return "+" + v;
  return null;
}

/** "1,23,456.50" / "₹ 5000" → number; null if not a positive 2dp amount. */
export function parseAmount(raw: string): number | null {
  const v = raw.replace(/[₹,\s]|Rs\.?/gi, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n > 0 && n <= NUMERIC_12_2_MAX ? n : null;
}

/** YYYY-MM-DD or DD/MM/YYYY (also DD-MM-YYYY, DD.MM.YYYY) → YYYY-MM-DD; null if not a real date. */
export function parseDate(raw: string): string | null {
  let y: number, m: number, d: number;
  let g = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (g) [y, m, d] = [+g[1], +g[2], +g[3]];
  else if ((g = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw))) [d, m, y] = [+g[1], +g[2], +g[3]];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

type Table = keyof typeof COLUMNS;

/** Header row → objects keyed by known column; header problems go to errors. */
function rowsOf(table: Table, csv: string[][], errors: string[]): Record<string, string>[] {
  const [header = [], ...body] = csv;
  const cols = header.map((h) => h.trim().toLowerCase().replace(/^﻿/, ""));
  for (const c of REQUIRED[table])
    if (!cols.includes(c)) errors.push(`${table}.csv: missing column "${c}"`);
  for (const c of cols)
    if (c && !(COLUMNS[table] as readonly string[]).includes(c))
      errors.push(`${table}.csv: unknown column "${c}"`);
  return body
    .filter((r) => r.some((f) => f.trim() !== ""))
    .map((r) => Object.fromEntries(cols.map((c, i) => [c, (r[i] ?? "").trim()])));
}

const opt = (v: string | undefined) => (v ? v : null);

export function validateLegacy(csv: Record<Table, string[][]>): { data: LegacyData; errors: string[] } {
  const errors: string[] = [];
  const data: LegacyData = { members: [], bookings: [], payments: [] };

  // row numbers below are spreadsheet rows (header = row 1)
  const memberRefs = new Set<string>();
  const phones = new Map<string, string>();
  rowsOf("members", csv.members, errors).forEach((r, i) => {
    const at = `members.csv row ${i + 2}`;
    const err = (msg: string) => errors.push(`${at}: ${msg}`);
    if (!r.ref) return err("ref is empty");
    if (memberRefs.has(r.ref)) err(`ref "${r.ref}" used twice`);
    memberRefs.add(r.ref);
    if (!r.name) err("name is empty");
    else if (r.name.length > 120) err("name is longer than 120 characters");
    const phone = normalizePhone(r.phone ?? "");
    if (!phone) err(`phone "${r.phone ?? ""}" is not a valid mobile (10-digit Indian or +country code)`);
    else if (phones.has(phone)) err(`phone ${phone} is also on member "${phones.get(phone)}" — merge them`);
    else phones.set(phone, r.ref);
    if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) err(`email "${r.email}" looks wrong`);
    if (r.state_code && !/^\d{2}$/.test(r.state_code)) err(`state_code "${r.state_code}" must be 2 digits, e.g. 07`);
    const gstin = r.gstin?.toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) err(`gstin "${r.gstin}" is not 15 characters`);
    if (phone && r.name)
      data.members.push({
        ref: r.ref, name: r.name, phone, email: opt(r.email), billing_address: opt(r.billing_address),
        state_code: opt(r.state_code), gstin: opt(gstin), notes: opt(r.notes),
      });
  });

  const bookingTotals = new Map<string, number>();
  rowsOf("bookings", csv.bookings, errors).forEach((r, i) => {
    const at = `bookings.csv row ${i + 2}`;
    const err = (msg: string) => errors.push(`${at}: ${msg}`);
    if (!r.ref) return err("ref is empty");
    if (bookingTotals.has(r.ref)) err(`ref "${r.ref}" used twice`);
    if (!memberRefs.has(r.member_ref)) err(`member_ref "${r.member_ref ?? ""}" is not in members.csv`);
    const type = (r.type ?? "").toLowerCase();
    if (!["tour", "flight", "service"].includes(type)) err(`type "${r.type ?? ""}" must be tour, flight or service`);
    if (!r.description) err("description is empty");
    const total = parseAmount(r.total_amount ?? "");
    if (total === null) err(`total_amount "${r.total_amount ?? ""}" is not a positive amount`);
    const start = r.travel_start ? parseDate(r.travel_start) : null;
    const end = r.travel_end ? parseDate(r.travel_end) : null;
    if (r.travel_start && !start) err(`travel_start "${r.travel_start}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`);
    if (r.travel_end && !end) err(`travel_end "${r.travel_end}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`);
    if (start && end && end < start) err("travel_end is before travel_start");
    const status = (r.status || "active").toLowerCase();
    if (!["active", "completed"].includes(status))
      err(`status "${r.status}" must be active or completed (leave cancelled bookings out)`);
    if (r.owner_email && !r.owner_email.includes("@")) err(`owner_email "${r.owner_email}" looks wrong`);
    bookingTotals.set(r.ref, total ?? 0);
    data.bookings.push({
      ref: r.ref, member_ref: r.member_ref, type: type as LegacyBooking["type"], description: r.description,
      total_amount: total ?? 0, travel_start: start, travel_end: end,
      status: status as LegacyBooking["status"], owner_email: opt(r.owner_email?.toLowerCase()),
    });
  });

  const paidSoFar = new Map<string, number>();
  rowsOf("payments", csv.payments, errors).forEach((r, i) => {
    const at = `payments.csv row ${i + 2}`;
    const err = (msg: string) => errors.push(`${at}: ${msg}`);
    if (!bookingTotals.has(r.booking_ref)) return err(`booking_ref "${r.booking_ref ?? ""}" is not in bookings.csv`);
    const amount = parseAmount(r.amount ?? "");
    if (amount === null) return err(`amount "${r.amount ?? ""}" is not a positive amount`);
    const method = (r.method ?? "").toLowerCase();
    if (!["upi", "bank", "cash", "cheque"].includes(method)) err(`method "${r.method ?? ""}" must be upi, bank, cash or cheque`);
    const paidAt = parseDate(r.paid_at ?? "");
    if (!paidAt) err(`paid_at "${r.paid_at ?? ""}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`);
    // paise math so 0.1 + 0.2 sums can't trip the cap
    const sum = (paidSoFar.get(r.booking_ref) ?? 0) + Math.round(amount * 100);
    paidSoFar.set(r.booking_ref, sum);
    if (sum > Math.round(bookingTotals.get(r.booking_ref)! * 100))
      err(`payments for booking "${r.booking_ref}" add up to more than its total_amount`);
    data.payments.push({
      booking_ref: r.booking_ref, amount, method: method as LegacyPayment["method"],
      paid_at: paidAt ?? "", reference: opt(r.reference), notes: opt(r.notes),
    });
  });

  return { data, errors };
}

/**
 * One DO block, run as the owner in the SQL editor: all rows or none.
 * check=true ends with an exception that reports the counts and rolls
 * everything back (same pattern as supabase/tests).
 * Members are matched by phone, so existing customers are reused.
 * Bookings are tagged "[legacy <ref>]" in the description; the block refuses
 * to run if any tag already exists (no double import).
 */
export function legacyImportSql(data: LegacyData, check: boolean): string {
  const json = JSON.stringify(data).replace(/'/g, "''");
  // the data sits inside a $imp$-quoted block; that tag in a cell would end it
  if (json.includes("$imp$")) throw new Error('a cell contains "$imp$" — remove it');
  return `-- Legacy import${check ? " — CHECK RUN: ends with an ERROR that rolls everything back" : ""}.
-- Generated by scripts/import-legacy.ts on ${new Date().toISOString()}.
-- Needs: migrations applied, booking/member ID sequences seeded, an active super_admin.
do $imp$
declare
  d          jsonb := '${json}'::jsonb;
  r          jsonb;
  v_default  uuid;
  v_owner    uuid;
  v_id       uuid;
  mem_ids    jsonb := '{}';
  bk         jsonb := '{}';
  n_new      int := 0;
  n_matched  int := 0;
  n_bookings int := 0;
  n_payments int := 0;
begin
  select id into v_default from profiles where role_key = 'super_admin' and active limit 1;
  if v_default is null then
    raise exception 'no active super_admin — run bootstrap_super_admin() first';
  end if;
  if exists (select 1 from bookings b, jsonb_array_elements(d->'bookings') x
              where position('[legacy ' || (x->>'ref') || ']' in b.description) > 0) then
    raise exception 'some of these bookings were already imported — nothing done';
  end if;

  for r in select * from jsonb_array_elements(d->'members') loop
    select id into v_id from members where phone = r->>'phone' and deleted_at is null;
    if found then
      n_matched := n_matched + 1;
    else
      insert into members (name, phone, email, billing_address, state_code, gstin, notes)
      values (r->>'name', r->>'phone', r->>'email', r->>'billing_address',
              r->>'state_code', r->>'gstin', r->>'notes')
      returning id into v_id;
      n_new := n_new + 1;
    end if;
    mem_ids := mem_ids || jsonb_build_object(r->>'ref', v_id);
  end loop;

  for r in select * from jsonb_array_elements(d->'bookings') loop
    v_owner := v_default;
    if r->>'owner_email' is not null then
      select id into v_owner from profiles where lower(email) = r->>'owner_email' and active;
      if not found then
        raise exception 'booking %: owner % is not an active staff member', r->>'ref', r->>'owner_email';
      end if;
    end if;
    insert into bookings (member_id, type, description, total_amount, status,
                          travel_start, travel_end, owner_profile_id)
    values ((mem_ids->>(r->>'member_ref'))::uuid, r->>'type',
            (r->>'description') || ' [legacy ' || (r->>'ref') || ']',
            (r->>'total_amount')::numeric, r->>'status',
            (r->>'travel_start')::date, (r->>'travel_end')::date, v_owner)
    returning id into v_id;
    bk := bk || jsonb_build_object(r->>'ref', jsonb_build_object('id', v_id, 'owner', v_owner));
    n_bookings := n_bookings + 1;
  end loop;

  -- guard_payment_total() caps each booking; the rollup trigger sets payment_status
  for r in select * from jsonb_array_elements(d->'payments') loop
    insert into payments (booking_id, amount, method, reference, notes, paid_at, recorded_by)
    values ((bk->(r->>'booking_ref')->>'id')::uuid, (r->>'amount')::numeric, r->>'method',
            r->>'reference', r->>'notes',
            (r->>'paid_at')::date::timestamp at time zone 'Asia/Kolkata',
            (bk->(r->>'booking_ref')->>'owner')::uuid);
    n_payments := n_payments + 1;
  end loop;

  insert into audit_log (action, detail)
  values ('legacy.import', jsonb_build_object('members_new', n_new, 'members_matched', n_matched,
                                              'bookings', n_bookings, 'payments', n_payments));
${check ? `
  raise exception 'CHECK OK (everything rolled back): % new members, % matched by phone, % bookings, % payments',
    n_new, n_matched, n_bookings, n_payments;` : `
  raise notice 'Imported: % new members, % matched by phone, % bookings, % payments',
    n_new, n_matched, n_bookings, n_payments;`}
end;
$imp$;
`;
}
