/**
 * 特休管理（全員）— 純函式：解析 NAS 特休 xlsx、算剩餘、排匯出版面
 * 版本: v1.2
 * 日期: 2026-12-11
 * 檔案: src/lib/leaveAdmin.js
 *
 * v1.2：從 Google 日曆匯入請假 — parseLeaveTitle / calEventToLeave / matchPerson（標題判斷人、時數、假別）
 * v1.1：勞基法檢核 lawCheck（法定時數＝曆年按比例，規則表在 lib/leave.js 的 LAW）
 *
 * NAS 版面（☺特休\115 特休.xlsx）：一張工作表＝一年；每人一個 4 欄區塊
 *   人員姓名 | 剩餘\n特休時數 | 使用時數 | 使用日期
 *   張嘉婷   | 175（年初）   | 8        | 2026/1/30
 *            | =B2-C2       | 5.5      | 2026/2/13 …
 * 同一欄下方可再接別的假別：「人員姓名」表頭（例 剩餘\n產檢假時數），
 * 或沒表頭的「補休304小時\n2026-2030」＋ 數字（歸同欄上面那個人；下一列「以日計算」→ 以天計）。
 * 底部「C:暱稱 D:113.07.01 E:68hrs」是到職日。
 * 不碰 supabase、不 import xlsx；node --test scripts/leaveAdmin.test.mjs
 */

import { calendarYearHours, anniversaryPeriod } from './leave.js'

export const DEFAULT_KIND = '特休'
export const KIND_OPTIONS = ['特休', '補休', '產檢假', '單日育嬰假', '家庭照顧假']

