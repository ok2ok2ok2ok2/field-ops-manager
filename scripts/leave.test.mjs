// node --test scripts/leave.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leaveHours, quotaHours, summarize, fmtHours, fmtDays, findOverlap, PRESETS,
  lawDays, addMonthsStr, anniversaryPeriod, settleOnLeave, calendarYearHours } from '../src/lib/leave.js'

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

test('quotaHours 只認當年、小時優先、舊資料 days×8、不沿用前一年', () => {
  const q = [{ year: 2026, days: null, total_hours: '69.0' }, { year: 2027, days: 10, total_hours: null }, { year: 2029, days: 14, total_hours: 115.5 }]
  assert.equal(quotaHours(q, 2025), null)
  assert.equal(quotaHours(q, 2026), 69)
  assert.equal(quotaHours(q, 2027), 80)
  assert.equal(quotaHours(q, 2028), null)
  assert.equal(quotaHours(q, 2029), 115.5)
  assert.equal(quotaHours([], 2027), null)
})

test('calendarYearHours 曆年制按比例（使用者實際到職日 2024-07-01）', () => {
  const h = '2024-07-01'
  assert.equal(calendarYearHours(h, 2024), 0)      // 未滿半年
  assert.equal(calendarYearHours(h, 2025), 52)     // 3 天（2025-01～06 整段）+ 7×½ = 6.5 天
  assert.equal(calendarYearHours(h, 2026), 68)     // 7×½ + 10×½ = 8.5 天（公司給的 8.5 天）
  assert.equal(calendarYearHours(h, 2027), 96)     // 10×½ + 14×½ = 12 天
  assert.equal(calendarYearHours(h, 2028), 112)    // 14 天
  assert.equal(calendarYearHours(h, 2029), 116)    // 14×½ + 15×½ = 14.5 天
  assert.equal(calendarYearHours(h, 2030), 120)    // 15 天
  // 月中到職：2024-03-16 → 2027 = 10×(2.5/12) + 14×(9.5/12) = 13.17 天 = 105.33h → 進位 105.5
  assert.equal(calendarYearHours('2024-03-16', 2027), 105.5)
  assert.equal(calendarYearHours('', 2027), null)
  // 1/1 到職：週年年度剛好等於曆年
  assert.equal(calendarYearHours('2020-01-01', 2023), 14 * 8)
})

test('summarize 字串時數', () => {
  assert.deepEqual(summarize(80, [{ hours: '8.0' }, { hours: 3.5 }]), { total: 80, used: 11.5, left: 68.5 })
  assert.deepEqual(summarize('69.0', [{ hours: 61.5 }]), { total: 69, used: 61.5, left: 7.5 })
  assert.deepEqual(summarize(4, [{ hours: '8' }]), { total: 4, used: 8, left: -4 })
})

test('fmtHours', () => {
  assert.equal(fmtHours(80), '80 小時（10 天）')
  assert.equal(fmtHours(69), '69 小時（8 天 5 小時）')
  assert.equal(fmtHours(7.5), '7.5 小時')
  assert.equal(fmtHours(0), '0 小時')
  assert.equal(fmtHours(-12), '-12 小時')
  assert.equal(fmtDays(76.5), '9 天 4.5 小時')
  assert.equal(fmtDays(0.5), '0.5 小時')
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

test('lawDays 勞基法第 38 條級距', () => {
  const t = [[0, 0], [0.4, 0], [0.5, 3], [1, 7], [2, 10], [3, 14], [4, 14], [5, 15], [9, 15],
    [10, 16], [11, 17], [20, 26], [24, 30], [25, 30], [40, 30]]
  for (const [n, d] of t) assert.equal(lawDays(n), d, `滿 ${n} 年`)
})

test('addMonthsStr 月底與閏年', () => {
  assert.equal(addMonthsStr('2024-08-31', 6), '2025-02-28')
  assert.equal(addMonthsStr('2024-02-29', 12), '2025-02-28')
  assert.equal(addMonthsStr('2024-02-29', 48), '2028-02-29')
  assert.equal(addMonthsStr('2025-11-15', 2), '2026-01-15')
})

test('anniversaryPeriod 邊界日', () => {
  const h = '2024-03-15'
  assert.equal(anniversaryPeriod(h, '2024-09-14'), null)
  assert.deepEqual(anniversaryPeriod(h, '2024-09-15'), { start: '2024-09-15', end: '2025-03-15', seniority: 0.5, days: 3 })
  assert.equal(anniversaryPeriod(h, '2025-03-14').days, 3)
  assert.deepEqual(anniversaryPeriod(h, '2025-03-15'), { start: '2025-03-15', end: '2026-03-15', seniority: 1, days: 7 })
  assert.deepEqual(anniversaryPeriod(h, '2027-06-01'), { start: '2027-03-15', end: '2028-03-15', seniority: 3, days: 14 })
  assert.equal(anniversaryPeriod(h, '2034-03-15').days, 16)
  assert.equal(anniversaryPeriod('', '2027-01-01'), null)
})

test('settleOnLeave 只算當期、含離職當天、金額', () => {
  const recs = [
    { leave_date: '2027-03-14', hours: 8 },   // 上一期，不算
    { leave_date: '2027-03-15', hours: 8 },
    { leave_date: '2027-05-01', hours: 3.5 },
    { leave_date: '2027-06-02', hours: 8 },   // 離職日之後，不算
  ]
  const r = settleOnLeave({ hireDate: '2024-03-15', leaveDate: '2027-05-01', records: recs, monthlySalary: 48000 })
  assert.equal(r.period.days, 14)
  assert.equal(r.entitled, 112)
  assert.equal(r.used, 11.5)
  assert.equal(r.unused, 100.5)
  assert.equal(r.amount, 20100)            // 48000/30/8 = 200 元/時
  assert.equal(settleOnLeave({ hireDate: '2024-03-15', leaveDate: '2027-05-01', records: recs }).amount, null)
  const over = settleOnLeave({ hireDate: '2026-06-01', leaveDate: '2027-01-10', records: [{ leave_date: '2027-01-05', hours: 32 }] })
  assert.deepEqual([over.entitled, over.unused, over.over], [24, 0, 8])
  assert.equal(settleOnLeave({ hireDate: '2026-12-01', leaveDate: '2027-01-10', records: [] }).period, null)
})
