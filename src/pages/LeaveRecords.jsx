/**
 * 特休紀錄 — 每年天數、請假時數、剩餘
 * 版本: v1.4
 * 日期: 2026-12-07
 * 檔案: src/pages/LeaveRecords.jsx
 *
 * v1.4：紀錄載入完成前已請/剩餘顯示「…」不顯示 0
 * v1.3：沒填總數的年度依到職日自動算（標「自動計算」，按修改可覆寫）
 * v1.2：每年特休總數改填小時（含遞延）
 * v1.1：底部加離職試算（LeaveSettlement）
 * 資料表：files/leave_tables.sql（leave_quotas / leave_records），直接打 supabase。
 * 時數規則在 src/lib/leave.js。超過剩餘時數不擋，只提醒。
 */

import { useState, useMemo, useRef } from 'react'
import useSWR from 'swr'
import toast from 'react-hot-toast'
import { useAuth } from '../contexts/AuthContext'
import LeaveSettlement from '../components/LeaveSettlement'
import { getHireDate, getQuotas, saveQuota, deleteQuota, getLeaveRecords, saveLeaveRecord, deleteLeaveRecord } from '../api/leave'
import {
  START_YEAR, PRESETS, leaveHours, quotaHours, calendarYearHours, summarize, fmtHours, fmtDays, findOverlap, HOURS_PER_DAY,
} from '../lib/leave'

const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const pad = (n) => String(n).padStart(2, '0')
const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const weekOf = (s) => WEEK[new Date(`${s}T00:00:00`).getDay()]
const t5 = (t) => (t || '').slice(0, 5)

/** 摘要卡：大字小時，下面小字天數 */
function HoursBig({ h, red }) {
  if (h === null || h === undefined) return <div className="text-base font-bold mt-1 text-gray-400">…</div>
  return (
    <>
      <div className={`text-base font-bold mt-1 ${red ? 'text-red-600' : 'text-gray-800'}`}>{h} 小時</div>
      {Math.abs(h) >= HOURS_PER_DAY && <div className="text-xs text-gray-400">{h < 0 ? '-' : ''}{fmtDays(Math.abs(h))}</div>}
    </>
  )
}

function emptyForm(year) {
  const t = todayStr()
  return {
    id: null,
    leave_date: t.startsWith(`${year}-`) ? t : `${year}-01-01`,
    start_time: PRESETS[0].start,
    end_time: PRESETS[0].end,
    note: '',
  }
}

function errText(e) {
  const code = e?.code
  if (code === 'PGRST205' || code === '42P01') return '資料表尚未建立，請先執行 files/leave_tables.sql'
  return e?.message || String(e)
}

