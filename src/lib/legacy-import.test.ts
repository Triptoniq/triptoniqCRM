import { it } from 'node:test'
import assert from 'node:assert/strict'
import { normalizePhone, parseAmount, parseDate, validateLegacy, legacyImportSql } from './legacy-import.ts'

const H = {
  m: ['ref', 'name', 'phone'],
  b: ['ref', 'member_ref', 'type', 'description', 'total_amount'],
  p: ['booking_ref', 'amount', 'method', 'paid_at'],
}

it('parses Indian phones, amounts and dates like the DB does', () => {
  assert.equal(normalizePhone('98100 12345'), '+919810012345')
  assert.equal(normalizePhone('098100-12345'), '+919810012345')
  assert.equal(normalizePhone('919810012345'), '+919810012345')
  assert.equal(normalizePhone('12345'), null)
  assert.equal(parseAmount('₹ 1,23,456.50'), 123456.5)
  assert.equal(parseAmount('0'), null)
  assert.equal(parseAmount('12.345'), null)
  assert.equal(parseDate('15/11/2026'), '2026-11-15')
  assert.equal(parseDate('2026-11-15'), '2026-11-15')
  assert.equal(parseDate('31/02/2026'), null)
})

it('accepts a clean file set', () => {
  const { data, errors } = validateLegacy({
    members: [H.m, ['M1', 'Asha', '9810012345']],
    bookings: [H.b, ['B1', 'M1', 'Tour', 'Kashmir', '85,000']],
    payments: [H.p, ['B1', '25000', 'UPI', '01/10/2026'], ['B1', '60000', 'bank', '2026-10-05']],
  })
  assert.deepEqual(errors, [])
  assert.equal(data.bookings[0].type, 'tour')
  assert.equal(data.bookings[0].status, 'active')
  assert.equal(data.payments.length, 2)
})

it('reports every bad row with its spreadsheet row number', () => {
  const { errors } = validateLegacy({
    members: [H.m, ['M1', 'Asha', '9810012345'], ['M2', 'Dup', '+91 98100 12345'], ['M3', 'Bad', '123']],
    bookings: [H.b, ['B1', 'M1', 'tour', 'Kashmir', '1000'], ['B2', 'M9', 'cruise', '', '-5']],
    payments: [H.p, ['B1', '600', 'upi', '01/10/2026'], ['B1', '600', 'upi', '02/10/2026'], ['B7', '1', 'upi', '01/10/2026']],
  })
  const has = (s: string) => assert.ok(errors.some((e) => e.includes(s)), `expected "${s}" in:\n${errors.join('\n')}`)
  has('members.csv row 3: phone +919810012345 is also on member "M1"')
  has('members.csv row 4: phone "123"')
  has('bookings.csv row 3: member_ref "M9"')
  has('bookings.csv row 3: type "cruise"')
  has('bookings.csv row 3: description is empty')
  has('bookings.csv row 3: total_amount "-5"')
  has('payments.csv row 3: payments for booking "B1" add up to more than its total_amount')
  has('payments.csv row 4: booking_ref "B7"')
})

it('flags missing and unknown columns', () => {
  const { errors } = validateLegacy({ members: [['ref', 'name', 'mobile']], bookings: [H.b], payments: [H.p] })
  assert.ok(errors.includes('members.csv: missing column "phone"'))
  assert.ok(errors.includes('members.csv: unknown column "mobile"'))
})

it('SQL escapes quotes, refuses the dollar tag, and the check run rolls back', () => {
  const data = validateLegacy({
    members: [H.m, ["M1", "D'Souza", '9810012345']],
    bookings: [H.b, ['B1', 'M1', 'flight', 'DEL-BOM', '5000']],
    payments: [H.p],
  }).data
  assert.ok(legacyImportSql(data, false).includes("D''Souza"))
  assert.ok(legacyImportSql(data, true).includes("raise exception 'CHECK OK"))
  assert.ok(!legacyImportSql(data, false).includes('CHECK OK'))
  data.members[0].notes = 'x $imp$ y'
  assert.throws(() => legacyImportSql(data, false))
})
