// Direct booking validation tests — pure functions only, no Supabase.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  validateDirectBooking,
  directBookingTotals,
  type DirectBookingInput,
} from './direct.ts'

const MEMBER = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b'

const flight = (over: Partial<DirectBookingInput> = {}): DirectBookingInput => ({
  memberId: MEMBER,
  type: 'flight',
  description: '',
  fromAirport: 'DEL',
  toAirport: 'BOM',
  fareAmount: 5000,
  markupAmount: 500,
  serviceFee: 300,
  travelStart: null,
  travelEnd: null,
  enquiryId: null,
  ...over,
})

const service = (over: Partial<DirectBookingInput> = {}): DirectBookingInput =>
  flight({ type: 'service', description: 'Visa assistance', fromAirport: null, toAirport: null, fareAmount: null, markupAmount: null, serviceFee: 1500, ...over })

const error = (input: DirectBookingInput) => {
  const r = validateDirectBooking(input)
  assert.equal(r.ok, false)
  return r.ok ? '' : r.error
}

describe('directBookingTotals', () => {
  it('flight: GST is 5% of the fare only', () => {
    assert.deepEqual(directBookingTotals('flight', 5000, 500, 300), { subtotal: 5800, gst: 250, total: 6050 })
  })
  it('flight: markup and fee do not change GST', () => {
    assert.equal(directBookingTotals('flight', 18500, 500, 1500).gst, 925)
    assert.equal(directBookingTotals('flight', 18500, 500, 1500).total, 21425)
  })
  it('flight treats missing markup/fee as 0', () => {
    assert.deepEqual(directBookingTotals('flight', 5000, null, null), { subtotal: 5000, gst: 250, total: 5250 })
  })
  it('service: no GST', () => {
    assert.deepEqual(directBookingTotals('service', null, null, 1500), { subtotal: 1500, gst: 0, total: 1500 })
  })
  it('uses the rate it is given', () => {
    assert.equal(directBookingTotals('flight', 1000, null, null, 12).gst, 120)
  })
  it('rounds GST to paise and avoids float drift', () => {
    assert.equal(directBookingTotals('flight', 333.33, null, null).gst, 16.67)
    assert.equal(directBookingTotals('flight', 0.1, 0.2, null).subtotal, 0.3)
  })
})

describe('validateDirectBooking — valid', () => {
  it('accepts a flight', () => {
    const r = validateDirectBooking(flight())
    assert.ok(r.ok)
    assert.equal(r.value.type, 'flight')
    assert.equal(r.value.fareAmount, 5000)
  })

  it('accepts a flight with no markup and no service fee', () => {
    const r = validateDirectBooking(flight({ markupAmount: null, serviceFee: null }))
    assert.ok(r.ok)
    assert.equal(r.value.markupAmount, null)
  })

  it('accepts a service booking', () => {
    const r = validateDirectBooking(service())
    assert.ok(r.ok)
    assert.equal(r.value.serviceFee, 1500)
    assert.equal(r.value.fareAmount, null)
    assert.equal(r.value.markupAmount, null)
  })

  it('trims the description / notes', () => {
    const r = validateDirectBooking(flight({ description: '  IndiGo · 2 pax  ' }))
    assert.ok(r.ok)
    assert.equal(r.value.description, 'IndiGo · 2 pax')
  })

  it('flight notes are optional', () => {
    const r = validateDirectBooking(flight({ description: '' }))
    assert.ok(r.ok)
    assert.equal(r.value.fromAirport, 'DEL')
    assert.equal(r.value.toAirport, 'BOM')
  })

  it('normalises airport codes to upper case', () => {
    const r = validateDirectBooking(flight({ fromAirport: 'del', toAirport: 'dxb' }))
    assert.ok(r.ok)
    assert.equal(r.value.fromAirport, 'DEL')
    assert.equal(r.value.toAirport, 'DXB')
  })

  it('service ignores airports', () => {
    const r = validateDirectBooking(service({ fromAirport: 'DEL', toAirport: 'BOM' }))
    assert.ok(r.ok)
    assert.equal(r.value.fromAirport, null)
    assert.equal(r.value.toAirport, null)
  })

  it('rounds amounts to paise', () => {
    const r = validateDirectBooking(flight({ fareAmount: 1000.006, markupAmount: null, serviceFee: null }))
    assert.ok(r.ok)
    assert.equal(r.value.fareAmount, 1000.01)
  })

  it('turns empty dates and enquiry into null', () => {
    const r = validateDirectBooking(flight({ travelStart: '', travelEnd: '', enquiryId: '' }))
    assert.ok(r.ok)
    assert.equal(r.value.travelStart, null)
    assert.equal(r.value.travelEnd, null)
    assert.equal(r.value.enquiryId, null)
  })

  it('accepts same-day start and end', () => {
    assert.ok(validateDirectBooking(flight({ travelStart: '2026-10-12', travelEnd: '2026-10-12' })).ok)
  })
})

