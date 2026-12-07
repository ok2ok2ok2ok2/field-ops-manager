/**
 * 特休紀錄 — 純函式（不碰 supabase）
 * 版本: v1.0
 * 日期: 2026-12-04
 * 檔案: src/lib/leave.js
 *
 * 時數規則：起訖夾在 08:30–17:30、扣午休 12:00–13:00、無條件進位到 0.5 小時。
 * node --test：scripts/leave.test.mjs
 */

export const HOURS_PER_DAY = 8
export const START_YEAR = 2027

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

/** 取 year<=指定年 中最近一年的 days；沒有回 null。 */
export function quotaDays(quotas, year) {
  let best = null
  for (const q of quotas || []) {
    if (q.year <= year && (best === null || q.year > best.year)) best = q
  }
  return best ? Number(best.days) : null
}

/** 單位：小時 */
export function summarize(days, records) {
  const total = Number(days) * HOURS_PER_DAY
  const used = (records || []).reduce((s, r) => s + Number(r.hours || 0), 0)
  return { total, used, left: total - used }
}

/** 小時 → 「N 天 M 小時」 */
export function fmtHours(h) {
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
