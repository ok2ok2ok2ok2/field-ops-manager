/**
 * 離職試算 — 依到職日（週年制）算離職當期的法定特休與未休折算
 * 版本: v1.0
 * 日期: 2026-12-07
 * 檔案: src/components/LeaveSettlement.jsx
 *
 * 規則在 src/lib/leave.js settleOnLeave。到職日存 leave_settings；月薪只在畫面上算，不存。
 */

import { useState } from 'react'
import useSWR from 'swr'
import toast from 'react-hot-toast'
import { getHireDate, saveHireDate, getLeaveRecordsBetween } from '../api/leave'
import { settleOnLeave, anniversaryPeriod, fmtHours, START_YEAR } from '../lib/leave'

const pad = (n) => String(n).padStart(2, '0')
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

function errText(e) {
  if (e?.code === 'PGRST205' || e?.code === '42P01') return '資料表尚未建立，請先執行 files/leave_settings.sql'
  return e?.message || String(e)
}

export default function LeaveSettlement({ uid, recordsVersion }) {
  const { data: hire, error: hErr, mutate } = useSWR(uid ? ['leave-hire', uid] : null, getHireDate)
  const [hireInput, setHireInput] = useState('')
  const [editing, setEditing] = useState(false)
  const [leaveDate, setLeaveDate] = useState(today())
  const [salary, setSalary] = useState('')
  const [busy, setBusy] = useState(false)

  const period = hire ? anniversaryPeriod(hire, leaveDate) : null
  const { data: recs, error: rErr } = useSWR(
    uid && period ? ['leave-settle', uid, period.start, leaveDate, recordsVersion] : null,
    () => getLeaveRecordsBetween(period.start, leaveDate))

  async function save(e) {
    e.preventDefault()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hireInput)) return toast.error('請選到職日')
    setBusy(true)
    try {
      await saveHireDate(hireInput)
      await mutate()
      setEditing(false)
      toast.success('已儲存到職日')
    } catch (err) {
      toast.error('儲存失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
  const err = hErr || rErr
  const r = hire && recs ? settleOnLeave({ hireDate: hire, leaveDate, records: recs, monthlySalary: salary }) : null

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
      <h2 className="text-sm font-bold text-gray-700">離職試算（勞基法第 38 條）</h2>
      {err && <p className="text-sm text-red-600 break-words">載入失敗：{errText(err)}</p>}

      {!hErr && hire !== undefined && (!hire || editing) && (
        <form onSubmit={save} className="flex items-end gap-2 flex-wrap">
          <label className="text-xs text-gray-500">到職日
            <input type="date" value={hireInput} onChange={(e) => setHireInput(e.target.value)} className={input} />
          </label>
          <button type="submit" disabled={busy}
            className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">儲存</button>
          {editing && <button type="button" onClick={() => setEditing(false)}
            className="px-3 py-2 text-sm rounded-lg text-gray-600 hover:bg-gray-100">取消</button>}
        </form>
      )}

      {hire && !editing && (
        <>
          <p className="text-sm text-gray-700">到職日 {hire}
            <button onClick={() => { setHireInput(hire); setEditing(true) }} className="ml-2 text-xs text-blue-600">修改</button>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-500">預計離職日
              <input type="date" value={leaveDate} min={hire} onChange={(e) => setLeaveDate(e.target.value)} className={input} />
            </label>
            <label className="text-xs text-gray-500">月薪（選填，不儲存）
              <input type="number" min="0" inputMode="numeric" value={salary} placeholder="算金額用"
                onChange={(e) => setSalary(e.target.value)} className={input} />
            </label>
          </div>

          {leaveDate && !period && <p className="text-sm text-gray-600">離職時年資未滿半年，依法沒有特休。</p>}
          {r?.period && (
            <div className="text-sm text-gray-800 space-y-1">
              <p>離職當期：{r.period.start} ～ 離職日（年資滿 {r.period.seniority} 年），法定 <b>{r.period.days} 天</b></p>
              <p>當期已請 {fmtHours(r.used)}</p>
              <p className="text-base">未休可折算 <b className="text-green-700">{fmtHours(r.unused)}</b>
                {r.amount != null && <>，約 <b className="text-green-700">{r.amount.toLocaleString()} 元</b></>}</p>
              {r.over > 0 && <p className="text-red-600">當期多請了 {fmtHours(r.over)}（超過法定天數，可能是公司曆年制先給的）</p>}
              {r.period.start < `${START_YEAR}-01-01` && (
                <p className="text-amber-700">⚠ 當期從 {r.period.start} 開始，{START_YEAR} 年以前的請假沒有記在這裡，已請時數可能少算</p>
              )}
              <p className="text-xs text-gray-400 pt-1">
                只算離職日所在的週年年度，之前年度視為已休完或已結清；遞延到下一年的天數沒有算進來。
                金額＝未休時數 × 月薪 ÷ 30 ÷ 8，以離職前一個月正常工資為準。僅供參考，實際以公司結算為準。
              </p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
