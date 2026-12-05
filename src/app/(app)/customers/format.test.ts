import { it } from 'node:test'
import assert from 'node:assert/strict'
import { memberStats } from './format.ts'

it('memberStats: trips and LTV skip cancelled bookings, consent is the latest record', () => {
  const s = memberStats(
    [
      { member_id: 'm1', total_amount: '30000.50', status: 'active' },
      { member_id: 'm1', total_amount: 20000, status: 'completed' },
      { member_id: 'm1', total_amount: 99999, status: 'cancelled' },
      { member_id: 'm2', total_amount: 5000, status: 'cancelled' },
    ],
    [
      { member_id: 'm1', granted: true, created_at: '2026-10-02T10:00:00Z' },
      { member_id: 'm1', granted: true, created_at: '2026-09-01T10:00:00Z' },
      { member_id: 'm3', granted: true, created_at: '2026-09-01T10:00:00Z' },
      { member_id: 'm3', granted: false, created_at: '2026-10-05T10:00:00Z' },   // withdrawn later
    ],
  )
  assert.deepEqual(s.get('m1'), { trips: 2, ltv: 50000.5, consent: { at: '2026-10-02T10:00:00Z', granted: true } })
  assert.equal(s.get('m2'), undefined)   // only a cancelled booking → shown as 0
  assert.deepEqual(s.get('m3')?.consent, { at: '2026-10-05T10:00:00Z', granted: false })
})
