// Airport list + search tests — pure data, no I/O.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AIRPORTS, airportByCode, airportLabel, searchAirports } from './airports.ts'

describe('AIRPORTS data', () => {
  it('every code is 3 capital letters (matches the 018 DB check)', () => {
    for (const a of AIRPORTS) assert.match(a.code, /^[A-Z]{3}$/, a.code)
  })
  it('codes are unique', () => {
    assert.equal(new Set(AIRPORTS.map((a) => a.code)).size, AIRPORTS.length)
  })
})

describe('searchAirports', () => {
  const codes = (q: string) => searchAirports(q).map((a) => a.code)

  it('exact code comes first', () => {
    assert.equal(codes('bom')[0], 'BOM')
    assert.equal(codes('DXB')[0], 'DXB')
  })
  it('city prefix', () => {
    assert.equal(codes('Mum')[0], 'BOM')
    assert.ok(codes('del').includes('DEL'))
  })
  it('matches airport name words', () => {
    assert.ok(codes('kempegowda').includes('BLR'))
    assert.ok(codes('heathrow').includes('LHR'))
  })
  it('city with several airports returns all of them', () => {
    const goa = codes('goa')
    assert.ok(goa.includes('GOI') && goa.includes('GOX'))
  })
  it('matches country', () => {
    assert.ok(codes('thailand').includes('BKK'))
  })
  it('empty query returns the start of the list', () => {
    assert.equal(searchAirports('').length, 8)
  })
  it('no match returns empty', () => {
    assert.deepEqual(codes('zzzz'), [])
  })
  it('respects the limit', () => {
    assert.ok(searchAirports('a', 5).length <= 5)
  })
})

describe('helpers', () => {
  it('airportByCode is case-insensitive', () => {
    assert.equal(airportByCode('del')?.city, 'Delhi')
    assert.equal(airportByCode('XXX'), undefined)
    assert.equal(airportByCode(null), undefined)
  })
  it('airportLabel', () => {
    assert.equal(airportLabel(airportByCode('BOM')!), 'Mumbai (BOM)')
  })
})