export default function LeaveRecords() {
  const { user } = useAuth()
  const uid = user?.id
  const [year, setYear] = useState(Math.max(new Date().getFullYear(), START_YEAR))
  const [form, setForm] = useState(() => emptyForm(Math.max(new Date().getFullYear(), START_YEAR)))
  const [busy, setBusy] = useState(false)
  const formRef = useRef(null)
  const [formErr, setFormErr] = useState('')
  const [editQuota, setEditQuota] = useState(false)
  const [quotaInput, setQuotaInput] = useState('80')
  const [confirmId, setConfirmId] = useState(null)

  const { data: quotas, error: qErr, mutate: mutQ } = useSWR(uid ? ['leave-quotas', uid] : null, getQuotas)
  const { data: records, error: rErr, mutate: mutR } = useSWR(
    uid ? ['leave-records', uid, year] : null, () => getLeaveRecords(year))

  const loadErr = qErr || rErr
  // 同一個 SWR key 跟 LeaveSettlement 共用快取
  const { data: hire } = useSWR(uid ? ['leave-hire', uid] : null, getHireDate)
  const manualH = quotas ? quotaHours(quotas, year) : null
  const autoH = manualH === null && hire ? calendarYearHours(hire, year) : null
  const totalH = quotas ? (manualH ?? autoH) : null
  // 紀錄還沒載入完時已請/剩餘顯示「…」，不要先顯示 0（12-07 使用者誤以為紀錄不見）
  const sum = useMemo(() => (totalH === null ? null
    : records ? summarize(totalH, records) : { total: Number(totalH), used: null, left: null }), [totalH, records])
  const hours = leaveHours(form.start_time, form.end_time)

  // 超額提醒：編輯時先排除該筆原本的時數
  const overBy = useMemo(() => {
    if (!sum || sum.left === null) return 0
    const own = form.id ? Number((records || []).find((r) => r.id === form.id)?.hours || 0) : 0
    const left = sum.left + own - hours
    return left < 0 ? -left : 0
  }, [sum, records, form.id, hours])

  function changeYear(y) {
    if (y < START_YEAR) return
    setYear(y)
    setForm(emptyForm(y))
    setFormErr('')
    setEditQuota(false)
    setConfirmId(null)
  }

  function setF(patch) { setForm((f) => ({ ...f, ...patch })) }

  async function submitQuota(e) {
    e.preventDefault()
    const n = Number(quotaInput)
    if (!Number.isFinite(n) || n < 0 || n > 999.5 || (n * 2) % 1 !== 0) {
      return toast.error('時數請填 0 到 999.5，最小單位 0.5')
    }
    setBusy(true)
    try {
      await saveQuota(year, n)
      await mutQ()
      setEditQuota(false)
      toast.success('已儲存特休時數')
    } catch (err) {
      toast.error('儲存失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  async function resetQuota() {
    setBusy(true)
    try {
      await deleteQuota(year)
      await mutQ()
      setEditQuota(false)
      toast.success('已改回依到職日自動計算')
    } catch (err) {
      toast.error('失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  async function submitRecord(e) {
    e.preventDefault()
    setFormErr('')
    if (!form.leave_date || !form.leave_date.startsWith(`${year}-`)) return setFormErr(`日期必須在 ${year} 年內`)
    if (hours <= 0) return setFormErr('這段時間扣不到時數（需在 08:30–17:30 內、扣除 12:00–13:00 午休、且訖要晚於起）')
    const hit = findOverlap(records || [], form)
    if (hit) {
      return setFormErr(`與已有紀錄重疊：${hit.leave_date} ${t5(hit.start_time)}–${t5(hit.end_time)}`)
    }
    setBusy(true)
    try {
      await saveLeaveRecord({ ...form, hours })
      await mutR()
      setForm(emptyForm(year))
      toast.success(form.id ? '已更新' : '已新增')
    } catch (err) {
      setFormErr('儲存失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id) {
    setBusy(true)
    try {
      await deleteLeaveRecord(id)
      await mutR()
      if (form.id === id) setForm(emptyForm(year))
      toast.success('已刪除')
    } catch (err) {
      toast.error('刪除失敗：' + errText(err))
    } finally {
      setBusy(false)
      setConfirmId(null)
    }
  }

  function edit(r) {
    setForm({
      id: r.id, leave_date: r.leave_date, start_time: t5(r.start_time), end_time: t5(r.end_time), note: r.note || '',
    })
    setFormErr('')
    formRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
  const card = 'bg-white rounded-xl border border-gray-200 p-4'

  return (
    <div className="p-4 max-w-3xl mx-auto space-y-4 overflow-x-hidden">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-gray-800">🏖️ 特休紀錄</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => changeYear(year - 1)} disabled={year <= START_YEAR}
            className="px-3 py-1 rounded-lg border border-gray-300 text-sm disabled:opacity-40">◀</button>
          <span className="font-bold text-gray-800 w-14 text-center">{year}</span>
          <button onClick={() => changeYear(year + 1)}
            className="px-3 py-1 rounded-lg border border-gray-300 text-sm">▶</button>
        </div>
      </div>

      {loadErr && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 break-words">
          載入失敗：{errText(loadErr)}
        </div>
      )}

      {!loadErr && quotas && totalH === null && (
        <form onSubmit={submitQuota} className={`${card} space-y-3`}>
          <p className="text-sm text-gray-700">尚未設定 {year} 年特休時數（含上一年遞延；10 天 = 80 小時）。
            在最下面「離職試算」填到職日，就會依勞基法自動算出來。</p>
          <div className="flex items-center gap-2">
            <input type="number" min="0" max="999.5" step="0.5" value={quotaInput}
              onChange={(e) => setQuotaInput(e.target.value)} className={`${input} w-28`} />
            <span className="text-sm text-gray-600">小時</span>
            <button type="submit" disabled={busy}
              className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">儲存</button>
          </div>
        </form>
      )}

      {sum && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className={card}>
              <div className="text-xs text-gray-500">特休總數</div>
              <HoursBig h={sum.total} />
              <button onClick={() => { setQuotaInput(String(totalH)); setEditQuota((v) => !v) }}
                className="text-xs text-blue-600 mt-1">修改</button>
              {autoH !== null && <div className="text-[11px] text-amber-600">依到職日自動計算</div>}
              {manualH !== null && hire && (
                <button onClick={resetQuota} disabled={busy}
                  className="block text-[11px] text-gray-400 hover:text-gray-600 disabled:opacity-50">
                  改回自動（{calendarYearHours(hire, year)} 小時）</button>
              )}
            </div>
            <div className={card}>
              <div className="text-xs text-gray-500">已請</div>
              <HoursBig h={sum.used} />
            </div>
            <div className={card}>
              <div className="text-xs text-gray-500">剩餘</div>
              <HoursBig h={sum.left} red={sum.left !== null && sum.left < 0} />
            </div>
          </div>

          {editQuota && (
            <form onSubmit={submitQuota} className={`${card} flex items-center gap-2 flex-wrap`}>
              <span className="text-sm text-gray-700">{year} 年特休（含遞延）</span>
              <input type="number" min="0" max="999.5" step="0.5" value={quotaInput}
                onChange={(e) => setQuotaInput(e.target.value)} className={`${input} w-24`} />
              <span className="text-sm text-gray-600">小時</span>
              <button type="submit" disabled={busy}
                className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">儲存</button>
              <button type="button" onClick={() => setEditQuota(false)}
                className="px-3 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100">取消</button>
            </form>
          )}
        </>
      )}

      <form ref={formRef} onSubmit={submitRecord} className={`${card} space-y-3`}>
        <h2 className="text-sm font-bold text-gray-700">{form.id ? '編輯請假' : '新增請假'}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label className="text-xs text-gray-500">日期
            <input type="date" value={form.leave_date} min={`${year}-01-01`} max={`${year}-12-31`}
              onChange={(e) => setF({ leave_date: e.target.value })} className={input} />
          </label>
          <label className="text-xs text-gray-500">起
            <input type="time" value={form.start_time}
              onChange={(e) => setF({ start_time: e.target.value })} className={input} />
          </label>
          <label className="text-xs text-gray-500">訖
            <input type="time" value={form.end_time}
              onChange={(e) => setF({ end_time: e.target.value })} className={input} />
          </label>
        </div>
        <div className="flex gap-2 flex-wrap">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => setF({ start_time: p.start, end_time: p.end })}
              className="px-3 py-1 text-sm rounded-full border border-gray-300 hover:bg-gray-50">{p.label}</button>
          ))}
        </div>
        <input type="text" placeholder="備註（選填）" value={form.note}
          onChange={(e) => setF({ note: e.target.value })} className={input} />
        <p className="text-sm text-gray-700">扣 <b>{hours}</b> 小時</p>
        {overBy > 0 && (
          <p className="text-sm text-red-600">⚠ 超過剩餘時數 {fmtHours(overBy)}（仍可儲存）</p>
        )}
        {formErr && <p className="text-sm text-red-600 break-words">{formErr}</p>}
        <div className="flex justify-end gap-2">
          {form.id && (
            <button type="button" onClick={() => { setForm(emptyForm(year)); setFormErr('') }}
              className="px-4 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100">取消編輯</button>
          )}
          <button type="submit" disabled={busy || !records}
            className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? '處理中…' : form.id ? '更新' : '新增'}
          </button>
        </div>
      </form>

      <div className={`${card} p-0 overflow-hidden`}>
        {!records && !loadErr && <div className="text-center text-sm text-gray-400 py-8">載入中…</div>}
        {records && records.length === 0 && <div className="text-center text-sm text-gray-400 py-8">{year} 年還沒有請假紀錄</div>}
        {(records || []).map((r) => (
          <div key={r.id} className="flex items-start gap-2 px-4 py-3 border-b border-gray-100 last:border-b-0">
            <div className="flex-1 min-w-0">
              <div className="text-sm text-gray-800">
                {r.leave_date}（{weekOf(r.leave_date)}）
                <span className="ml-2 text-gray-600">{t5(r.start_time)}–{t5(r.end_time)}</span>
                <span className="ml-2 font-bold">{Number(r.hours)} 小時</span>
              </div>
              {r.note && <div className="text-xs text-gray-500 break-words">{r.note}</div>}
            </div>
            <div className="flex gap-1 flex-shrink-0">
              <button onClick={() => edit(r)} disabled={busy}
                className="px-2 py-1 text-xs rounded-lg text-blue-600 hover:bg-blue-50 disabled:opacity-50">編輯</button>
              {confirmId === r.id ? (
                <button onClick={() => remove(r.id)} disabled={busy}
                  className="px-2 py-1 text-xs rounded-lg bg-red-600 text-white disabled:opacity-50">確定刪除？</button>
              ) : (
                <button onClick={() => setConfirmId(r.id)} disabled={busy}
                  className="px-2 py-1 text-xs rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-50">刪除</button>
              )}
            </div>
          </div>
        ))}
      </div>

      <LeaveSettlement uid={uid} recordsVersion={(records || []).map((r) => `${r.id}:${r.hours}:${r.leave_date}`).join(',')} />
    </div>
  )
}
