/**
 * 特休紀錄 — 純函式（不碰 supabase）
 * 版本: v1.5
 * 日期: 2026-12-11
 * 檔案: src/lib/leave.js
 *
 * v1.5：法定天數改查 LAW 表；lawDays/anniversaryPeriod/calendarYearHours 可傳自訂 law（特休管理頁可在網頁上改規則），
 *       未滿一年的門檻（現行滿半年）也照表算，不再寫死 6 個月
 * v1.4：沒填總數的年度依到職日自動算（曆年制按比例，calendarYearHours）；quotaHours 不再沿用前一年
 * v1.3：每年特休總數改用小時（公司按小時算，遞延時數直接加進去）；fmtHours 以小時為主
 * v1.2：START_YEAR 2027 → 2026，離職當期跨到 2026 時才補得進去
 * v1.1：離職試算 —— 勞基法第 38 條週年制（lawDays / anniversaryPeriod / settleOnLeave）
 * 時數規則：起訖夾在 08:30–17:30、扣午休 12:00–13:00、無條件進位到 0.5 小時。
 * node --test：scripts/leave.test.mjs
 */

export const HOURS_PER_DAY = 8
export const START_YEAR = 2026   // 可輸入請假的最早年份（12-07 開放 2026 補登下半年）

export const PRESETS = [
  { label: '全天', start: '08:30', end: '17:30' },
  { label: '上午', start: '08:30', end: '12:00' },
  { label: '下午', start: '13:00', end: '17:30' },
]

const DAY_START = 8 * 60 + 30
const DAY_END = 17 * 60 + 30
const NOON_START = 12 * 60
const NOON_END = 13 * 60

