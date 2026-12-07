/**
 * 特休紀錄 API — 直接打 supabase（不走離線佇列）
 * 版本: v1.3
 * 日期: 2026-12-07
 *
 * v1.3：deleteQuota（改回自動計算）
 * v1.2：leave_quotas 改存 total_hours（files/leave_quota_hours.sql）
 * v1.1：到職日 leave_settings（files/leave_settings.sql）、依日期區間取紀錄（離職試算）
 * 檔案: src/api/leave.js
 *
 * 資料表見 files/leave_tables.sql；user_id 由 DB 預設 auth.uid()，不傳。
 */

import { supabase } from '../lib/supabase'

export async function getQuotas() {
  const { data, error } = await supabase.from('leave_quotas').select('year, days, total_hours').order('year')
  if (error) throw error
  return data || []
}

/** total_hours：當年特休總時數（含上一年遞延） */
export async function saveQuota(year, total_hours) {
  const { error } = await supabase.from('leave_quotas')
    .upsert({ year, total_hours, days: null }, { onConflict: 'user_id,year' })
  if (error) throw error
}

/** 刪掉該年手動填的總數 → 改回依到職日自動計算 */
export async function deleteQuota(year) {
  const { error } = await supabase.from('leave_quotas').delete().eq('year', year)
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

/** 到職日 'YYYY-MM-DD'；沒設回 null */
export async function getHireDate() {
  const { data, error } = await supabase.from('leave_settings').select('hire_date').maybeSingle()
  if (error) throw error
  return data?.hire_date || null
}

export async function saveHireDate(hire_date) {
  const { error } = await supabase.from('leave_settings').upsert({ hire_date }, { onConflict: 'user_id' })
  if (error) throw error
}

/** from ～ to（含）之間的紀錄 */
export async function getLeaveRecordsBetween(from, to) {
  const { data, error } = await supabase.from('leave_records').select('leave_date, hours')
    .gte('leave_date', from).lte('leave_date', to)
  if (error) throw error
  return data || []
}
