/**
 * 特休紀錄 API — 直接打 supabase（不走離線佇列）
 * 版本: v1.0
 * 日期: 2026-12-04
 * 檔案: src/api/leave.js
 *
 * 資料表見 files/leave_tables.sql；user_id 由 DB 預設 auth.uid()，不傳。
 */

import { supabase } from '../lib/supabase'

export async function getQuotas() {
  const { data, error } = await supabase.from('leave_quotas').select('year, days').order('year')
  if (error) throw error
  return data || []
}

export async function saveQuota(year, days) {
  const { error } = await supabase.from('leave_quotas')
    .upsert({ year, days }, { onConflict: 'user_id,year' })
  if (error) throw error
}

export async function getLeaveRecords(year) {
  const { data, error } = await supabase.from('leave_records').select('*')
    .gte('leave_date', `${year}-01-01`).lte('leave_date', `${year}-12-31`)
    .order('leave_date', { ascending: false }).order('start_time', { ascending: false })
  if (error) throw error
  return data || []
}

export async function saveLeaveRecord({ id, leave_date, start_time, end_time, hours, note }) {
  const row = { leave_date, start_time, end_time, hours, note: note || '' }
  const q = id
    ? supabase.from('leave_records').update(row).eq('id', id)
    : supabase.from('leave_records').insert(row)
  const { error } = await q
  if (error) throw error
}

export async function deleteLeaveRecord(id) {
  const { error } = await supabase.from('leave_records').delete().eq('id', id)
  if (error) throw error
}