function toMin(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** 'HH:mm' 起訖 → 請假小時（進位到 0.5）。無效回 0。 */
export function leaveHours(start, end) {
  const s0 = toMin(start)
  const e0 = toMin(end)
  if (s0 === null || e0 === null || e0 <= s0) return 0
  const s = Math.max(s0, DAY_START)
  const e = Math.min(e0, DAY_END)
  if (e <= s) return 0
  const overlap = Math.max(0, Math.min(e, NOON_END) - Math.max(s, NOON_START))
  const mins = e - s - overlap
  if (mins <= 0) return 0
  return Math.ceil(mins / 30) / 2
}

/** 該年手動填的總時數（舊資料只有 days 就 ×8）；沒填回 null。
 *  不沿用前一年：總數常含遞延（例 2026=69h），帶到下一年就錯了；沒填的年度改由 calendarYearHours 自動算。 */
export function quotaHours(quotas, year) {
  const best = (quotas || []).find((q) => Number(q.year) === Number(year))
  if (!best) return null
  return best.total_hours != null ? Number(best.total_hours) : Number(best.days) * HOURS_PER_DAY
}

/** 單位：小時 */
export function summarize(totalHours, records) {
  const total = Number(totalHours)
  const used = (records || []).reduce((s, r) => s + Number(r.hours || 0), 0)
  return { total, used, left: total - used }
}

/** 小時 → 「N 小時（X 天 Y 小時）」；不滿 1 天或負數只寫小時 */
export function fmtHours(h) {
  if (h < HOURS_PER_DAY) return `${h} 小時`
  return `${h} 小時（${fmtDays(h)}）`
}

/** 小時 → 「N 天 M 小時」 */
export function fmtDays(h) {
  const sign = h < 0 ? '-' : ''
  const a = Math.abs(h)
  const d = Math.floor(a / HOURS_PER_DAY)
  const r = a - d * HOURS_PER_DAY
  const parts = []
  if (d) parts.push(`${sign}${d} 天`)
  if (r || !d) parts.push(`${d ? '' : sign}${r} 小時`)
  return parts.join(' ')
}

/** 同日、不同 id、時間區間重疊的那一筆（相接不算）。 */
export function findOverlap(records, rec) {
  const s = (rec.start_time || '').slice(0, 5)
  const e = (rec.end_time || '').slice(0, 5)
  return (records || []).find((r) => {
    if (r.leave_date !== rec.leave_date || r.id === rec.id) return false
    const rs = (r.start_time || '').slice(0, 5)
    const re = (r.end_time || '').slice(0, 5)
    return rs < e && s < re
  })
}

/* ========== 離職試算（勞基法第 38 條，依到職日＝週年制） ==========
 * 公司平常用曆年制給假也可以，但契約終止時要依到職日算實際應有天數，
 * 未休日數一律折算工資（自請離職也一樣；勞動部函釋）。
 * 日工資＝離職前一個月正常工資 ÷ 30（施行細則 24-1），時薪再 ÷ 8。
 */

/**
 * 勞基法第 38 條特休天數表（程式內建預設；2026-12-11 查：現行為 113-07-31 修正版，
 * 立法院有「滿 3 個月給 3 天」提案但未三讀）。特休管理頁可另存自訂版（leave_admin_settings）。
 * table：[滿幾年, 天數]，由小到大，未滿一年用小數（0.5＝6 個月、0.25＝3 個月）；
 * 滿 extraFrom 年起每年再加 1 天，加到 max 為止。
 */
export const LAW = {
  name: '勞動基準法第 38 條',
  version: '113-07-31 修正',
  checkedAt: '2026-12-11',
  url: 'https://laws.mol.gov.tw/FLAW/FLAWDOC01.aspx?flno=38&id=FL014930',
  rulesUrl: 'https://laws.mol.gov.tw/FLAW/FLAWDOC01.aspx?id=FL014931&flno=24',
  table: [[0.5, 3], [1, 7], [2, 10], [3, 14], [5, 15], [10, 16]],
  extraFrom: 10,
  max: 30,
}

/** 滿 n 年（n=0.5 代表滿半年）當年度的法定特休天數 */
export function lawDays(n, law = LAW) {
  let days = 0
  for (const [y, d] of law.table) if (n >= y) days = d
  if (law.extraFrom && n >= law.extraFrom) {
    const base = law.table.find(([y]) => y === law.extraFrom)?.[1] ?? days
    days = Math.min(law.max ?? Infinity, base + Math.floor(n) - law.extraFrom)
  }
  return days
}

/** 'YYYY-MM-DD' 加 m 個月；目標月沒有那天就取月底（2/29 → 2/28） */
export function addMonthsStr(ymd, m) {
  const [y, mo, d] = ymd.split('-').map(Number)
  const t = y * 12 + (mo - 1) + m
  const ny = Math.floor(t / 12)
  const nm = (t % 12) + 1
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  const p = (x) => String(x).padStart(2, '0')
  return `${ny}-${p(nm)}-${p(Math.min(d, last))}`
}

/**
 * 依到職日排出各週年特休年度（直到 until 之前開始的為止）
 * 未滿一年的門檻照 law.table（現行：滿 6 個月～1 年一段）；之後每滿一年一段。
 * → [{ start, end(不含), seniority, days }]
 */
export function lawPeriods(hireDate, until, law = LAW) {
  const out = []
  const sub = law.table.filter(([y]) => y < 1).sort((a, b) => a[0] - b[0])
  sub.forEach(([y], i) => {
    const start = addMonthsStr(hireDate, Math.round(y * 12))
    if (start < until) out.push({ start, end: addMonthsStr(hireDate, Math.round((sub[i + 1]?.[0] ?? 1) * 12)), seniority: y, days: lawDays(y, law) })
  })
  for (let n = 1; n < 80; n++) {
    const start = addMonthsStr(hireDate, n * 12)
    if (start >= until) break
    out.push({ start, end: addMonthsStr(hireDate, (n + 1) * 12), seniority: n, days: lawDays(n, law) })
  }
  return out
}

/**
 * onDate 落在哪一個週年特休年度
 * → { start, end(不含), seniority(滿幾年), days } ；還沒取得特休回 null
 */
export function anniversaryPeriod(hireDate, onDate, law = LAW) {
  if (!hireDate || !onDate) return null
  return lawPeriods(hireDate, addMonthsStr(onDate, 1), law).find((p) => p.start <= onDate && onDate < p.end) || null
}

/**
 * 離職試算：只算離職日所在的那個週年年度（之前的年度視為已休完或已結清）。
 * records 要涵蓋 period.start ～ leaveDate；monthlySalary 可不給
 * → { period, entitled, used, unused, amount, recordsFrom }（時數單位：小時；amount 四捨五入到元）
 */
export function settleOnLeave({ hireDate, leaveDate, records, monthlySalary }) {
  const period = anniversaryPeriod(hireDate, leaveDate)
  if (!period) return { period: null, entitled: 0, used: 0, unused: 0, over: 0, amount: null }
  const used = (records || [])
    .filter((r) => r.leave_date >= period.start && r.leave_date <= leaveDate)
    .reduce((s, r) => s + Number(r.hours || 0), 0)
  const entitled = period.days * HOURS_PER_DAY
  const unused = Math.max(0, entitled - used)
  const sal = Number(monthlySalary)
  const amount = sal > 0 ? Math.round(unused * sal / 30 / HOURS_PER_DAY) : null
  return { period, entitled, used, unused, amount, over: Math.max(0, used - entitled) }
}

/** 以「月」計的位置（日以 30 天折算），讓上下半年各算 6 個月 —— 公司 2026 給 8.5 天＝按月份比例 */
const monthNum = (ymd) => (+ymd.slice(0, 4)) * 12 + (+ymd.slice(5, 7) - 1) + (+ymd.slice(8, 10) - 1) / 30

/**
 * 曆年制按比例：每個週年年度的法定天數，依「落在該曆年的月數 ÷ 該週年年度月數」分給該年。
 * 例 到職 2024-07-01：2026 = 7×½ + 10×½ = 8.5 天、2027 = 10×½ + 14×½ = 12 天（與公司 2026 給 8.5 天一致）。
 * 回傳小時，無條件進位到 0.5；沒到職日回 null。
 */
export function calendarYearHours(hireDate, year, law = LAW) {
  if (!hireDate) return null
  const ys = monthNum(`${year}-01-01`)
  const ye = monthNum(`${year + 1}-01-01`)
  let h = 0
  for (const p of lawPeriods(hireDate, `${year + 1}-01-01`, law)) {
    const s = monthNum(p.start), e = monthNum(p.end)
    const ov = Math.min(e, ye) - Math.max(s, ys)
    if (ov > 0) h += p.days * HOURS_PER_DAY * ov / (e - s)
  }
  return Math.ceil(Math.round(h * 1000) / 1000 * 2) / 2
}
