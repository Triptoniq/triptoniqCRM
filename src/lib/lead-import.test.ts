import { it } from 'node:test'
import assert from 'node:assert/strict'
import { buildPayload, defaultTarget, destinationFromFilename, prettyAnswer, sheetStatus } from './lead-import.ts'

it('the Phuket & Krabi sheet maps every filled column and keeps the answers', () => {
  const headers = ['Column 1', "the_trip_cost's_₹1,03,500_per_person._is_this_within_your_budget?", 'who_will_be_travelling?',
    'when_would_you_like_us_to_call?', 'full_name', 'phone_number', 'email', 'city', 'Status', 'Comment', 'FIT/GIT', 'Column 2']
  const rows = [
    ['10/4/26', 'yes', 'me_and_my_partner', 'morning_(10_am_–_1_pm)', 'Vijay Aggarwal', 'p:+919911400009', 'v@x.com', 'Gurugram', 'Cancel', 'Plan dropped', 'FIT', ''],
    ['', 'yes', 'just_me', 'evening', 'Praveen', '919871010999', '', 'Delhi', 'CNA', '', '', ''],
  ]
  const mapping = Object.fromEntries(headers.map((h, i) => [h, defaultTarget(h, rows.find((r) => r[i])?.[i] ?? '')]))
  assert.deepEqual(Object.values(mapping), ['lead_date', 'within_budget', 'travelling_with', 'meta', 'name', 'phone', 'email', 'meta', 'status', 'comment', 'meta', 'skip'])

  const [a, b] = buildPayload(headers, rows, mapping, 'Phuket & Krabi')
  assert.equal(a!.phone, '+919911400009')
  assert.equal(a!.budget, null)
  assert.equal(a!.destination, 'Phuket & Krabi')
  assert.equal(a!.status, 'lost')
  assert.equal(a!.comment, 'Plan dropped')
  assert.deepEqual(a!.meta, {
    lead_date: '10/4/26', within_budget: 'Yes', travelling_with: 'Me and my partner',
    'when_would_you_like_us_to_call?': 'morning_(10_am_–_1_pm)', city: 'Gurugram', 'fit/git': 'FIT',
  })
  assert.equal(b!.status, 'contacted')
  assert.equal(b!.comment, null)
})

it('destination comes from the last " - " part of the file name, month dropped', () => {
  assert.equal(destinationFromFilename('Internal Sheet- Meta Leads - Phuket & Krabi Oct.csv'), 'Phuket & Krabi')
  assert.equal(destinationFromFilename('Leads - Bali September 2026.csv'), 'Bali')
  assert.equal(destinationFromFilename('Leads - Dubai.csv'), 'Dubai')
  assert.equal(destinationFromFilename('meta_leads.csv'), '')
})

it('sheet status words map to CRM stages', () => {
  assert.equal(sheetStatus('Cancel'), 'lost')
  for (const s of ['CNA', 'Ghosted', 'In connect ', 'Postponed']) assert.equal(sheetStatus(s), 'contacted')
  assert.equal(sheetStatus('Pipeline'), 'quoted')
  assert.equal(sheetStatus(''), null)
  assert.equal(sheetStatus('Booked?'), null)
})

it('form answers read as words', () => {
  assert.equal(prettyAnswer('me_and_my_partner'), 'Me and my partner')
  assert.equal(prettyAnswer('yes'), 'Yes')
})

it('spaced headers map; ranges and words in pax/budget go to the note, not a joined number', () => {
  const headers = ['Full Name', 'Phone Number', 'how_many_travellers?', 'Budget']
  const mapping = Object.fromEntries(headers.map((h) => [h, defaultTarget(h, 'x')]))
  assert.deepEqual(Object.values(mapping), ['name', 'phone', 'pax', 'budget'])

  const [a, b] = buildPayload(headers, [
    ['Asha', '9811111111', '2 adults 1 child', '₹50,000 - ₹1,00,000'],
    ['Ravi', '9822222222', '4 people', '₹75,000'],
  ], mapping, '')
  assert.equal(a!.name, 'Asha')
  assert.equal(a!.pax, null)
  assert.equal(a!.budget, null)
  assert.equal(a!.note, 'how many travellers?: 2 adults 1 child · Budget: ₹50,000 - ₹1,00,000')
  assert.equal(b!.pax, 4)
  assert.equal(b!.budget, 75000)
  assert.equal(b!.note, null)
})
