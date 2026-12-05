import { it } from 'node:test'
import assert from 'node:assert/strict'
import { allocateToMilestones, formatPaise, milestoneStatus, reminderLink } from './format.ts'

it('milestoneStatus', () => {
  const today = '2026-09-29'
  assert.equal(milestoneStatus(100, 100, '2026-01-01', today), 'Paid')
  assert.equal(milestoneStatus(100, 50, '2026-09-28', today), 'Overdue')
  assert.equal(milestoneStatus(100, 50, today, today), 'Part-paid')
  assert.equal(milestoneStatus(100, 0, null, today), 'Upcoming')
})

it('allocateToMilestones fills in order', () => {
  assert.deepEqual(allocateToMilestones([500, 1000], 0), [0, 0])
  assert.deepEqual(allocateToMilestones([500, 1000], 300), [300, 0])
  assert.deepEqual(allocateToMilestones([500, 1000], 700), [500, 200])
  assert.deepEqual(allocateToMilestones([500, 1000], 1500), [500, 1000])
  assert.deepEqual(allocateToMilestones([], 500), [])
})

it('formatPaise keeps paise only when present', () => {
  assert.equal(formatPaise(462.5), '₹462.50')
  assert.equal(formatPaise(21425), '₹21,425')
  assert.equal(formatPaise(100000.1), '₹1,00,000.10')
})

it('reminderLink: due vs overdue wording, amount with paise, phone digits', () => {
  const base = { name: 'Asha Verma', phone: '+91 98100 12345', bookingNo: 'TTB-25000004', label: 'Balance', amount: 16252.5, today: '2026-10-06' }
  const due = decodeURIComponent(reminderLink({ ...base, dueDate: '2026-10-08' }))
  assert.ok(due.startsWith('https://wa.me/919810012345?text=Hi Asha, '))
  assert.ok(due.includes('balance payment of ₹16,252.50 for booking TTB-25000004 is due on 08 Oct 2026.'))
  const late = decodeURIComponent(reminderLink({ ...base, dueDate: '2026-10-01' }))
  assert.ok(late.includes('was due on 01 Oct 2026.'))
  const bare = reminderLink({ ...base, name: null, phone: null, dueDate: null })
  assert.ok(bare.startsWith('https://wa.me/?text=Hi%2C'))
})