const pad = (n) => String(n).padStart(2, '0')
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`
const squash = (s) => String(s ?? '').replace(/\s+/g, '')

/* ========== 讀格子 ========== */

function colToNum(letters) {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** SheetJS worksheet → grid[r][c] = { v, f, note }（不需 import xlsx） */
export function gridFromSheet(ws) {
  const grid = []
  for (const [addr, cell] of Object.entries(ws || {})) {
    const m = /^([A-Z]+)(\d+)$/.exec(addr)
    if (!m || !cell) continue
    const r = Number(m[2]) - 1
    const c = colToNum(m[1])
    ;(grid[r] ||= [])[c] = {
      v: cell.v,
      f: cell.f,
      note: Array.isArray(cell.c) ? cell.c.map((x) => x.t || '').join('\n').trim() : '',
    }
  }
  for (let i = 0; i < grid.length; i++) grid[i] ||= []
  return grid
}

const val = (grid, r, c) => grid[r]?.[c]
const text = (cell) => (cell && typeof cell.v === 'string' ? cell.v.trim() : '')
const isBlank = (cell) => !cell || ((cell.v === undefined || cell.v === null || cell.v === '') && !cell.f)

function numOf(cell) {
  if (!cell || cell.f) return null
  if (typeof cell.v === 'number') return cell.v
  if (typeof cell.v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(cell.v)) return Number(cell.v)
  return null
}

/** Excel 序號 → 'YYYY-MM-DD' */
export function serialToYmd(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000)
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

export function ymdToSerial(s) {
  const [y, m, d] = s.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000)
}

/**
 * 日期文字 → { from, to }；看不懂回 null。
 * 支援 6/24-7/1、6/11~17、11/13-18、6/1、2026/6/1、2026-06-01
 */
export function parseDateText(s, year) {
  const t = String(s || '').trim().replace(/[～〜–－]/g, '~').replace(/\s+/g, '')
  let m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t)
  if (m) { const d = ymd(+m[1], +m[2], +m[3]); return { from: d, to: d } }
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t)
  if (m) { const d = ymd(year, +m[1], +m[2]); return { from: d, to: d } }
  m = /^(\d{1,2})\/(\d{1,2})[-~](?:(\d{1,2})\/)?(\d{1,2})$/.exec(t)
  if (m) {
    const m1 = +m[1], d1 = +m[2], m2 = m[3] ? +m[3] : m1, d2 = +m[4]
    const from = ymd(year, m1, d1)
    let to = ymd(year, m2, d2)
    if (to < from) to = ymd(year + 1, m2, d2)
    return { from, to }
  }
  return null
}

/** 民國 '113.07.01' → '2024-07-01' */
function rocToYmd(s) {
  const m = /^(\d{2,3})\.(\d{1,2})\.(\d{1,2})$/.exec(String(s || '').trim())
  return m ? ymd(+m[1] + 1911, +m[2], +m[3]) : null
}

export function ymdToRoc(s) {
  const [y, m, d] = s.split('-').map(Number)
  return `${y - 1911}.${pad(m)}.${pad(d)}`
}

/* ========== 解析一張工作表 ========== */

function headerKind(cell) {
  const m = /^剩餘(.+?)(時數|天數|日數)$/.exec(squash(text(cell)))
  if (!m) return { kind: DEFAULT_KIND, unit: 'hour' }
  return { kind: m[1], unit: m[2] === '時數' ? 'hour' : 'day' }
}

/** '補休304小時 \n\n2026-2030' → { kind:'補休', note:'2026-2030' } */
function splitLabel(label) {
  const lines = label.split(/\n/).map((x) => x.trim()).filter(Boolean)
  const kind = (lines[0] || '').replace(/\d+(\.\d+)?\s*(小時|天|日|hrs?)/i, '').trim() || lines[0] || '其他'
  return { kind, note: lines.slice(1).join(' ') }
}

function sheetYear(name, grid) {
  if (/^\d{4}$/.test(name.trim())) return Number(name.trim())
  if (/^\d{2,3}$/.test(name.trim())) return Number(name.trim()) + 1911
  const count = {}
  for (const row of grid) for (const cell of row || []) {
    if (typeof cell?.v === 'number' && cell.v > 20000 && cell.v < 80000) {
      const y = serialToYmd(cell.v).slice(0, 4)
      count[y] = (count[y] || 0) + 1
    }
  }
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0]
  return best ? Number(best[0]) : null
}

/**
 * grid → { year, accounts:[{person, kind, unit, total, note, entries:[…]}], hires:[{name, hire_date}], warnings:[] }
 * entries: { amount, date_from, date_to, date_text, note, seq }
 */
export function parseLeaveSheet(name, grid) {
  const warnings = []
  const year = sheetYear(name, grid)
  if (!year) return { year: null, accounts: [], hires: [], warnings: [`工作表「${name}」看不出年份，略過`] }

  // 找所有「人員姓名」表頭的欄
  const nameCols = new Set()
  grid.forEach((row) => (row || []).forEach((cell, c) => {
    if (squash(text(cell)) === '人員姓名') nameCols.add(c)
  }))

  const accounts = []
  const colLetter = (c) => (c >= 26 ? String.fromCharCode(64 + Math.floor(c / 26)) : '') + String.fromCharCode(65 + (c % 26))

  for (const c of [...nameCols].sort((a, b) => a - b)) {
    let pending = null      // 表頭讀到了、等下一列姓名
    let colPerson = null    // 這欄最近一個人
    let acc = null          // 目前開著的區塊
    for (let r = 0; r < grid.length; r++) {
      const nameCell = val(grid, r, c)
      const balCell = val(grid, r, c + 1)
      const amtCell = val(grid, r, c + 2)
      const dateCell = val(grid, r, c + 3)
      const nm = text(nameCell)
      const where = `${name} ${colLetter(c)}${r + 1}`

      if (squash(nm) === '人員姓名') { acc = null; pending = headerKind(balCell); continue }

      if (pending && nm) {
        colPerson = nm
        acc = { person: nm, kind: pending.kind, unit: pending.unit, total: numOf(balCell) ?? 0, note: '', entries: [] }
        accounts.push(acc)
        pending = null
      } else if (nm && numOf(balCell) !== null) {
        if (!colPerson) { warnings.push(`${where}「${nm}」找不到是誰的假，略過`); acc = null; continue }
        const { kind, note } = splitLabel(nm)
        acc = { person: colPerson, kind, unit: 'hour', total: numOf(balCell), note, entries: [] }
        accounts.push(acc)
      } else if (nm && acc) {
        acc.note = [acc.note, nm.replace(/\s+/g, ' ')].filter(Boolean).join(' ')
        if (/以日計|以天計/.test(nm)) acc.unit = 'day'
      }

      if (!acc) continue
      if (isBlank(amtCell) && isBlank(dateCell)) {
        if (isBlank(balCell) && !nm) acc = null
        continue
      }
      const amount = numOf(amtCell)
      if (amount === null || amount <= 0 || amount >= 1000) {
        warnings.push(`${where.replace(colLetter(c), colLetter(c + 2))}（${acc.person} ${acc.kind}）使用量不是正常數字，這筆略過`)
        continue
      }
      let date_from = null, date_to = null, date_text = ''
      const dv = dateCell?.v
      if (typeof dv === 'number' && dv > 20000) {
        date_from = date_to = serialToYmd(dv)
      } else if (dv instanceof Date) {
        date_from = date_to = ymd(dv.getFullYear(), dv.getMonth() + 1, dv.getDate())
      } else if (typeof dv === 'string' && dv.trim()) {
        const p = parseDateText(dv, year)
        if (p) { date_from = p.from; date_to = p.to } else {
          date_text = dv.trim()
          warnings.push(`${where.replace(colLetter(c), colLetter(c + 3))}（${acc.person}）日期「${date_text}」看不懂，原文保留`)
        }
      }
      if (date_from && date_from.slice(0, 4) !== String(year)) {
        warnings.push(`${acc.person} ${acc.kind}：${date_from} 不在 ${year} 年（可能打錯年份），照原樣匯入`)
      }
      acc.entries.push({ amount, date_from, date_to, date_text, note: amtCell?.note || dateCell?.note || '', seq: acc.entries.length })
    }
  }

  // 同人同假別重複 → 合併警告
  const seen = new Map()
  for (const a of accounts) {
    const k = `${a.person}|${a.kind}`
    if (seen.has(k)) warnings.push(`${a.person} 的「${a.kind}」出現兩次，只留第一個`)
    else seen.set(k, a)
  }
  const uniq = [...seen.values()]

  return { year, accounts: uniq, hires: parseHires(grid, uniq, warnings), warnings }
}

/** 底部到職日：找「113.07.01」格，左邊是暱稱、右邊是「68hrs」 */
function parseHires(grid, accounts, warnings) {
  const names = [...new Set(accounts.map((a) => a.person))]
  const out = []
  grid.forEach((row, r) => (row || []).forEach((cell, c) => {
    const d = rocToYmd(text(cell))
    if (!d) return
    const nick = text(val(grid, r, c - 1)).replace(/\s+/g, '')
    const hrs = Number((/([\d.]+)\s*hrs?/i.exec(text(val(grid, r, c + 1))) || [])[1] ?? numOf(val(grid, r, c + 1)))
    let hit = names.filter((n) => n === nick)
    if (!hit.length && nick.length >= 2) hit = names.filter((n) => n.includes(nick) || (nick[0] === '阿' && n.includes(nick.slice(1))))
    if (hit.length !== 1 && Number.isFinite(hrs)) {
      hit = accounts.filter((a) => a.kind === DEFAULT_KIND && Number(a.total) === hrs).map((a) => a.person)
    }
    if (hit.length === 1) out.push({ name: hit[0], hire_date: d })
    else warnings.push(`到職日「${nick} ${text(cell)}」對不到人，略過（可到「人員」手動填）`)
  }))
  return out
}

/** 整本：sheets = [{ name, grid }] → 依年份（新到舊） */
export function parseLeaveWorkbook(sheets) {
  const out = []
  for (const { name, grid } of sheets) {
    const p = parseLeaveSheet(name, grid)
    if (!p.year && !p.warnings.length) continue
    if (p.year && out.some((x) => x.year === p.year)) {
      p.warnings.push(`${p.year} 年有兩張工作表，只用第一張`)
      continue
    }
    out.push(p)
  }
  return out.sort((a, b) => (b.year || 0) - (a.year || 0))
}

/* ========== 計算 ========== */

/** 紀錄排序：有日期的依日期，沒日期的放最後；同日依 seq */
export function sortEntries(entries) {
  return [...(entries || [])].sort((a, b) =>
    (a.date_from || '9999').localeCompare(b.date_from || '9999') || (a.seq ?? 0) - (b.seq ?? 0))
}

/** → { used, left, rows:[{...entry, left}] }，left＝扣完這筆後剩多少 */
export function accountBalance(account, entries) {
  let left = Number(account?.total || 0)
  const rows = sortEntries(entries).map((e) => {
    left = Math.round((left - Number(e.amount)) * 10) / 10
    return { ...e, left }
  })
  const total = Number(account?.total || 0)
  return { total, used: Math.round((total - left) * 10) / 10, left, rows }
}

export const unitLabel = (unit) => (unit === 'day' ? '天' : '小時')

/** 紀錄的日期顯示：'1/30'、'6/24-7/1'、原文 */
export function fmtEntryDate(e) {
  if (!e.date_from) return e.date_text || '（無日期）'
  const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`
  return e.date_to && e.date_to !== e.date_from ? `${md(e.date_from)}-${md(e.date_to)}` : md(e.date_from)
}

