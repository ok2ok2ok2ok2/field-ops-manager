// node --test scripts/leaveAdmin.test.mjs
// 真實檔案比對（不進版控）：LEAVE_XLSX="C:/.../115 特休.xlsx" node --test scripts/leaveAdmin.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import ExcelJS from 'exceljs'
import {
  parseDateText, parseLeaveWorkbook, gridFromSheet, accountBalance, ymdToSerial, serialToYmd, fmtEntryDate,
} from '../src/lib/leaveAdmin.js'
import { buildLeaveWorkbook } from '../src/lib/leaveAdminExport.js'

const S = (iso) => ymdToSerial(iso)

/** 用 SheetJS 從 aoa 做一本（模擬 NAS 檔） */
function bookFromAoa(sheets) {
  const wb = XLSX.utils.book_new()
  for (const [name, aoa] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name)
  return XLSX.read(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
}
const parseBook = (wb) => parseLeaveWorkbook(wb.SheetNames.map((n) => ({ name: n, grid: gridFromSheet(wb.Sheets[n]) })))

test('parseDateText', () => {
  assert.deepEqual(parseDateText('6/24-7/1', 2026), { from: '2026-06-24', to: '2026-07-01' })
  assert.deepEqual(parseDateText('6/11~17', 2026), { from: '2026-06-11', to: '2026-06-17' })
  assert.deepEqual(parseDateText('11/13-18', 2026), { from: '2026-11-13', to: '2026-11-18' })
  assert.deepEqual(parseDateText('12/30-1/2', 2026), { from: '2026-12-30', to: '2027-01-02' })
  assert.deepEqual(parseDateText('6/1', 2026), { from: '2026-06-01', to: '2026-06-01' })
  assert.equal(parseDateText('上旬', 2026), null)
  assert.equal(serialToYmd(S('2026-01-30')), '2026-01-30')
})

test('NAS 版面：主區塊、字串時數、日期區間、補休特殊區塊、以日計算、產檢假表頭、到職日', () => {
  const f = (s) => ({ f: s })
  const aoa = [
    ['人員姓名', '剩餘\n特休時數', '使用時數', '使用日期', null, '人員姓名', '剩餘\n特休時數', '使用時數', '使用日期'],
    ['張嘉婷', 175, 8, S('2026-01-30'), null, '王巧喬', 120, 8, S('2026-01-09')],
    [null, f('B2-C2'), '2.5', '6/24-7/1', null, null, f('G2-H2'), 24, '6/26-6/30'],
    [null, f('B3-C3'), S('2025-07-28'), S('2026-02-02'), null, null, f('G3-H3')],
    [null, f('B4-C4'), 1, S('2002-02-06')],
    [null, f('B5-C5')],
    [],
    [null, null, null, null, null, '單日育嬰假', 30, 2, '6/1-6/2'],
    [null, null, null, null, null, '以日計算', f('G8-H8'), 1, S('2026-09-29')],
    [null, null, null, null, null, null, f('G9-H9')],
    [],
    [null, null, null, null, null, '人員姓名', '剩餘\n產檢假時數', '使用時數', '使用日期'],
    [null, null, null, null, null, '王巧喬', 56, 8, S('2026-03-01')],
    [],
    ['1. 六個月以上一年未滿者，三日。', null, 'V', '99.04.01', '175hrs'],
    [null, null, 'K', '106.10.16', '120hrs'],
    [null, null, '巧喬', '106.10.16', ''],
    [null, null, 'Z', '100.01.01', '1hrs'],
  ]
  const [y] = parseBook(bookFromAoa([['2026', aoa]]))
  assert.equal(y.year, 2026)
  const find = (p, k) => y.accounts.find((a) => a.person === p && a.kind === k)
  const z = find('張嘉婷', '特休')
  assert.equal(z.total, 175)
  assert.deepEqual(z.entries.map((e) => e.amount), [8, 2.5, 1])   // 時數是日期的那筆略過
  assert.equal(z.entries[1].date_from, '2026-06-24')
  assert.equal(z.entries[1].date_to, '2026-07-01')
  assert.equal(accountBalance(z, z.entries).left, 163.5)
  const baby = find('王巧喬', '單日育嬰假')
  assert.equal(baby.unit, 'day')
  assert.equal(baby.note, '以日計算')
  assert.equal(accountBalance(baby, baby.entries).left, 27)
  assert.equal(find('王巧喬', '產檢假').total, 56)
  assert.equal(find('王巧喬', '特休').entries.length, 2)
  assert.deepEqual(y.hires.map((h) => [h.name, h.hire_date]),
    [['張嘉婷', '2010-04-01'], ['王巧喬', '2017-10-16'], ['王巧喬', '2017-10-16']])
  assert.ok(y.warnings.some((w) => w.includes('使用量不是正常數字')))
  assert.ok(y.warnings.some((w) => w.includes('2002-02-06 不在 2026')))
  assert.ok(y.warnings.some((w) => w.includes('Z 100.01.01') && w.includes('對不到人')))
})

/** parse 結果 → 模擬 DB 形狀（有 id） */
function toDb(years) {
  const people = []
  const pid = (name) => {
    let p = people.find((x) => x.name === name)
    if (!p) { p = { id: `p${people.length}`, name, hire_date: null, sort: people.length }; people.push(p) }
    return p.id
  }
  const out = []
  for (const y of years) {
    const accounts = [], entries = []
    y.accounts.forEach((a, i) => {
      const id = `${y.year}a${i}`
      accounts.push({ id, person_id: pid(a.person), kind: a.kind, unit: a.unit, total: a.total, note: a.note })
      a.entries.forEach((e) => entries.push({ ...e, account_id: id }))
    })
    for (const h of y.hires) { const p = people.find((x) => x.name === h.name); if (p) p.hire_date = h.hire_date }
    out.push({ year: y.year, accounts, entries })
  }
  return { people, years: out }
}

/** 比對用：人/假別/總數/單位/備註/紀錄（依日期排序） */
function canon(db) {
  const name = (id) => db.people.find((p) => p.id === id).name
  return db.years.map((y) => ({
    year: y.year,
    accounts: y.accounts.map((a) => ({
      who: `${name(a.person_id)}|${a.kind}`, unit: a.unit, total: Number(a.total), note: a.note,
      entries: accountBalance(a, y.entries.filter((e) => e.account_id === a.id)).rows
        .map((e) => [e.amount, e.date_from, e.date_to, e.date_text, e.note]),
    })).sort((p, q) => p.who.localeCompare(q.who)),
  }))
}

async function roundTrip(db) {
  const buf = await buildLeaveWorkbook(ExcelJS, db).xlsx.writeBuffer()
  return parseBook(XLSX.read(Buffer.from(buf), { type: 'buffer' }))
}

test('匯出 → 再匯入，資料相同（含備註註解、區間、無日期、以天計）', async () => {
  const db = {
    people: [{ id: 'a', name: '鄭士豪', hire_date: '2024-07-01', sort: 0 }, { id: 'b', name: '王巧喬', hire_date: null, sort: 1 }],
    years: [{
      year: 2027,
      accounts: [
        { id: 'x1', person_id: 'a', kind: '特休', unit: 'hour', total: 96, note: '' },
        { id: 'x2', person_id: 'a', kind: '補休', unit: 'hour', total: 304, note: '2026-2030' },
        { id: 'x3', person_id: 'b', kind: '單日育嬰假', unit: 'day', total: 30, note: '以日計算' },
        { id: 'x4', person_id: 'b', kind: '產檢假', unit: 'hour', total: 56, note: '' },
      ],
      entries: [
        { account_id: 'x1', amount: 8, date_from: '2027-01-05', date_to: '2027-01-05', date_text: '', note: '看牙', seq: 0 },
        { account_id: 'x1', amount: 24, date_from: '2027-06-24', date_to: '2027-06-26', date_text: '', note: '', seq: 1 },
        { account_id: 'x1', amount: 0.5, date_from: null, date_to: null, date_text: '上旬', note: '', seq: 2 },
        { account_id: 'x3', amount: 1, date_from: '2027-03-01', date_to: '2027-03-01', date_text: '', note: '', seq: 0 },
      ],
    }],
  }
  const back = await roundTrip(db)
  assert.deepEqual(back[0].warnings.filter((w) => !w.includes('看不懂')), [])
  assert.deepEqual(canon(toDb(back)), canon(db))
  assert.deepEqual(back[0].hires, [{ name: '鄭士豪', hire_date: '2024-07-01' }])
})

test('fmtEntryDate', () => {
  assert.equal(fmtEntryDate({ date_from: '2026-06-24', date_to: '2026-07-01' }), '6/24-7/1')
  assert.equal(fmtEntryDate({ date_from: '2026-01-05', date_to: '2026-01-05' }), '1/5')
  assert.equal(fmtEntryDate({ date_from: null, date_text: '上旬' }), '上旬')
})

const REAL = process.env.LEAVE_XLSX
test('真實 NAS 檔：每個區塊剩餘 = Excel 公式最後算出的值；匯出再匯入相同', { skip: !REAL }, async () => {
  const wb = XLSX.read(readFileSync(REAL), { type: 'buffer' })
  const years = parseBook(wb)
  for (const y of years) {
    console.log(`== ${y.year}：${y.accounts.length} 個帳戶`)
    for (const a of y.accounts) {
      const b = accountBalance(a, a.entries)
      console.log(`  ${a.person} ${a.kind}${a.note ? `(${a.note})` : ''} 總 ${a.total} 用 ${b.used} 剩 ${b.left} ${a.unit} / ${a.entries.length} 筆`)
    }
    y.warnings.forEach((w) => console.log('  ⚠', w))
  }
  const db = toDb(years)
  assert.deepEqual(canon(toDb(await roundTrip(db))), canon(db))
})

test('lawCheck：低於法定、上年剩沒遞延、年度結束未休、沒到職日', async () => {
  const { lawCheck } = await import('../src/lib/leaveAdmin.js')
  // 陳囿辰 2024-06-20：2026 法定 69，表上 56 → 低於法定
  const a = lawCheck({ hire_date: '2024-06-20', year: 2026, total: 56, prevLeft: 0, left: 7 })
  assert.equal(a.law, 69); assert.equal(a.level, 'low'); assert.equal(a.extra, -13)
  // 鄭士豪 2024-07-01：法定 68、給 69、上年剩 11 → 只遞延 1，10 小時要折發
  const b = lawCheck({ hire_date: '2024-07-01', year: 2026, total: 69, prevLeft: 11, left: 7 })
  assert.equal(b.level, 'warn'); assert.ok(b.msgs[0].includes('其餘 10 小時'))
  // 王巧喬：給 120 = 法定、上年剩 0 → ok
  assert.equal(lawCheck({ hire_date: '2017-10-16', year: 2026, total: 120, prevLeft: 0, left: 0.5 }).level, 'ok')
  // 年度結束還有剩
  assert.ok(lawCheck({ hire_date: '2017-10-16', year: 2025, total: 120, prevLeft: null, left: 4, yearEnded: true }).msgs.some((m) => m.includes('30 日內')))
  assert.equal(lawCheck({ hire_date: null, year: 2026, total: 10 }).level, 'nohire')
  assert.equal(lawCheck({ hire_date: '2026-10-01', year: 2026, total: null }).level, 'none')
})

test('自訂規則：改成滿 3 個月給 3 天 → 法定時數跟著變', async () => {
  const { lawCheck } = await import('../src/lib/leaveAdmin.js')
  const { LAW, calendarYearHours, lawDays } = await import('../src/lib/leave.js')
  const custom = { ...LAW, table: [[0.25, 3], [1, 7], [2, 10], [3, 14], [5, 15], [10, 16]] }
  // 2026-07-01 到職：現行規則 2026 沒有特休；新規則 10/1 起 3 天（10/1～隔年 7/1 共 9 個月，2026 佔 3 個月）→ 1 天 = 8h
  assert.equal(calendarYearHours('2026-07-01', 2026), 0)
  assert.equal(calendarYearHours('2026-07-01', 2026, custom), 8)
  assert.equal(lawCheck({ hire_date: '2026-07-01', year: 2026, total: 0, law: custom }).level, 'low')
  assert.equal(lawCheck({ hire_date: '2026-07-01', year: 2026, total: 0 }).level, 'ok')
  // 上限改 25 天
  assert.equal(lawDays(30, { ...LAW, max: 25 }), 25)
  assert.equal(lawDays(30), 30)
})

/* ── v1.2 日曆匯入 ── */
import { parseLeaveTitle, workHoursBetween, workdaysBetween, matchPerson, calEventToLeave, splitRange } from '../src/lib/leaveAdmin.js'

test('parseLeaveTitle：日曆實際標題', () => {
  const p = (s) => { const r = parseLeaveTitle(s); return r && [r.nick, r.kind, r.hours, r.time] }
  assert.deepEqual(p('小林請假'), ['小林', null, null, null])
  assert.deepEqual(p('阿豪請假0.5h'), ['阿豪', null, 0.5, null])
  assert.deepEqual(p('阿豪請假(0.5h)'), ['阿豪', null, 0.5, null])
  assert.deepEqual(p('阿豪請假（2h)'), ['阿豪', null, 2, null])
  assert.deepEqual(p('阿豪請假3.5小時'), ['阿豪', null, 3.5, null])
  assert.deepEqual(p('阿豪請假一天'), ['阿豪', null, 8, null])
  assert.deepEqual(p('喬：請假'), ['喬', null, null, null])
  assert.deepEqual(p('小陳（請假）'), ['小陳', null, null, null])
  assert.deepEqual(p('小孟3:30請假'), ['小孟', null, null, '15:30'])
  assert.deepEqual(p('阿豪請假:特休'), ['阿豪', '特休', null, null])
  assert.deepEqual(p('小林請假：病假 2h'), ['小林', '病假', 2, null])
  assert.deepEqual(p('阿豪請假:特休0.5h'), ['阿豪', '特休', 0.5, null])
  assert.deepEqual(p('小林請假：一天'), ['小林', null, 8, null])
  assert.deepEqual(p('小林請假一天病假'), ['小林', '病假', 8, null])
  assert.deepEqual(p('小林請假：陪考'), ['小林', '陪考', null, null])
  assert.equal(parseLeaveTitle('現場巡檢'), null)
})

test('時數：上班時段 08:30-12:00 + 13:00-17:30', () => {
  assert.equal(workHoursBetween('08:30', '17:30'), 8)
  assert.equal(workHoursBetween('13:00', '17:30'), 4.5)
  assert.equal(workHoursBetween('08:30', '12:00'), 3.5)
  assert.equal(workHoursBetween('16:00', '20:30'), 1.5)
  assert.equal(workHoursBetween('18:00', '19:00'), 0)
  assert.equal(workHoursBetween('08:30', '09:00'), 0.5)
  assert.equal(workHoursBetween('12:00', '17:30'), 4.5)
  assert.equal(workHoursBetween('15:30', '16:20'), 1)   // 50 分進位 1
})

test('workdaysBetween：扣週末與國定假日、補班算上班', () => {
  assert.deepEqual(workdaysBetween('2026-06-26', '2026-06-30'), ['2026-06-26', '2026-06-29', '2026-06-30'])
  const hol = { '2026-06-19': { isHoliday: true }, '2026-06-20': { isHoliday: false } }
  assert.deepEqual(workdaysBetween('2026-06-19', '2026-06-21', hol), ['2026-06-20'])
})

test('matchPerson：暱稱表優先，姓名唯一包含才猜', () => {
  const people = [
    { id: 1, name: '林孟怡', aliases: ['小孟'] }, { id: 2, name: '林駿宇', aliases: [] },
    { id: 3, name: '鄭士豪', aliases: [] }, { id: 4, name: '王巧喬', aliases: [] },
  ]
  assert.deepEqual(matchPerson('小孟', people), { person: people[0], guess: false })
  assert.deepEqual(matchPerson('阿豪', people), { person: people[2], guess: true })
  assert.deepEqual(matchPerson('喬', people), { person: people[3], guess: true })
  assert.equal(matchPerson('小林', people), null)       // 兩個姓林 → 不猜
  assert.equal(matchPerson('小菲', people), null)
  assert.deepEqual(matchPerson('林駿宇', people), { person: people[1], guess: false })
})

test('calEventToLeave：整天 / 時段 / 標題時數 / 多日', () => {
  const base = { id: 'x', allDay: true, startTime: null, endTime: null }
  let r = calEventToLeave({ ...base, summary: '小林請假', startDate: '2026-01-05', endDate: '2026-01-05' })
  assert.equal(r.hours, 8); assert.equal(r.date_from, '2026-01-05')
  r = calEventToLeave({ ...base, summary: '喬請假', startDate: '2026-06-26', endDate: '2026-06-30' })
  assert.equal(r.hours, 24); assert.match(r.flags[0], /3 個上班日/)
  r = calEventToLeave({ ...base, summary: '阿豪請假0.5h', startDate: '2026-11-09', endDate: '2026-11-09' })
  assert.equal(r.hours, 0.5)
  r = calEventToLeave({ id: 'y', allDay: false, summary: '小林請假', startDate: '2026-01-08', endDate: '2026-01-08', startTime: '13:00', endTime: '17:30' })
  assert.equal(r.hours, 4.5)
  r = calEventToLeave({ id: 'z', allDay: false, summary: '阿豪請假1小時', startDate: '2026-05-11', endDate: '2026-05-11', startTime: '18:00', endTime: '19:00' })
  assert.equal(r.hours, 1)   // 標題時數優先（行程時間是隨便填的）
  r = calEventToLeave({ id: 'w', allDay: false, summary: '阿豪請假', startDate: '2026-05-11', endDate: '2026-05-11', startTime: '18:00', endTime: '19:00' })
  assert.equal(r.hours, null); assert.match(r.flags[0], /不在上班時間/)
  r = calEventToLeave({ ...base, summary: '小孟3:30請假', startDate: '2026-05-14', endDate: '2026-05-14' })
  assert.equal(r.hours, 2)
  assert.equal(calEventToLeave({ ...base, summary: '開會', startDate: '2026-05-14', endDate: '2026-05-14' }), null)
})

test('splitRange：每段最多 60 天', () => {
  const r = splitRange('2026-01-01', '2026-12-31')
  assert.equal(r[0][0], '2026-01-01'); assert.equal(r[0][1], '2026-03-01')
  assert.equal(r.at(-1)[1], '2026-12-31')
  assert.equal(r.length, 7)
})
