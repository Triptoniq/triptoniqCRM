import { it } from 'node:test'
import assert from 'node:assert/strict'
import { fmtDuration, guessIata, perHeadInr, searchError, type FlightSearchInput } from './flight-search.ts'

it('guessIata: code, city name, code with label, unknown', () => {
  assert.equal(guessIata('DEL'), 'DEL')
  assert.equal(guessIata('del'), 'DEL')
  assert.equal(guessIata('Delhi'), 'DEL')
  assert.equal(guessIata('BOM — Mumbai'), 'BOM')
  assert.equal(guessIata('LHR'), 'LHR') // 3 letters alone passes even if not in our list
  assert.equal(guessIata(''), '')
  assert.equal(guessIata('zzzzqq'), '')
})

it('perHeadInr: INR splits per adult and rounds up; foreign needs a rate', () => {
  assert.equal(perHeadInr(10001, 2, 'INR', 0), 5001)
  assert.equal(perHeadInr(300, 2, 'GBP', 110.5), 16575)
  assert.equal(perHeadInr(100.1, 1, 'USD', 84), 8409) // 8408.4 → up
  assert.equal(perHeadInr(0.1 * 3 * 1000, 1, 'INR', 0), 300) // 300.00000000000006 must not round up to 301
  assert.equal(perHeadInr(300, 2, 'GBP', 0), null)
  assert.equal(perHeadInr(300, 2, 'GBP', NaN), null)
  assert.equal(perHeadInr(300, 0, 'INR', 0), null)
  assert.equal(perHeadInr(0, 1, 'INR', 0), null)
  assert.equal(perHeadInr(1000, 3, 'INR', 0), 334)
  assert.equal(perHeadInr(9000, 3, 'INR', 0), 3000) // exact division stays exact
})

it('searchError mirrors the API rules', () => {
  const ok: FlightSearchInput = {
    origin: 'DEL', destination: 'DXB', departureDate: '2026-12-01', returnDate: '',
    adults: 2, cabinClass: 'economy',
  }
  const today = '2026-11-03'
  assert.equal(searchError(ok, today), null)
  assert.equal(searchError({ ...ok, returnDate: '2026-12-08' }, today), null)
  assert.match(searchError({ ...ok, origin: 'Delhi' }, today)!, /From/)
  assert.match(searchError({ ...ok, destination: 'DEL' }, today)!, /differ/)
  assert.match(searchError({ ...ok, departureDate: '2026-11-02' }, today)!, /past/)
  assert.match(searchError({ ...ok, returnDate: '2026-11-30' }, today)!, /before/)
  assert.match(searchError({ ...ok, adults: 10 }, today)!, /Adults/)
  assert.match(searchError({ ...ok, adults: 1.5 }, today)!, /Adults/)
  assert.match(searchError({ ...ok, cabinClass: 'luxury' as never }, today)!, /cabin/)
})

it('fmtDuration', () => {
  assert.equal(fmtDuration(125), '2h 05m')
  assert.equal(fmtDuration(null), '')
})