/* ========== 匯出版面 ========== */

const BLOCK_W = 4
const BLOCK_GAP = 1

export function colName(c) {
  let s = ''
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

/**
 * 一年的資料 → 格子清單（給 ExcelJS 寫，跟 NAS 版面一樣、再匯入會得到相同資料）
 * people: [{ id, name, hire_date, sort }]；accounts: [{ id, person_id, kind, unit, total, note }]；entries: [{ account_id, … }]
 * → { cells: [{ r, c, value | formula | date | text, note?, header? }], widths }
 */
export function buildSheetLayout(people, accounts, entries) {
  const cells = []
  const put = (r, c, o) => cells.push({ r, c, ...o })
  const byPerson = new Map()
  for (const a of accounts) {
    if (!byPerson.has(a.person_id)) byPerson.set(a.person_id, [])
    byPerson.get(a.person_id).push(a)
  }
  const shown = [...people].filter((p) => byPerson.has(p.id))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name, 'zh-Hant'))
  let maxRow = 0

  shown.forEach((p, i) => {
    const c0 = i * (BLOCK_W + BLOCK_GAP)
    const accs = byPerson.get(p.id).sort((a, b) =>
      (a.kind === DEFAULT_KIND ? -1 : 0) - (b.kind === DEFAULT_KIND ? -1 : 0) || a.kind.localeCompare(b.kind, 'zh-Hant'))
    let r = 0
    for (const a of accs) {
      const u = a.unit === 'day' ? '天數' : '時數'
      put(r, c0, { text: '人員姓名', header: true })
      put(r, c0 + 1, { text: `剩餘\n${a.kind}${u}`, header: true })
      put(r, c0 + 2, { text: `使用${u}`, header: true })
      put(r, c0 + 3, { text: '使用日期', header: true })
      const rows = sortEntries(entries.filter((e) => e.account_id === a.id))
      const first = r + 1
      put(first, c0, { text: p.name })
      put(first, c0 + 1, { value: Number(a.total) })
      const B = colName(c0 + 1), C = colName(c0 + 2)
      const last = first + rows.length   // 最後一列：扣完的剩餘
      for (let k = first + 1; k <= last; k++) put(k, c0 + 1, { formula: `${B}${k}-${C}${k}` })
      rows.forEach((e, k) => {
        const rr = first + k
        put(rr, c0 + 2, { value: Number(e.amount), note: e.note || undefined })
        if (e.date_from && (!e.date_to || e.date_to === e.date_from)) put(rr, c0 + 3, { date: e.date_from })
        else if (e.date_from) put(rr, c0 + 3, { text: fmtEntryDate(e) })
        else if (e.date_text) put(rr, c0 + 3, { text: e.date_text })
      })
      // 假別備註放姓名下一列（NAS「2026-2030」「以日計算」的位置）；沒紀錄時補一列
      if (a.note) {
        const nr = Math.max(first + 1, last)
        put(nr, c0, { text: a.note })
        if (nr > last) put(nr, c0 + 1, { formula: `${B}${last}-${C}${last}` })
      }
      r = Math.max(last, a.note ? first + 1 : last) + 3
      maxRow = Math.max(maxRow, r)
    }
  })

  // 到職日（NAS 底部那塊）
  const hires = shown.filter((p) => p.hire_date)
  if (hires.length) {
    let r = maxRow + 1
    put(r, 0, { text: '到職日', header: true })
    for (const p of hires) { r++; put(r, 0, { text: p.name }); put(r, 1, { text: ymdToRoc(p.hire_date) }) }
  }

  const widths = []
  for (let i = 0; i < shown.length; i++) {
    const c0 = i * (BLOCK_W + BLOCK_GAP)
    widths[c0] = 10; widths[c0 + 1] = 10; widths[c0 + 2] = 9; widths[c0 + 3] = 12; widths[c0 + 4] = 3
  }
  return { cells, widths }
}

