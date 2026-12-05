import { it } from 'node:test'
import assert from 'node:assert/strict'
import { dayDate, itineraryDayCount, passportWarning, taskWhatsAppLink, tripDays } from './format.ts'

it('trip length and day dates', () => {
  assert.equal(tripDays('2026-12-10', '2026-12-15'), 6)
  assert.equal(tripDays(null, '2026-12-15'), null)
  assert.equal(dayDate('2026-12-30', 3), '01 Jan') // crosses the year
  assert.equal(itineraryDayCount(null, []), 1)
  assert.equal(itineraryDayCount(6, [{ day_no: 2 }]), 6)
  assert.equal(itineraryDayCount(3, [{ day_no: 5 }]), 5) // dates shortened after planning
})

it('passport validity against the trip end', () => {
  const today = '2026-10-06'
  assert.equal(passportWarning(null, '2026-12-15', today), 'missing')
  assert.equal(passportWarning('2026-12-01', '2026-12-15', today), 'expires-before-return') // valid today, not on return
  assert.equal(passportWarning('2026-01-01', '2026-12-15', today), 'expired') // already expired
  assert.equal(passportWarning('2027-06-14', '2026-12-15', today), 'under-6-months')
  assert.equal(passportWarning('2027-06-15', '2026-12-15', today), null)
  assert.equal(passportWarning('2026-10-01', null, today), 'expired') // undated trip: vs today
})

it('taskWhatsAppLink fills the placeholders and targets the customer', () => {
  const tpl = 'Hi {first_name}, {trip} starts {date}. {first_name}!'
  const link = taskWhatsAppLink(tpl, { name: 'Asha Rao', phone: '+91 98100 12345' }, { name: 'Goa Getaway', start_date: '2026-12-05' })
  assert.equal(link, 'https://wa.me/919810012345?text=' + encodeURIComponent('Hi Asha, Goa Getaway starts 5 Dec. Asha!'))
  const bare = taskWhatsAppLink(tpl, { name: null, phone: null }, { name: 'X', start_date: null })
  assert.equal(bare, 'https://wa.me/?text=' + encodeURIComponent('Hi there, X starts your travel date. there!'))
})
