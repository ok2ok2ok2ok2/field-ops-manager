// node --test scripts/leave.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leaveHours, quotaDays, summarize, fmtHours, findOverlap, PRESETS } from '../src/lib/leave.js'

test('leaveHours 範例', () => {
  assert.equal(leaveHours('08:30', '17:30'), 8)
  assert.equal(leaveHours('08:30', '12:00'), 3.5)
  assert.equal(leaveHours('13:00', '17:30'), 4.5)
  assert.equal(leaveHours('09:00', '09:10'), 0.5)
  assert.equal(leaveHours('09:00', '09:40'), 1)
  assert.equal(leaveHours('12:00', '13:00'), 0)
  assert.equal(leaveHours('11:30', '13:30'), 1)
  assert.equal(leaveHours('07:00', '09:00'), 0.5)
})

test('leaveHours 無效輸入', () => {
  assert.equal(leaveHours('', '10:00'), 0)
  assert.equal(leaveHours('10:00', ''), 0)
  assert.equal(leaveHours('10:00', '10:00'), 0)
  assert.equal(leaveHours('11:00', '10:00'), 0)
  assert.equal(leaveHours('18:00', '19:00'), 0)
})

test('PRESETS 時數', () => {
  assert.deepEqual(PRESETS.map((p) => leaveHours(p.start, p.end)), [8, 3.5, 4.5])
})

test('quotaDays 沿用到改為止', () => {
  const q = [{ year: 2027, days: 10 }, { year: 2029, days: 14 }]
  assert.equal(quotaDays(q, 2026), null)
  assert.equal(quotaDays(q, 2027), 10)
  assert.equal(quotaDays(q, 2028), 10)
  assert.equal(quotaDays(q, 2029), 14)
  assert.equal(quotaDays(q, 2031), 14)
  assert.equal(quotaDays([], 2027), null)
})

test('summarize 字串時數', () => {
  assert.deepEqual(summarize(10, [{ hours: '8.0' }, { hours: 3.5 }]), { total: 80, used: 11.5, left: 68.5 })
  assert.deepEqual(summarize(0.5, [{ hours: '8' }]), { total: 4, used: 8, left: -4 })
})

test('fmtHours', () => {
  assert.equal(fmtHours(80), '10 天')
  assert.equal(fmtHours(76.5), '9 天 4.5 小時')
  assert.equal(fmtHours(0.5), '0.5 小時')
  assert.equal(fmtHours(0), '0 小時')
  assert.equal(fmtHours(-4), '-4 小時')
  assert.equal(fmtHours(-12), '-1 天 4 小時')
})

test('findOverlap', () => {
  const recs = [{ id: 'a', leave_date: '2027-03-01', start_time: '08:30:00', end_time: '12:00:00' }]
  const mk = (s, e, id = 'b', d = '2027-03-01') => ({ id, leave_date: d, start_time: s, end_time: e })
  assert.equal(findOverlap(recs, mk('11:00', '14:00')), recs[0])
  assert.equal(findOverlap(recs, mk('12:00', '13:00')), undefined)
  assert.equal(findOverlap(recs, mk('07:00', '08:30')), undefined)
  assert.equal(findOverlap(recs, mk('09:00', '10:00', 'a')), undefined)
  assert.equal(findOverlap(recs, mk('09:00', '10:00', 'b', '2027-03-02')), undefined)
  assert.equal(findOverlap(recs, mk('09:00', '10:00', undefined)), recs[0])
})