/** 匯出檔名：照 NAS「115 特休.xlsx」 */
export function exportFileName(years) {
  const y = Math.max(...years)
  return `${y - 1911} 特休.xlsx`
}

/* ========== 勞基法檢核 ========== */

/**
 * 一個人一年的特休檢核（單位小時）。
 * 法定時數＝曆年按比例（勞動部函釋：曆年制可按比例分段給，但不得少於法定）
 * prevLeft：上一年特休剩餘（null＝沒資料）；total：今年表上總數（null＝還沒建）
 * yearEnded：該年已結束 → 剩餘要遞延或折發工資
 * law：自訂規則（沒給用 lib/leave.js 的 LAW）
 * → { law(小時), seniority, extra, level: 'ok'|'low'|'warn'|'none'|'nohire', msgs: [] }
 */
export function lawCheck({ hire_date, year, total, prevLeft, left, yearEnded, law }) {
  const msgs = []
  if (!hire_date) return { law: null, seniority: null, extra: null, level: 'nohire', msgs: ['沒有到職日，無法算法定時數（到「👥 人員」填）'] }
  const rule = law || undefined
  const lawH = calendarYearHours(hire_date, year, rule)
  const p = anniversaryPeriod(hire_date, `${year}-12-31`, rule)
  const seniority = p ? p.seniority : 0
  if (total === null || total === undefined) {
    return { law: lawH, seniority, extra: null, level: 'none', msgs: [lawH > 0 ? `還沒建 ${year} 年特休（法定 ${lawH} 小時）` : `${year} 年還沒取得特休`] }
  }
  const extra = Math.round((Number(total) - lawH) * 10) / 10
  let level = 'ok'
  if (extra < 0) {
    level = 'low'
    msgs.push(`比法定少 ${-extra} 小時（第 38 條：天數不得低於法定）`)
  }
  if (prevLeft > 0 && extra < prevLeft) {
    const pay = Math.round((prevLeft - Math.max(0, extra)) * 10) / 10
    if (level === 'ok') level = 'warn'
    msgs.push(`上年剩 ${prevLeft} 小時，總數只多給 ${Math.max(0, extra)}：其餘 ${pay} 小時若沒遞延，應折發工資`)
  }
  if (yearEnded && left > 0) {
    if (level === 'ok') level = 'warn'
    msgs.push(`年度已結束還剩 ${left} 小時：要約定遞延到下一年，否則應於年度終結後 30 日內折發工資`)
  }
  if (!msgs.length) msgs.push(extra > 0 ? `合法（比法定多 ${extra} 小時，含遞延或公司加給）` : '合法')
  return { law: lawH, seniority, extra, level, msgs }
}

