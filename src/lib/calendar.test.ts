import { it } from 'node:test'
import assert from 'node:assert/strict'
import { calendarItems, monthGrid, shiftMonth } from './calendar.ts'

it('monthGrid: Monday-first whole weeks', () => {
  const oct = monthGrid('2026-10')                  // 1 Oct 2026 is a Thursday
  assert.equal(oct[0], '2026-09-28')
  assert.equal(oct.at(-1), '2026-11-01')
  assert.equal(oct.length, 35)
  const feb = monthGrid('2027-02')                  // 1 Feb 2027 is a Monday, 28 days
  assert.equal(feb[0], '2027-02-01')
  assert.equal(feb.length, 28)
})

it('shiftMonth: crosses years', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
  assert.equal(shiftMonth('2026-01', -1), '2025-12')
})

it('calendarItems: trip start/end, flights, owing payments', () => {
  const trips = [
    { id: 't1', name: 'Goa', start_date: '2026-10-30', end_date: '2026-11-03', status: 'confirmed' },
    { id: 't2', name: 'Day trip', start_date: '2026-10-10', end_date: '2026-10-10', status: 'completed' },
    { id: 't3', name: 'Off', start_date: '2026-10-12', end_date: '2026-10-14', status: 'cancelled' },
  ]
  const flights = [{ bookingId: 'b1', booking_no: 'TTB-1', customer: 'C', from: 'DEL', to: 'DXB',
    flight_no: null, pnr: null, depart_date: '2026-10-10', depart_time: '04:35' }]
  const due = [{ bookingId: 'b2', booking_no: 'TTB-2', customer: 'C', label: 'Advance',
    due_date: '2026-10-01', outstanding: 500, overdue: true }]

  const items = calendarItems(trips, flights, due, '2026-10-01', '2026-10-31')
  assert.deepEqual(items.map((i) => [i.date, i.kind]), [
    ['2026-10-01', 'payment'],
    ['2026-10-10', 'trip_start'],   // one-day trip: start only
    ['2026-10-10', 'flight'],
    ['2026-10-30', 'trip_start'],   // ends next month
  ])
  assert.equal(items[0]!.overdue, true)

})

it('calendarItems: open tasks on their due date, overdue flagged', () => {
  const tasks = [
    { id: 'k1', title: 'Visa', due_date: '2026-10-03', on: 'Dubai', href: '/trips/t1' },
    { id: 'k2', title: 'Hotels', due_date: '2026-10-20', on: 'Goa', href: '/trips/t2' },
    { id: 'k3', title: 'Call back', due_date: '2026-10-21', on: null, href: '/tasks?view=mine' },
  ]
  const all = calendarItems([], [], [], '2026-10-01', '2026-10-31', tasks, '2026-10-07')
  assert.deepEqual(all.map((i) => [i.date, i.kind, i.label, i.overdue]), [
    ['2026-10-03', 'task', 'Visa · Dubai', true],
    ['2026-10-20', 'task', 'Hotels · Goa', false],
    ['2026-10-21', 'task', 'Call back', false],
  ])
})

it('calendarItems: lead follow-ups on their date, missed ones flagged, out of range dropped', () => {
  const leads = [
    { id: 'e1', name: 'Asha', next_follow_up_on: '2026-10-05' },
    { id: 'e2', name: 'Ravi', next_follow_up_on: '2026-10-09' },
    { id: 'e3', name: 'Old', next_follow_up_on: '2026-09-30' },
  ]
  const items = calendarItems([], [], [], '2026-10-01', '2026-10-31', [], '2026-10-07', leads)
  assert.deepEqual(items.map((i) => [i.date, i.kind, i.label, i.href, i.overdue]), [
    ['2026-10-05', 'follow_up', 'Follow up · Asha', '/leads/e1', true],
    ['2026-10-09', 'follow_up', 'Follow up · Ravi', '/leads/e2', false],
  ])
})
