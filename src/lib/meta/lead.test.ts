// Meta lead helper tests — pure functions only, no network or Supabase.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  verifySignature,
  parseLeadgenRefs,
  mapGraphLead,
  isTemporaryGraphError,
} from './lead.ts'
import { parseBudget, parsePax } from '../lead-import.ts'

const SECRET = 'test-app-secret'
const sign = (body: string, secret = SECRET) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('verifySignature', () => {
  const body = '{"object":"page","entry":[]}'

  it('accepts a correct signature', () => {
    assert.equal(verifySignature(body, sign(body), SECRET), true)
  })
  it('rejects a signature made with another secret', () => {
    assert.equal(verifySignature(body, sign(body, 'other'), SECRET), false)
  })
  it('rejects a tampered body', () => {
    assert.equal(verifySignature(body + ' ', sign(body), SECRET), false)
  })
  it('rejects missing, malformed and truncated headers', () => {
    assert.equal(verifySignature(body, null, SECRET), false)
    assert.equal(verifySignature(body, 'sha1=abc', SECRET), false)
    assert.equal(verifySignature(body, 'sha256=zz', SECRET), false)
    assert.equal(verifySignature(body, sign(body).slice(0, 20), SECRET), false)
  })
  it('fails closed when the secret is empty', () => {
    assert.equal(verifySignature(body, sign(body, ''), ''), false)
  })
})

describe('parseLeadgenRefs', () => {
  const change = (id: unknown, field = 'leadgen') => ({
    field,
    value: { leadgen_id: id, page_id: '111', form_id: '222', ad_id: '333', created_time: 1727150000 },
  })

  it('extracts leadgen changes across entries', () => {
    const refs = parseLeadgenRefs({
      object: 'page',
      entry: [{ changes: [change('1001')] }, { changes: [change('1002'), change('9', 'feed')] }],
    })
    assert.deepEqual(refs.map((r) => r.leadgenId), ['1001', '1002'])
    assert.equal(refs[0]!.formId, '222')
    assert.equal(refs[0]!.createdTime, 1727150000)
  })
  it('dedupes the same leadgen id within one delivery', () => {
    const refs = parseLeadgenRefs({ object: 'page', entry: [{ changes: [change('5'), change('5')] }] })
    assert.equal(refs.length, 1)
  })
  it('ignores non-page objects, junk and non-numeric ids', () => {
    assert.deepEqual(parseLeadgenRefs({ object: 'user', entry: [{ changes: [change('1')] }] }), [])
    assert.deepEqual(parseLeadgenRefs(null), [])
    assert.deepEqual(parseLeadgenRefs('x'), [])
    assert.deepEqual(parseLeadgenRefs({ object: 'page', entry: [{ changes: [change('../me')] }] }), [])
  })
  it('accepts numeric leadgen ids', () => {
    assert.equal(parseLeadgenRefs({ object: 'page', entry: [{ changes: [change(1234)] }] })[0]!.leadgenId, '1234')
  })
})

describe('parseBudget / parsePax', () => {
  it('parses plain amounts, rejects ranges', () => {
    assert.equal(parseBudget('₹75,000'), 75000)
    assert.equal(parseBudget('1,20,000'), 120000)
    assert.equal(parseBudget('Rs. 50000'), 50000)
    assert.equal(parseBudget('50k-1L'), null)
    assert.equal(parseBudget('₹50,000 - ₹1,00,000'), null)
    assert.equal(parseBudget('0'), null)
  })
  it('parses a single count in 1..99', () => {
    assert.equal(parsePax('2'), 2)
    assert.equal(parsePax('4 people'), 4)
    assert.equal(parsePax('2-4'), null)
    assert.equal(parsePax('0'), null)
    assert.equal(parsePax('150'), null)
  })
})

describe('mapGraphLead', () => {
  it('maps standard fields, custom questions and ad meta', () => {
    const m = mapGraphLead({
      id: '1001',
      created_time: '2026-09-24T10:00:00+0000',
      campaign_name: 'Bali Oct',
      ad_id: '333',
      form_id: '222',
      platform: 'ig',
      field_data: [
        { name: 'full_name', values: ['Asha Rao'] },
        { name: 'phone_number', values: ['+919812345678'] },
        { name: 'email', values: ['asha@example.com'] },
        { name: 'which_destination_are_you_interested_in?', values: ['Bali'] },
        { name: 'number_of_travellers', values: ['3'] },
        { name: 'budget_per_person', values: ['50k-1L'] },
        { name: 'when_do_you_want_to_travel?', values: ['October'] },
        { name: 'when_would_you_like_us_to_call?', values: ['evening_(5_pm_–_8_pm)'] },
      ],
    })
    assert.equal(m.name, 'Asha Rao')
    assert.equal(m.phone, '+919812345678')
    assert.equal(m.email, 'asha@example.com')
    assert.equal(m.destination, 'Bali')
    assert.equal(m.pax, 3)
    assert.equal(m.budget, null)
    assert.match(m.note!, /budget per person: 50k-1L/)
    assert.match(m.note!, /when do you want to travel: October/)
    assert.equal(m.meta.campaign_name, 'Bali Oct')
    assert.equal(m.meta.platform, 'ig')
    assert.equal(m.meta.leadgen_source, 'webhook')
    assert.equal(m.meta.call_slot, 'evening_(5_pm_–_8_pm)')
    assert.doesNotMatch(m.note!, /call/)
  })
  it('falls back to first + last name and tolerates empty field_data', () => {
    const m = mapGraphLead({
      id: '1',
      field_data: [{ name: 'first_name', values: ['Ravi'] }, { name: 'last_name', values: ['K'] }],
    })
    assert.equal(m.name, 'Ravi K')
    assert.equal(mapGraphLead({ id: '2' }).name, null)
  })
  it('clips oversized values', () => {
    const m = mapGraphLead({ id: '3', field_data: [{ name: 'full_name', values: ['x'.repeat(500)] }] })
    assert.equal(m.name!.length, 120)
  })
})

it('isTemporaryGraphError: retry on 5xx / 429 / expired token only', () => {
  assert.equal(isTemporaryGraphError(503), true)
  assert.equal(isTemporaryGraphError(429), true)
  assert.equal(isTemporaryGraphError(400, 190), true)   // expired page token
  assert.equal(isTemporaryGraphError(401), true)
  assert.equal(isTemporaryGraphError(400, 100), false)  // bad leadgen id
  assert.equal(isTemporaryGraphError(404), false)
})