/** 年資顯示：0.5 → '滿 6 個月'、3 → '滿 3 年' */
export const fmtSeniority = (n) => (n === null ? '—' : n === 0 ? '未取得' : n < 1 ? `滿 ${Math.round(n * 12)} 個月` : `滿 ${n} 年`)


/* ========== 從 Google 日曆匯入請假（v1.2） ========== */
// 日曆標題實例（2026 維興專用）：小林請假、阿豪請假0.5h、阿豪請假（2h)、阿豪請假一天、喬：請假、
//   小陳（請假）、小孟3:30請假；之後約定寫「阿豪請假:特休」帶假別。

export const WORK_BLOCKS = [['08:30', '12:00'], ['13:00', '17:30']]   // 上班時段，一天 8 小時
const KIND_RE = /(特休|補休|單日育嬰假|育嬰假|家庭照顧假|陪產檢及陪產假|陪產假|產檢假|產假|生理假|病假|事假|公假|婚假|喪假|公傷假|颱風假|防疫假)/
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5)
const roundHalfUp = (h) => Math.ceil(h * 2 - 1e-9) / 2 || 0   // || 0：別回 -0

/** 標題 → { nick, kind, hours, time, rest } 或 null（不是請假） */
export function parseLeaveTitle(summary) {
  const s = String(summary || '').trim()
  const i = s.indexOf('請假')
  if (i < 0) return null
  let head = s.slice(0, i)
  const tail = s.slice(i + 2)
  // 「小孟3:30請假」：暱稱後面的時間 = 幾點開始請
  const tm = head.match(/(\d{1,2})[:：](\d{2})\s*$/)
  let time = null
  if (tm) {
    let h = +tm[1]
    if (h < 8) h += 12   // 3:30 = 下午
    time = `${pad(h)}:${tm[2]}`
    head = head.slice(0, tm.index)
  }
  const nick = head.replace(/[\s:：（(）)【】[\]-]+$/g, '').replace(/^[\s（(【[]+/, '').trim()
  // 假別：「請假:XX」冒號後的字優先，否則找常見假別字
  const cm = tail.match(/^\s*[:：]\s*([\u4e00-\u9fff]{1,6})/)
  const colonWord = cm && !/[天時]/.test(cm[1]) ? cm[1] : null
  const kindM = (head + ' ' + tail).match(KIND_RE)
  const kind = colonWord ? (colonWord.match(KIND_RE)?.[1] || colonWord) : kindM ? kindM[1] : null
  let hours = null
  const hm = tail.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|小時|時)/i)
  const dm = tail.match(/(\d+(?:\.\d+)?)\s*天/)
  if (hm) hours = +hm[1]
  else if (dm) hours = +dm[1] * 8
  else if (/一天|全天|整天/.test(tail)) hours = 8
  else if (/半天/.test(tail)) hours = 4
  return { nick, kind, hours, time, rest: tail.trim() }
}

