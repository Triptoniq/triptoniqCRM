import { it } from 'node:test'
import assert from 'node:assert/strict'
import { departures, paymentsDue } from './dashboard.ts'

it('paymentsDue: fills milestones in order, flags overdue, skips paid / undated / far-off', () => {
  const items = paymentsDue(
    [
      {
        id: 'b1', booking_no: 'TTB-1', customer: 'A', received: 700,
        milestones: [
          { label: 'Advance', amount: 500, due_date: '2026-09-01' },   // fully paid
          { label: 'Part', amount: 1000, due_date: '2026-10-01' },     // 200 paid → 800 overdue
          { label: 'Balance', amount: 300, due_date: '2026-10-09' },   // due in window
          { label: 'Later', amount: 100, due_date: '2026-12-01' },     // outside window
          { label: 'Undated', amount: 50, due_date: null },
        ],
      },
      { id: 'b2', booking_no: 'TTB-2', customer: 'B', received: 0,
        milestones: [{ label: 'Advance', amount: 99.5, due_date: '2026-10-05' }] },  // due today
    ],
    '2026-10-05',
    '2026-10-12',
  )
  assert.deepEqual(
    items.map((i) => [i.booking_no, i.label, i.outstanding, i.overdue]),
    [
      ['TTB-1', 'Part', 800, true],
      ['TTB-2', 'Advance', 99.5, false],
      ['TTB-1', 'Balance', 300, false],
    ],
  )
})

it('departures: window, cancelled trips out, soonest first', () => {
  const trip = (id: string, start_date: string | null, status = 'confirmed') =>
    ({ id, name: id, destination: 'Goa', start_date, status, capacity: 15, travellers: 12 })
  const flight = (n: string, depart_date: string, depart_time: string | null) =>
    ({ bookingId: n, booking_no: n, customer: 'C', from: 'DEL', to: 'DXB', flight_no: '6E 1', pnr: 'ABC123', depart_date, depart_time })
  const trips = [
    trip('t-today', '2026-10-07'),
    trip('t-last', '2026-10-21'),
    trip('t-out', '2026-10-22'),
    trip('t-past', '2026-10-06'),
    trip('t-cancel', '2026-10-10', 'cancelled'),
    trip('t-undated', null),
  ]
  const flights = [flight('f-late', '2026-10-07', '22:00'), flight('f-early', '2026-10-07', '04:35'), flight('f-out', '2026-11-01', null)]

  const all = departures(trips, flights, '2026-10-07', '2026-10-21')
  assert.deepEqual(all.map((d) => d.href), ['/trips/t-today', '/bookings/f-early', '/bookings/f-late', '/trips/t-last'])  // same day: trips (no time) first
  assert.equal(all[0]!.detail, 'Goa · 12 / 15 travellers')
  assert.equal(all[1]!.detail, 'f-early · C · PNR ABC123')

})
