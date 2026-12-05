import { it } from 'node:test'
import assert from 'node:assert/strict'
import { rateCardLine, validOn, type RateCard } from './rate-cards.ts'

const room: RateCard = {
  id: 'r1', vendor_name: 'Taj Goa', item: 'Deluxe room, breakfast', unit: 'per_night',
  rate: 6500, valid_from: '2026-10-01', valid_to: '2027-03-31',
}

it('rooms, vehicles and trips are group lines; per_person is per head', () => {
  assert.deepEqual(rateCardLine(room, 6), {
    label: 'Taj Goa — Deluxe room, breakfast (₹6,500 per night × 6)',
    amount: '39000',
    basis: 'group',
  })
  assert.equal(rateCardLine({ ...room, unit: 'per_person', rate: 1200.5 }, 3).basis, 'head')
  assert.equal(rateCardLine({ ...room, unit: 'per_person', rate: 1200.5 }, 3).amount, '3602')
  assert.equal(rateCardLine(room, 0).amount, '6500') // bad qty falls back to 1
})

it('season check includes both ends and allows open ends', () => {
  assert.equal(validOn(room, '2026-10-01'), true)
  assert.equal(validOn(room, '2027-03-31'), true)
  assert.equal(validOn(room, '2026-09-30'), false)
  assert.equal(validOn(room, '2027-04-01'), false)
  assert.equal(validOn({ valid_from: null, valid_to: null }, '2030-01-01'), true)
  assert.equal(validOn({ valid_from: '2026-10-01', valid_to: null }, '2026-09-01'), false)
})