/** 時段跟上班時間重疊幾小時（進位到 0.5） */
export function workHoursBetween(start, end) {
  const a = toMin(start); const b = toMin(end)
  let m = 0
  for (const [s, e] of WORK_BLOCKS) m += Math.max(0, Math.min(b, toMin(e)) - Math.max(a, toMin(s)))
  return roundHalfUp(m / 60)
}

/** 起訖（含）之間的上班日；holidays = twHolidays 的 { 'YYYY-MM-DD': { isHoliday } } */
export function workdaysBetween(from, to, holidays = {}) {
  const out = []
  const d = new Date(`${from}T00:00:00Z`)
  for (let guard = 0; guard < 400; guard++) {
    const iso = d.toISOString().slice(0, 10)
    if (iso > to) break
    const h = holidays[iso]
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6
    if (h ? !h.isHoliday : !weekend) out.push(iso)
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

/** 暱稱 → 人員：先比暱稱表（aliases），再比姓名（去掉 小/阿 字首後唯一包含才算，標 guess） */
export function matchPerson(nick, people) {
  const n = String(nick || '').trim()
  if (!n) return null
  const byAlias = people.filter((p) => (p.aliases || []).includes(n) || p.name === n)
  if (byAlias.length === 1) return { person: byAlias[0], guess: false }
  const core = n.replace(/^[小阿老]/, '')
  if (!core) return null
  const hits = people.filter((p) => p.name.includes(core))
  return hits.length === 1 ? { person: hits[0], guess: true } : null
}

/**
 * 日曆行程 → 匯入預覽列
 * ev = api/calendar 的 { id, summary, allDay, startDate, endDate, startTime, endTime }
 * → { ev, nick, kind, hours, date_from, date_to, flags:[] } 或 null（標題沒有「請假」）
 */
export function calEventToLeave(ev, holidays = {}) {
  const t = parseLeaveTitle(ev.summary)
  if (!t) return null
  const flags = []
  let hours = t.hours
  if (hours === null) {
    if (!ev.allDay && ev.startTime && ev.endTime) {
      hours = workHoursBetween(ev.startTime, ev.endTime)
      if (!hours) flags.push('時段不在上班時間，請填時數')
    } else if (t.time) {
      hours = workHoursBetween(t.time, '17:30')
      flags.push(`標題寫 ${t.time} 起，算到 17:30`)
    } else {
      const days = workdaysBetween(ev.startDate, ev.endDate, holidays)
      hours = days.length * 8
      if (!days.length) flags.push('期間沒有上班日，請填時數')
      else if (ev.endDate !== ev.startDate) flags.push(`${days.length} 個上班日`)
    }
  }
  if (!t.nick) flags.push('標題看不出是誰')
  return { ev, nick: t.nick, kind: t.kind, hours: hours || null, date_from: ev.startDate, date_to: ev.endDate, flags }
}

/** 查詢區間切成每段最多 days 天（api/calendar 一次最多 62 天） */
export function splitRange(from, to, days = 60) {
  const out = []
  let s = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  while (s <= end) {
    const e = new Date(s); e.setUTCDate(e.getUTCDate() + days - 1)
    const ee = e > end ? end : e
    out.push([s.toISOString().slice(0, 10), ee.toISOString().slice(0, 10)])
    s = new Date(ee); s.setUTCDate(s.getUTCDate() + 1)
  }
  return out
}
