import { it } from 'node:test'
import assert from 'node:assert/strict'
import { matchesSearch } from './lead-search.ts'

const lead = {
  name: 'Mamta  Agarwal ',
  destination_interest: 'Kerala',
  phone: '9953853153',
  email: 'mamta@example.com',
  enquiry_no: 'ENQ-25001315',
  meta: { 'Enquiry No': 'ENQ-2500015' },
}

it('matchesSearch: name, destination, email, both lead numbers', () => {
  for (const q of ['mamta agarwal', 'MAMTA', 'kerala', 'mamta@example', 'enq-25001315', 'ENQ-2500015', ''])
    assert.equal(matchesSearch(lead, q), true, q)
  assert.equal(matchesSearch(lead, 'goa'), false)
})

it('matchesSearch: phone however it is typed', () => {
  for (const q of ['9953853153', '+91 99538 53153', '099538-53153', '53153', '919953853153'])
    assert.equal(matchesSearch(lead, q), true, q)
  assert.equal(matchesSearch(lead, '12345'), false)
  assert.equal(matchesSearch(lead, '995'), false) // too short to mean a phone
})
