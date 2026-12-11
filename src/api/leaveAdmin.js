/**
 * 特休管理（全員）API — 直接打 supabase
 * 版本: v1.2
 * 日期: 2026-12-11
 * 檔案: src/api/leaveAdmin.js
 *
 * v1.2：importCalendarLeaves（日曆匯入）；人員 aliases / resign_date
 * v1.1：自訂勞基法規則 getLawRule / saveLawRule（leave_admin_settings）
 *
 * 資料表：files/leave_admin_tables.sql；user_id 由 DB 預設 auth.uid()，不傳。
 */

import { supabase } from '../lib/supabase'

const T_P = 'leave_admin_people'
const T_A = 'leave_admin_accounts'
const T_E = 'leave_admin_entries'

async function run(q) {
  const { data, error } = await q
  if (error) throw error
  return data
}

/* ── 人員 ── */
export const getPeople = () => run(supabase.from(T_P).select('*').order('sort').order('name')).then((d) => d || [])

export const savePerson = ({ id, name, hire_date, sort, active, aliases, resign_date }) => {
  const row = { name: name.trim(), hire_date: hire_date || null, sort: sort ?? 0, active: active ?? true }
  if (aliases !== undefined) row.aliases = aliases
  if (resign_date !== undefined) row.resign_date = resign_date || null
  return run(id ? supabase.from(T_P).update(row).eq('id', id) : supabase.from(T_P).insert(row))
}

export const deletePerson = (id) => run(supabase.from(T_P).delete().eq('id', id))

/* ── 年度清單 ── */
export async function getYears() {
  const d = await run(supabase.from(T_A).select('year'))
  return [...new Set((d || []).map((x) => x.year))].sort((a, b) => b - a)
}

/* ── 帳戶＋紀錄（一年） ── */
export async function getYearData(year) {
  const accounts = await run(supabase.from(T_A).select('*').eq('year', year)) || []
  const ids = accounts.map((a) => a.id)
  const entries = ids.length ? await run(supabase.from(T_E).select('*').in('account_id', ids)) || [] : []
  return { year, accounts, entries }
}

export const saveAccount = ({ id, person_id, year, kind, unit, total, note }) => {
  const row = { person_id, year, kind: kind.trim(), unit, total, note: note || '' }
  return run(id ? supabase.from(T_A).update(row).eq('id', id) : supabase.from(T_A).insert(row))
}

export const deleteAccount = (id) => run(supabase.from(T_A).delete().eq('id', id))

export const saveEntry = ({ id, account_id, amount, date_from, date_to, date_text, note, seq }) => {
  const row = {
    account_id, amount, date_from: date_from || null, date_to: date_to || date_from || null,
    date_text: date_text || '', note: note || '', seq: seq ?? 0,
  }
  return run(id ? supabase.from(T_E).update(row).eq('id', id) : supabase.from(T_E).insert(row))
}

export const deleteEntry = (id) => run(supabase.from(T_E).delete().eq('id', id))

/**
 * 日曆匯入：rows = [{ account_id, amount, date_from, date_to, note, cal_event_id }]
 * aliasUpdates = [{ id, aliases }]（這次在預覽裡指定的暱稱 → 記到人員）
 */
export async function importCalendarLeaves(rows, aliasUpdates = []) {
  for (const u of aliasUpdates) await run(supabase.from(T_P).update({ aliases: u.aliases }).eq('id', u.id))
  if (rows.length) await run(supabase.from(T_E).insert(rows.map((r) => ({ ...r, date_text: '', seq: 0 }))))
}

/* ── 新增年度：rows = [{ person_id, kind, unit, total, note }] ── */
export const createAccounts = (year, rows) =>
  run(supabase.from(T_A).insert(rows.map((r) => ({ ...r, year }))))

/**
 * 匯入一年：整年覆蓋（先刪該年所有帳戶，紀錄跟著 cascade），人員依姓名對應、沒有就新增。
 * parsed = parseLeaveSheet 的結果；people = 目前人員清單
 * 不是交易：中途失敗再匯入一次即可（來源是 xlsx）。
 */
export async function importYear(parsed, people) {
  const byName = new Map(people.map((p) => [p.name, p]))
  const missing = [...new Set(parsed.accounts.map((a) => a.person))].filter((n) => !byName.has(n))
  if (missing.length) {
    let sort = Math.max(0, ...people.map((p) => p.sort ?? 0))
    const added = await run(supabase.from(T_P).insert(missing.map((name) => ({ name, sort: ++sort }))).select())
    for (const p of added) byName.set(p.name, p)
  }
  for (const h of parsed.hires) {
    const p = byName.get(h.name)
    if (p && p.hire_date !== h.hire_date) {
      await run(supabase.from(T_P).update({ hire_date: h.hire_date }).eq('id', p.id))
      p.hire_date = h.hire_date
    }
  }
  await run(supabase.from(T_A).delete().eq('year', parsed.year))
  if (!parsed.accounts.length) return
  const accs = await run(supabase.from(T_A).insert(parsed.accounts.map((a) => ({
    person_id: byName.get(a.person).id, year: parsed.year, kind: a.kind, unit: a.unit, total: a.total, note: a.note || '',
  }))).select('id, person_id, kind'))
  const idOf = new Map(accs.map((a) => [`${a.person_id}|${a.kind}`, a.id]))
  const entries = parsed.accounts.flatMap((a) => a.entries.map((e) => ({
    account_id: idOf.get(`${byName.get(a.person).id}|${a.kind}`),
    amount: e.amount, date_from: e.date_from, date_to: e.date_to, date_text: e.date_text, note: e.note, seq: e.seq,
  })))
  if (entries.length) await run(supabase.from(T_E).insert(entries))
}

/* ── 自訂勞基法規則（null＝用程式內建 LAW） ── */
export async function getLawRule() {
  const d = await run(supabase.from('leave_admin_settings').select('law').maybeSingle())
  return d?.law || null
}

export const saveLawRule = (law) =>
  run(supabase.from('leave_admin_settings').upsert({ law, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