describe('validateDirectBooking — rejected', () => {
  it('missing or malformed member', () => {
    assert.match(error(flight({ memberId: '' })), /customer/)
    assert.match(error(flight({ memberId: 'not-a-uuid' })), /customer/)
  })

  it('tour type', () => {
    assert.match(error(flight({ type: 'tour' })), /flight or service/)
  })

  it('service: blank or too-long description', () => {
    assert.match(error(service({ description: '   ' })), /description/)
    assert.match(error(service({ description: 'x'.repeat(501) })), /too long/)
  })

  it('flight: notes too long for the route prefix', () => {
    assert.match(error(flight({ description: 'x'.repeat(489) })), /Notes are too long/)
  })

  it('flight: missing, unknown or same airports', () => {
    assert.match(error(flight({ fromAirport: null })), /From airport/)
    assert.match(error(flight({ toAirport: '' })), /To airport/)
    assert.match(error(flight({ fromAirport: 'XXX' })), /From airport/)
    assert.match(error(flight({ toAirport: 'DEL' })), /same airport/)
  })

  it('flight without a fare, or fare of 0', () => {
    assert.match(error(flight({ fareAmount: null })), /fare/)
    assert.match(error(flight({ fareAmount: 0 })), /fare/)
  })

  it('fare that rounds to 0', () => {
    assert.match(error(flight({ fareAmount: 0.001 })), /fare/)
  })

  it('negative amounts', () => {
    assert.match(error(flight({ markupAmount: -50 })), /negative/)
    assert.match(error(flight({ serviceFee: -1 })), /negative/)
  })

  it('NaN / Infinity amounts', () => {
    assert.match(error(flight({ fareAmount: Number.NaN })), /numbers/)
    assert.match(error(flight({ markupAmount: Number.POSITIVE_INFINITY })), /numbers/)
  })

  it('service with a fare or markup', () => {
    assert.match(error(service({ fareAmount: 1000 })), /single amount/)
    assert.match(error(service({ markupAmount: 100 })), /single amount/)
  })

  it('service without an amount, or 0', () => {
    assert.match(error(service({ serviceFee: null })), /amount/)
    assert.match(error(service({ serviceFee: 0 })), /amount/)
  })

  it('total (incl. GST) above numeric(12,2)', () => {
    // ₹9,60,00,00,000 fare + 5% GST passes ₹9,99,99,99,999.99, the numeric(12,2) ceiling
    assert.match(error(flight({ fareAmount: 9_600_000_000, markupAmount: null, serviceFee: null })), /out of range/)
  })

  it('invalid dates', () => {
    assert.match(error(flight({ travelStart: '2026-02-31' })), /start date/)
    assert.match(error(flight({ travelEnd: '12/10/2026' })), /end date/)
  })

  it('end date before start date', () => {
    assert.match(error(flight({ travelStart: '2026-10-12', travelEnd: '2026-10-10' })), /before the start/)
  })

  it('malformed enquiry id', () => {
    assert.match(error(flight({ enquiryId: 'abc' })), /enquiry/)
  })
})
