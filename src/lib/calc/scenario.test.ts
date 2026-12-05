import { it } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizePayload } from './scenario.ts'

const engine = { mode: 'fit' }

it('keeps multi-city legs and drops a bad date', () => {
  const p = sanitizePayload({
    engine,
    meta: { tripKind: 'multi', legs: [{ from: 'DEL', to: 'DXB', date: '2026-12-01' }, { from: 'DXB', to: 'LHR', date: 'soon' }] },
  })
  assert.deepEqual(p?.meta.legs, [
    { from: 'DEL', to: 'DXB', date: '2026-12-01' },
    { from: 'DXB', to: 'LHR', date: '' },
  ])
})

it('rebuilds legacy multi-city vias as legs', () => {
  const p = sanitizePayload({
    engine,
    meta: { tripKind: 'multi', origin: 'DEL', destination: 'LHR', startDate: '2026-12-01', vias: ['BOM', '', 'DXB'] },
  })
  assert.deepEqual(p?.meta.legs, [
    { from: 'DEL', to: 'BOM', date: '2026-12-01' },
    { from: 'BOM', to: 'DXB', date: '' },
    { from: 'DXB', to: 'LHR', date: '' },
  ])
})

it('ignores vias on a round trip', () => {
  const p = sanitizePayload({ engine, meta: { tripKind: 'round', vias: ['BOM'] } })
  assert.deepEqual(p?.meta.legs, [])
})
