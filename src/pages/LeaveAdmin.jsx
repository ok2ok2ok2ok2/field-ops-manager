/**
 * 特休管理（全員）— 取代 NAS「☺特休\115 特休.xlsx」：每人每年各假別總數、使用紀錄、剩餘
 * 版本: v1.3
 * 日期: 2026-12-11
 * 檔案: src/pages/LeaveAdmin.jsx
 *
 * v1.3：📅 日曆匯入（維興專用日曆「XX請假」→ 判斷人／時數／假別，預覽後寫入，同一行程不重複）；
 *       人員加暱稱（日曆上的叫法）與離職日
 * v1.2：勞基法規則可在網頁上改（存 leave_admin_settings；改前預覽各人法定時數變化、可恢復程式內建）
 * v1.1：⚖️ 勞基法檢核（法定時數、低於法定、上年剩未遞延、年度結束未休；可一鍵套用法定）
 *
 * 資料表：files/leave_admin_tables.sql；解析／版面：src/lib/leaveAdmin.js；匯出：src/lib/leaveAdminExport.js
 * 匯入＝NAS 版面 xlsx，按年度整年覆蓋；匯出＝同版面（一年一張、剩餘欄用公式），檔名「115 特休.xlsx」。
 * 個人的 /leave（特休紀錄）是另一套表，互不影響。
 */

import { useState, useMemo, useRef } from 'react'
import useSWR from 'swr'
import toast from 'react-hot-toast'
import * as XLSX from 'xlsx'
import { useAuth } from '../contexts/AuthContext'
import {
  getPeople, savePerson, deletePerson, getYears, getYearData, saveAccount, deleteAccount,
  saveEntry, deleteEntry, createAccounts, importYear, getLawRule, saveLawRule, importCalendarLeaves,
} from '../api/leaveAdmin'
import { getCompanyEvents } from '../api/companyCalendar'
import { getHolidays } from '../lib/twHolidays'
import {
  DEFAULT_KIND, KIND_OPTIONS, accountBalance, unitLabel, fmtEntryDate, parseLeaveWorkbook, gridFromSheet,
  lawCheck, fmtSeniority, calEventToLeave, matchPerson, splitRange,
} from '../lib/leaveAdmin'
import { calendarYearHours, lawDays, LAW } from '../lib/leave'
import { downloadLeaveWorkbook } from '../lib/leaveAdminExport'

const input = 'border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
const card = 'bg-white rounded-xl border border-gray-200'
const btn = 'px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50'
const btnPrimary = 'px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50'

function errText(e) {
  const code = e?.code
  if (code === 'PGRST205' || code === '42P01') return '資料表尚未建立，請先執行 files/leave_admin_tables.sql'
  if (code === '23505') return '重複了（同一人同一年同一假別只能一個、姓名不能重複）'
  return e?.message || String(e)
}

const isHalfStep = (n) => Number.isFinite(n) && n >= 0 && (n * 2) % 1 === 0

export default function LeaveAdmin() {
  const { user } = useAuth()
  const uid = user?.id
  const { data: people, error: pErr, mutate: mutP } = useSWR(uid ? ['la-people', uid] : null, getPeople)
  const { data: years, error: yErr, mutate: mutY } = useSWR(uid ? ['la-years', uid] : null, getYears)
  const [pickYear, setPickYear] = useState(null)
  const year = pickYear ?? years?.[0] ?? new Date().getFullYear()
  const { data: yd, error: dErr, mutate: mutD } = useSWR(uid ? ['la-year', uid, year] : null, () => getYearData(year))
  const [selected, setSelected] = useState(null)
  const [modal, setModal] = useState(null)   // 'people' | 'newYear' | { import: [...] }
  const [busy, setBusy] = useState(false)
  const [showLaw, setShowLaw] = useState(false)
  const fileRef = useRef(null)
  const { data: lawRule, mutate: mutL } = useSWR(uid ? ['la-law', uid] : null, getLawRule)
  const law = useMemo(() => (lawRule ? { ...LAW, ...lawRule } : LAW), [lawRule])
  const { data: prevYd } = useSWR(uid && showLaw ? ['la-year', uid, year - 1] : null, () => getYearData(year - 1))

  const loadErr = pErr || yErr || dErr
  const yearList = useMemo(() => [...new Set([...(years || []), year])].sort((a, b) => b - a), [years, year])

  // 每人一列：特休 + 其他假別
  const rows = useMemo(() => {
    if (!people || !yd) return []
    return people.map((p) => {
      const accs = yd.accounts.filter((a) => a.person_id === p.id).map((a) => ({
        ...a, bal: accountBalance(a, yd.entries.filter((e) => e.account_id === a.id)),
      }))
      return { p, main: accs.find((a) => a.kind === DEFAULT_KIND), others: accs.filter((a) => a.kind !== DEFAULT_KIND) }
    }).filter((r) => r.main || r.others.length || r.p.active)
  }, [people, yd])

  const refresh = () => Promise.all([mutP(), mutY(), mutD()])

  async function onFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' })
      const parsed = parseLeaveWorkbook(wb.SheetNames.map((n) => ({ name: n, grid: gridFromSheet(wb.Sheets[n]) })))
        .filter((y) => y.year)
      if (!parsed.length) return toast.error('檔案裡找不到「人員姓名」表頭的工作表')
      setModal({ import: parsed, fileName: f.name })
    } catch (err) {
      toast.error('檔案讀取失敗：' + err.message)
    }
  }

  async function doExport() {
    if (!years?.length) return toast.error('沒有資料可匯出')
    setBusy(true)
    try {
      const all = await Promise.all(years.map((y) => getYearData(y)))
      await downloadLeaveWorkbook({ people, years: all })
      toast.success(`已匯出 ${years.join('、')} 年`)
    } catch (err) {
      toast.error('匯出失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  const selRow = rows.find((r) => r.p.id === selected)

  return (
    <div className="p-4 max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold text-gray-800">🗂️ 特休管理</h1>
          <select value={year} onChange={(e) => { setPickYear(Number(e.target.value)); setSelected(null) }}
            className={input}>
            {yearList.map((y) => <option key={y} value={y}>{y}（{y - 1911}）</option>)}
          </select>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button className={`${btn} ${showLaw ? 'bg-blue-50 border-blue-300' : ''}`} onClick={() => setShowLaw((v) => !v)}>⚖️ 勞基法</button>
          <button className={btn} onClick={() => setModal('newYear')} disabled={!people}>＋ 新增年度</button>
          <button className={btn} onClick={() => setModal('people')} disabled={!people}>👥 人員</button>
          <button className={btn} onClick={() => setModal('cal')} disabled={!people || !yd}>📅 日曆匯入</button>
          <button className={btn} onClick={() => fileRef.current?.click()}>📥 匯入</button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={onFile} className="hidden" />
          <button className={btn} onClick={doExport} disabled={busy}>{busy ? '匯出中…' : '📤 匯出'}</button>
        </div>
      </div>

      {loadErr && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 break-words">
          載入失敗：{errText(loadErr)}
        </div>
      )}

      {!loadErr && (!people || !yd) && <div className="text-center text-sm text-gray-400 py-8">載入中…</div>}

      {people && yd && rows.length === 0 && (
        <div className={`${card} p-6 text-center text-sm text-gray-500`}>
          還沒有資料。按「📥 匯入」選 NAS 上的「115 特休.xlsx」，或先到「👥 人員」新增，再「＋ 新增年度」。
        </div>
      )}

      {showLaw && people && yd && (
        <LawPanel year={year} people={people} yd={yd} prevYd={prevYd} onChanged={refresh}
          law={law} custom={!!lawRule} onLawSaved={() => mutL()} />
      )}

      {rows.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-xs">
                <th className="px-3 py-2 text-left">人員</th>
                <th className="px-3 py-2 text-right">特休總數</th>
                <th className="px-3 py-2 text-right">已休</th>
                <th className="px-3 py-2 text-right">剩餘</th>
                <th className="px-3 py-2 text-left">其他假別（剩餘）</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, main, others }) => (
                <tr key={p.id} onClick={() => setSelected(selected === p.id ? null : p.id)}
                  className={`border-t border-gray-100 cursor-pointer ${selected === p.id ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                  <td className="px-3 py-2 font-medium text-gray-800 whitespace-nowrap">
                    {p.name}{!p.active && <span className="ml-1 text-xs text-gray-400">（停用）</span>}
                  </td>
                  <td className="px-3 py-2 text-right">{main ? main.bal.total : '—'}</td>
                  <td className="px-3 py-2 text-right">{main ? main.bal.used : '—'}</td>
                  <td className={`px-3 py-2 text-right font-bold ${main?.bal.left < 0 ? 'text-red-600' : 'text-gray-800'}`}>
                    {main ? main.bal.left : '—'}
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-600">
                    {others.map((a) => (
                      <span key={a.id} className="inline-block mr-2 px-2 py-0.5 rounded-full bg-gray-100 whitespace-nowrap">
                        {a.kind} {a.bal.left} {unitLabel(a.unit)}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-1.5 text-[11px] text-gray-400 border-t border-gray-100">單位：小時（以天計的假別另標）。點一列看明細、編輯。</div>
        </div>
      )}

      {selRow && yd && (
        <PersonDetail key={`${selRow.p.id}-${year}`} person={selRow.p} year={year} yd={yd} onChanged={refresh} />
      )}

      {modal === 'people' && <PeopleModal people={people} onClose={() => setModal(null)} onChanged={refresh} />}
      {modal === 'newYear' && (
        <NewYearModal people={people} years={years || []} law={law} onClose={() => setModal(null)}
          onDone={async (y) => { await refresh(); setPickYear(y); setModal(null) }} />
      )}
      {modal === 'cal' && people && yd && (
        <CalImportModal year={year} people={people} yd={yd} onClose={() => setModal(null)}
          onDone={async () => { await refresh(); setModal(null) }} />
      )}
      {modal?.import && (
        <ImportModal data={modal.import} fileName={modal.fileName} existingYears={years || []} people={people || []}
          onClose={() => setModal(null)}
          onDone={async (y) => { await refresh(); setPickYear(y); setSelected(null); setModal(null) }} />
      )}
    </div>
  )
}

/* ========== 勞基法檢核 ========== */

const LEVEL_STYLE = {
  ok: ['✅', 'text-green-700'], warn: ['🟡', 'text-amber-700'], low: ['🔴', 'text-red-600'],
  none: ['⚪', 'text-gray-500'], nohire: ['⚪', 'text-gray-500'],
}

/** 規則表 → 顯示用 [區間, 天數] */
function lawRows(law) {
  const lbl = (y) => (y < 1 ? `${Math.round(y * 12)} 個月` : `${y} 年`)
  return law.table.map(([y, d], i) => {
    const next = law.table[i + 1]?.[0]
    return [next ? `滿 ${lbl(y)}～未滿 ${lbl(next)}` : `滿 ${lbl(y)}`,
      law.extraFrom && y >= law.extraFrom ? `${d} 天，之後每年 +1（最多 ${law.max} 天）` : `${d} 天`]
  })
}

function LawPanel({ year, people, yd, prevYd, onChanged, law, custom, onLawSaved }) {
  const [busy, setBusy] = useState(false)
  const [showTable, setShowTable] = useState(false)
  const [editing, setEditing] = useState(false)
  const yearEnded = year < new Date().getFullYear()

  const list = people.map((p) => {
    const acc = yd.accounts.find((a) => a.person_id === p.id && a.kind === DEFAULT_KIND)
    const bal = acc ? accountBalance(acc, yd.entries.filter((e) => e.account_id === acc.id)) : null
    const pa = prevYd?.accounts.find((a) => a.person_id === p.id && a.kind === DEFAULT_KIND)
    const prevLeft = pa ? accountBalance(pa, prevYd.entries.filter((e) => e.account_id === pa.id)).left : null
    const chk = lawCheck({ hire_date: p.hire_date, year, total: acc ? Number(acc.total) : null, prevLeft, left: bal?.left, yearEnded, law })
    return { p, acc, prevLeft, chk }
  }).filter((x) => x.acc || x.p.active)
  const lows = list.filter((x) => x.chk.level === 'low')

  async function apply(items, withPrev) {
    setBusy(true)
    try {
      for (const { p, acc, prevLeft, chk } of items) {
        const total = chk.law + (withPrev && prevLeft > 0 ? prevLeft : 0)
        if (acc) await saveAccount({ ...acc, total })
        else await saveAccount({ person_id: p.id, year, kind: DEFAULT_KIND, unit: 'hour', total, note: '' })
      }
      await onChanged()
      toast.success(`已更新 ${items.length} 人`)
    } catch (err) {
      toast.error('更新失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="px-4 py-3 bg-amber-50 border-b border-amber-100 text-sm text-gray-700 space-y-1">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <b>⚖️ {year} 年特休 × {law.name}（{law.version}）
            {custom && <span className="ml-2 px-1.5 py-0.5 text-[11px] font-normal rounded bg-blue-100 text-blue-700">自訂規則</span>}
          </b>
          <div className="flex gap-3 text-xs">
            <a href={law.url} target="_blank" rel="noreferrer" className="text-blue-600 underline">查條文</a>
            <a href={law.rulesUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">施行細則第 24 條</a>
            <button onClick={() => setShowTable((v) => !v)} className="text-blue-600">{showTable ? '收起規則' : '看規則'}</button>
            <button onClick={() => { setEditing((v) => !v); setShowTable(false) }} className="text-blue-600">✏️ 改規則</button>
          </div>
        </div>
        <div className="text-xs text-gray-500">
          法定時數＝依到職日、曆年按月份比例（勞動部函釋：曆年制可分段按比例給，但不得少於法定）。
          條文 {law.checkedAt} 查過；修法時按「✏️ 改規則」照新條文改。
        </div>
        {showTable && (
          <div className="mt-2 grid sm:grid-cols-2 gap-3 text-xs">
            <table className="bg-white rounded border border-amber-100">
              <tbody>{lawRows(law).map(([a, b]) => (
                <tr key={a} className="border-t border-amber-50"><td className="px-2 py-1 text-gray-500">{a}</td><td className="px-2 py-1">{b}</td></tr>
              ))}</tbody>
            </table>
            <ul className="list-disc pl-4 space-y-0.5 text-gray-600">
              <li>年度終結未休：經勞工提出、雇主同意可遞延一年；沒遞延或遞延後仍未休 → 折發工資（年度終結後 30 日內）</li>
              <li>契約終止：未休日數一律結算工資，依到職日（週年制）算（自請離職也一樣）</li>
              <li>日工資＝前一個月正常工資 ÷ 30；特休日期原則由勞工排定</li>
              <li>例：滿 3 年法定 {lawDays(3, law)} 天＝{lawDays(3, law) * 8} 小時</li>
            </ul>
          </div>
        )}
        {editing && (
          <LawEditor law={law} custom={custom} year={year} people={people}
            onClose={() => setEditing(false)} onSaved={async () => { await onLawSaved(); setEditing(false) }} />
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-gray-500 bg-gray-50">
            <th className="px-3 py-2 text-left">人員</th><th className="px-2 py-2 text-left">到職日</th>
            <th className="px-2 py-2 text-left">{year} 年底年資</th><th className="px-2 py-2 text-right">法定</th>
            <th className="px-2 py-2 text-right">表上總數</th><th className="px-2 py-2 text-right">{year - 1} 剩</th>
            <th className="px-2 py-2 text-left">檢核</th><th /></tr></thead>
          <tbody>
            {list.map(({ p, acc, prevLeft, chk }) => {
              const [icon, color] = LEVEL_STYLE[chk.level]
              const canLaw = chk.law !== null && chk.law > 0 && (!acc || Number(acc.total) < chk.law)   // 只補到法定，不往下砍
              const canPrev = chk.law !== null && prevLeft > 0 && (!acc || Number(acc.total) !== chk.law + prevLeft)
              return (
                <tr key={p.id} className="border-t border-gray-100 align-top">
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{p.name}</td>
                  <td className="px-2 py-2 text-gray-500 whitespace-nowrap">{p.hire_date || '—'}</td>
                  <td className="px-2 py-2 text-gray-500 whitespace-nowrap">{fmtSeniority(chk.seniority)}</td>
                  <td className="px-2 py-2 text-right">{chk.law ?? '—'}</td>
                  <td className="px-2 py-2 text-right font-bold">{acc ? Number(acc.total) : '—'}</td>
                  <td className="px-2 py-2 text-right text-gray-500">{prevLeft ?? '—'}</td>
                  <td className={`px-2 py-2 text-xs ${color}`}>{chk.msgs.map((m) => <div key={m}>{icon} {m}</div>)}</td>
                  <td className="px-2 py-2 text-right whitespace-nowrap">
                    {canLaw && <button disabled={busy} onClick={() => apply([{ p, acc, prevLeft, chk }], false)}
                      className="px-2 py-0.5 text-xs rounded text-blue-600 hover:bg-blue-50">{acc ? `改成法定 ${chk.law}` : `建立（${chk.law}）`}</button>}
                    {canPrev && <button disabled={busy} onClick={() => apply([{ p, acc, prevLeft, chk }], true)}
                      className="block px-2 py-0.5 text-xs rounded text-blue-600 hover:bg-blue-50">法定＋遞延 {chk.law + prevLeft}</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {lows.length > 0 && (
        <div className="px-4 py-2 border-t border-gray-100 flex items-center justify-between gap-2 bg-red-50">
          <span className="text-xs text-red-700">{lows.length} 人低於法定：{lows.map((x) => x.p.name).join('、')}（先確認到職日沒填錯）</span>
          <button disabled={busy} onClick={() => apply(lows, false)} className="px-3 py-1 text-xs rounded-lg bg-red-600 text-white disabled:opacity-50">全部改成法定</button>
        </div>
      )}
    </div>
  )
}

/* ========== 勞基法規則編輯 ========== */

const todayYmd = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

function LawEditor({ law, custom, year, people, onClose, onSaved }) {
  const [rows, setRows] = useState(() => law.table.map(([y, d]) => ({ y: String(y), d: String(d) })))
  const [extraFrom, setExtraFrom] = useState(law.extraFrom ? String(law.extraFrom) : '')
  const [max, setMax] = useState(law.max ? String(law.max) : '')
  const [version, setVersion] = useState(law.version)
  const [checkedAt, setCheckedAt] = useState(todayYmd())
  const [busy, setBusy] = useState(false)

  // 驗證 → { err, draft }
  const { err, draft } = useMemo(() => {
    const table = rows.filter((r) => r.y !== '' || r.d !== '').map((r) => [Number(r.y), Number(r.d)])
    if (!table.length) return { err: '至少要一列' }
    for (const [y, d] of table) {
      if (!(y > 0) || y > 60) return { err: '「滿幾年」要大於 0（未滿一年用小數：0.25＝3 個月、0.5＝6 個月）' }
      if (!Number.isFinite(d) || d < 0 || (d * 2) % 1) return { err: '天數要 0 以上、最小 0.5' }
    }
    for (let i = 1; i < table.length; i++) if (table[i][0] <= table[i - 1][0]) return { err: '「滿幾年」要由小到大、不能重複' }
    const ef = extraFrom === '' ? null : Number(extraFrom)
    if (ef !== null && !table.some(([y]) => y === ef)) return { err: '「每年加 1 天」的起算年資要是表裡的某一列' }
    const mx = max === '' ? null : Number(max)
    if (ef !== null && !(mx >= table.find(([y]) => y === ef)[1])) return { err: '上限天數要 ≥ 起算那列的天數' }
    if (!version.trim()) return { err: '請填條文版本（例 113-07-31 修正）' }
    return { draft: { ...law, table, extraFrom: ef, max: mx, version: version.trim(), checkedAt } }
  }, [rows, extraFrom, max, version, checkedAt, law])

  // 預覽：今年各人法定時數變化
  const diff = draft ? people.filter((p) => p.active && p.hire_date).map((p) => ({
    name: p.name, before: calendarYearHours(p.hire_date, year, law), after: calendarYearHours(p.hire_date, year, draft),
  })) : []

  async function save(next) {
    setBusy(true)
    try {
      await saveLawRule(next && { version: next.version, checkedAt: next.checkedAt, table: next.table, extraFrom: next.extraFrom, max: next.max })
      toast.success(next ? '已儲存規則' : '已恢復程式內建規則')
      await onSaved()
    } catch (e) {
      toast.error('儲存失敗：' + errText(e))
    } finally {
      setBusy(false)
    }
  }

  const setRow = (i, patch) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)))

  return (
    <div className="mt-2 bg-white rounded-lg border border-amber-200 p-3 space-y-3 text-xs">
      <div className="text-gray-600">照勞動部公布的新條文改。改完先看下面「{year} 年法定時數變化」再儲存；只影響這個面板的檢核與新增年度的預填，不會改到任何人已填的總數。</div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <table className="w-full">
            <thead><tr className="text-gray-500"><th className="text-left py-1">滿幾年（小數＝月）</th><th className="text-left">天數</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="py-0.5 pr-2"><input type="number" step="0.25" value={r.y} onChange={(e) => setRow(i, { y: e.target.value })} className={`${input} w-24`} />
                    {Number(r.y) > 0 && Number(r.y) < 1 && <span className="ml-1 text-gray-400">{Math.round(Number(r.y) * 12)} 個月</span>}</td>
                  <td className="pr-2"><input type="number" step="0.5" value={r.d} onChange={(e) => setRow(i, { d: e.target.value })} className={`${input} w-20`} /></td>
                  <td><button onClick={() => setRows(rows.filter((_, k) => k !== i))} className="text-red-500 px-1">✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => setRows([...rows, { y: '', d: '' }])} className="mt-1 text-blue-600">＋ 加一列</button>
        </div>
        <div className="space-y-2">
          <label className="block text-gray-500">滿幾年起每年 +1 天（空白＝不加）
            <input type="number" value={extraFrom} onChange={(e) => setExtraFrom(e.target.value)} className={`${input} block w-24`} />
          </label>
          <label className="block text-gray-500">最多幾天
            <input type="number" value={max} onChange={(e) => setMax(e.target.value)} className={`${input} block w-24`} />
          </label>
          <label className="block text-gray-500">條文版本
            <input value={version} onChange={(e) => setVersion(e.target.value)} className={`${input} block w-full`} />
          </label>
          <label className="block text-gray-500">查證日期
            <input type="date" value={checkedAt} onChange={(e) => setCheckedAt(e.target.value)} className={`${input} block`} />
          </label>
        </div>
      </div>

      {err && <div className="text-red-600">⚠ {err}</div>}
      {draft && (
        <div>
          <div className="text-gray-500 mb-1">{year} 年法定時數變化：</div>
          <div className="flex flex-wrap gap-2">
            {diff.map((d) => (
              <span key={d.name} className={`px-2 py-0.5 rounded-full ${d.before !== d.after ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-500'}`}>
                {d.name} {d.before}{d.before !== d.after && ` → ${d.after}`}
              </span>
            ))}
            {!diff.length && <span className="text-gray-400">（沒有填到職日的在職人員）</span>}
          </div>
        </div>
      )}

      <div className="flex justify-between gap-2">
        <button disabled={busy || !custom} onClick={() => save(null)} className="px-3 py-1.5 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-40"
          title={`程式內建：${LAW.version}`}>恢復程式內建（{LAW.version}）</button>
        <div className="flex gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-gray-500">取消</button>
          <button disabled={busy || !draft} onClick={() => save(draft)} className={btnPrimary}>儲存規則</button>
        </div>
      </div>
    </div>
  )
}

/* ========== 一個人的明細 ========== */

function PersonDetail({ person, year, yd, onChanged }) {
  const accs = yd.accounts.filter((a) => a.person_id === person.id)
    .sort((a, b) => (a.kind === DEFAULT_KIND ? -1 : 0) - (b.kind === DEFAULT_KIND ? -1 : 0) || a.kind.localeCompare(b.kind))
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ kind: accs.length ? '補休' : DEFAULT_KIND, unit: 'hour', total: '', note: '' })
  const [busy, setBusy] = useState(false)

  async function addAccount(e) {
    e.preventDefault()
    const total = Number(form.total)
    if (!form.kind.trim()) return toast.error('假別不能空白')
    if (!isHalfStep(total)) return toast.error('總數請填 0 以上、最小 0.5')
    setBusy(true)
    try {
      await saveAccount({ person_id: person.id, year, kind: form.kind, unit: form.unit, total, note: form.note })
      await onChanged()
      setAdding(false)
      toast.success('已新增假別')
    } catch (err) {
      toast.error('新增失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-gray-800">{person.name} · {year} 年
          {person.hire_date && <span className="ml-2 text-xs font-normal text-gray-500">到職 {person.hire_date}</span>}
          {person.resign_date && <span className="ml-2 text-xs font-normal text-red-500">離職 {person.resign_date}</span>}
        </h2>
        <button className={btn} onClick={() => setAdding((v) => !v)}>＋ 新增假別</button>
      </div>

      {adding && (
        <form onSubmit={addAccount} className={`${card} p-3 flex flex-wrap items-end gap-2`}>
          <label className="text-xs text-gray-500">假別
            <input list="la-kinds" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}
              className={`${input} block w-32`} />
            <datalist id="la-kinds">{KIND_OPTIONS.map((k) => <option key={k} value={k} />)}</datalist>
          </label>
          <label className="text-xs text-gray-500">單位
            <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className={`${input} block`}>
              <option value="hour">小時</option><option value="day">天</option>
            </select>
          </label>
          <label className="text-xs text-gray-500">年初總數
            <input type="number" step="0.5" min="0" value={form.total}
              onChange={(e) => setForm({ ...form, total: e.target.value })} className={`${input} block w-24`} />
          </label>
          <label className="text-xs text-gray-500 flex-1 min-w-32">備註
            <input value={form.note} placeholder="例 2026-2030 內休完"
              onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${input} block w-full`} />
          </label>
          <button type="submit" disabled={busy} className={btnPrimary}>新增</button>
        </form>
      )}

      {accs.length === 0 && <div className={`${card} p-4 text-sm text-gray-500`}>{year} 年還沒有假別，按「＋ 新增假別」。</div>}
      {accs.map((a) => (
        <AccountCard key={a.id} account={a} year={year}
          entries={yd.entries.filter((e) => e.account_id === a.id)} onChanged={onChanged} />
      ))}
    </div>
  )
}

const emptyEntry = () => ({ id: null, date_from: '', date_to: '', amount: '', note: '', date_text: '' })

function AccountCard({ account: a, year, entries, onChanged }) {
  const bal = useMemo(() => accountBalance(a, entries), [a, entries])
  const u = unitLabel(a.unit)
  const [editHead, setEditHead] = useState(false)
  const [head, setHead] = useState({ total: String(a.total), note: a.note, kind: a.kind, unit: a.unit })
  const [form, setForm] = useState(emptyEntry)
  const [confirm, setConfirm] = useState(null)   // entry id 或 'account'
  const [busy, setBusy] = useState(false)

  async function wrap(fn, ok) {
    setBusy(true)
    try { await fn(); await onChanged(); if (ok) toast.success(ok); return true } catch (err) {
      toast.error(errText(err)); return false
    } finally { setBusy(false); setConfirm(null) }
  }

  async function saveHead(e) {
    e.preventDefault()
    const total = Number(head.total)
    if (!isHalfStep(total)) return toast.error('總數請填 0 以上、最小 0.5')
    if (await wrap(() => saveAccount({ ...a, ...head, total }), '已更新')) setEditHead(false)
  }

  async function submitEntry(e) {
    e.preventDefault()
    const amount = Number(form.amount)
    if (!(amount > 0) || !isHalfStep(amount)) return toast.error(`使用${u}數請填大於 0、最小 0.5`)
    if (!form.date_from && !form.date_text) return toast.error('請填日期')
    if (form.date_to && form.date_from && form.date_to < form.date_from) return toast.error('迄日早於起日')
    const seq = form.id ? undefined : Math.max(-1, ...entries.map((x) => x.seq ?? 0)) + 1
    const row = { ...form, account_id: a.id, amount, date_text: form.date_from ? '' : form.date_text }
    if (form.id) row.seq = entries.find((x) => x.id === form.id)?.seq ?? 0
    else row.seq = seq
    if (await wrap(() => saveEntry(row), form.id ? '已更新' : '已新增')) setForm(emptyEntry())
  }

  function edit(e) {
    setForm({
      id: e.id, date_from: e.date_from || '', date_to: e.date_to && e.date_to !== e.date_from ? e.date_to : '',
      amount: String(e.amount), note: e.note || '', date_text: e.date_text || '',
    })
  }

  const overBy = (() => {
    const own = form.id ? Number(entries.find((x) => x.id === form.id)?.amount || 0) : 0
    const left = bal.left + own - Number(form.amount || 0)
    return left < 0 ? -left : 0
  })()

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="flex items-start justify-between gap-2 px-4 py-3 bg-gray-50 border-b border-gray-100">
        <div>
          <div className="font-bold text-gray-800">{a.kind}
            {a.note && <span className="ml-2 text-xs font-normal text-gray-500">{a.note}</span>}
          </div>
          <div className="text-sm text-gray-600 mt-0.5">
            總 {bal.total} · 已用 {bal.used} · 剩 <b className={bal.left < 0 ? 'text-red-600' : 'text-gray-800'}>{bal.left}</b> {u}
            {a.unit === 'hour' && bal.left >= 8 && <span className="text-xs text-gray-400">（約 {Math.floor(bal.left / 8)} 天 {bal.left % 8} 小時）</span>}
          </div>
        </div>
        <div className="flex gap-1 flex-shrink-0">
          <button onClick={() => setEditHead((v) => !v)} className="px-2 py-1 text-xs rounded-lg text-blue-600 hover:bg-blue-50">修改</button>
          {confirm === 'account' ? (
            <button onClick={() => wrap(() => deleteAccount(a.id), '已刪除假別')} disabled={busy}
              className="px-2 py-1 text-xs rounded-lg bg-red-600 text-white">確定刪除整個假別＋{entries.length} 筆？</button>
          ) : (
            <button onClick={() => setConfirm('account')} className="px-2 py-1 text-xs rounded-lg text-red-600 hover:bg-red-50">刪除</button>
          )}
        </div>
      </div>

      {editHead && (
        <form onSubmit={saveHead} className="flex flex-wrap items-end gap-2 px-4 py-3 border-b border-gray-100">
          <label className="text-xs text-gray-500">假別
            <input value={head.kind} onChange={(e) => setHead({ ...head, kind: e.target.value })} className={`${input} block w-28`} />
          </label>
          <label className="text-xs text-gray-500">單位
            <select value={head.unit} onChange={(e) => setHead({ ...head, unit: e.target.value })} className={`${input} block`}>
              <option value="hour">小時</option><option value="day">天</option>
            </select>
          </label>
          <label className="text-xs text-gray-500">年初總數（含遞延）
            <input type="number" step="0.5" min="0" value={head.total}
              onChange={(e) => setHead({ ...head, total: e.target.value })} className={`${input} block w-24`} />
          </label>
          <label className="text-xs text-gray-500 flex-1 min-w-32">備註
            <input value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} className={`${input} block w-full`} />
          </label>
          <button type="submit" disabled={busy} className={btnPrimary}>儲存</button>
        </form>
      )}

      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-gray-400">
            <th className="px-4 py-1.5 text-left">日期</th>
            <th className="px-2 py-1.5 text-right">使用</th>
            <th className="px-2 py-1.5 text-right">剩餘</th>
            <th className="px-2 py-1.5 text-left">備註</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {bal.rows.map((e) => {
            const odd = e.date_from && e.date_from.slice(0, 4) !== String(year)
            return (
              <tr key={e.id} className={`border-t border-gray-100 ${form.id === e.id ? 'bg-yellow-50' : ''}`}>
                <td className="px-4 py-1.5 whitespace-nowrap">
                  {fmtEntryDate(e)}
                  {odd && <span title={`${e.date_from} 不在 ${year} 年，可能打錯年份`} className="ml-1 text-amber-600">⚠ {e.date_from.slice(0, 4)}</span>}
                </td>
                <td className="px-2 py-1.5 text-right">{Number(e.amount)}</td>
                <td className={`px-2 py-1.5 text-right ${e.left < 0 ? 'text-red-600' : 'text-gray-500'}`}>{e.left}</td>
                <td className="px-2 py-1.5 text-xs text-gray-500 break-words">{e.note}</td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  <button onClick={() => edit(e)} className="px-2 py-0.5 text-xs rounded text-blue-600 hover:bg-blue-50">編輯</button>
                  {confirm === e.id ? (
                    <button onClick={() => wrap(() => deleteEntry(e.id), '已刪除')} disabled={busy}
                      className="px-2 py-0.5 text-xs rounded bg-red-600 text-white">確定？</button>
                  ) : (
                    <button onClick={() => setConfirm(e.id)} className="px-2 py-0.5 text-xs rounded text-red-600 hover:bg-red-50">刪除</button>
                  )}
                </td>
              </tr>
            )
          })}
          {bal.rows.length === 0 && <tr><td colSpan={5} className="px-4 py-3 text-xs text-gray-400">還沒有紀錄</td></tr>}
        </tbody>
      </table>

      <form onSubmit={submitEntry} className="flex flex-wrap items-end gap-2 px-4 py-3 border-t border-gray-200 bg-gray-50">
        <label className="text-xs text-gray-500">{form.id ? '編輯：日期' : '日期'}
          <input type="date" value={form.date_from} onChange={(e) => setForm({ ...form, date_from: e.target.value })}
            className={`${input} block`} />
        </label>
        <label className="text-xs text-gray-500">到（連休才填）
          <input type="date" value={form.date_to} min={form.date_from || undefined}
            onChange={(e) => setForm({ ...form, date_to: e.target.value })} className={`${input} block`} />
        </label>
        <label className="text-xs text-gray-500">使用{u}數
          <input type="number" step="0.5" min="0.5" value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })} className={`${input} block w-20`} />
        </label>
        <div className="flex gap-1 pb-0.5">
          {(a.unit === 'hour' ? [8, 4.5, 3.5, 1] : [1, 0.5]).map((n) => (
            <button key={n} type="button" onClick={() => setForm({ ...form, amount: String(n) })}
              className="px-2 py-1 text-xs rounded-full border border-gray-300 hover:bg-white">{n}</button>
          ))}
        </div>
        <label className="text-xs text-gray-500 flex-1 min-w-28">備註
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${input} block w-full`} />
        </label>
        {form.id && <button type="button" onClick={() => setForm(emptyEntry())} className="px-3 py-2 text-sm text-gray-500">取消</button>}
        <button type="submit" disabled={busy} className={btnPrimary}>{form.id ? '更新' : '新增'}</button>
        {form.date_text && !form.date_from && <p className="w-full text-xs text-amber-600">原日期文字「{form.date_text}」看不懂，填了日期就會取代它</p>}
        {overBy > 0 && <p className="w-full text-xs text-red-600">⚠ 會超過剩餘 {overBy} {u}（仍可儲存）</p>}
      </form>
    </div>
  )
}

/* ========== Modal 外框 ========== */

function Modal({ title, onClose, children, wide }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className={`relative bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} mx-4 p-5 max-h-[85vh] flex flex-col`}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-bold text-gray-800">{title}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

/* ========== 人員 ========== */

const splitAliases = (t) => [...new Set(String(t || '').split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean))]

function PeopleModal({ people, onClose, onChanged }) {
  const [rows, setRows] = useState(() => people.map((p) => ({
    ...p, hire_date: p.hire_date || '', resign_date: p.resign_date || '', aliasText: (p.aliases || []).join('、'),
  })))
  const [newName, setNewName] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const dirty = (r) => {
    const o = people.find((p) => p.id === r.id)
    return o && (o.name !== r.name || (o.hire_date || '') !== r.hire_date || o.sort !== r.sort || o.active !== r.active
      || (o.resign_date || '') !== r.resign_date || (o.aliases || []).join('、') !== splitAliases(r.aliasText).join('、'))
  }

  async function act(fn, ok) {
    setBusy(true)
    try { await fn(); await onChanged(); toast.success(ok) } catch (err) { toast.error(errText(err)) } finally { setBusy(false); setConfirm(null) }
  }

  function move(i, d) {
    const j = i + d
    if (j < 0 || j >= rows.length) return
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]]
    setRows(next.map((r, k) => ({ ...r, sort: k })))
  }

  const set = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  return (
    <Modal title="👥 人員" onClose={onClose} wide>
      <div className="flex-1 overflow-auto border border-gray-200 rounded-lg">
        <table className="w-full text-sm">
          <thead><tr className="bg-gray-50 text-xs text-gray-500">
            <th className="px-2 py-2">順序</th><th className="px-2 py-2 text-left">姓名</th>
            <th className="px-2 py-2 text-left">日曆暱稱</th><th className="px-2 py-2 text-left">到職日</th>
            <th className="px-2 py-2 text-left">離職日</th><th className="px-2 py-2">在職</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className="border-t border-gray-100">
                <td className="px-2 py-1 text-center whitespace-nowrap">
                  <button onClick={() => move(i, -1)} className="px-1 text-gray-400 hover:text-gray-700">▲</button>
                  <button onClick={() => move(i, 1)} className="px-1 text-gray-400 hover:text-gray-700">▼</button>
                </td>
                <td className="px-2 py-1"><input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} className={`${input} w-28`} /></td>
                <td className="px-2 py-1"><input value={r.aliasText} placeholder="小林、阿林" onChange={(e) => set(r.id, { aliasText: e.target.value })} className={`${input} w-28`} /></td>
                <td className="px-2 py-1"><input type="date" value={r.hire_date} onChange={(e) => set(r.id, { hire_date: e.target.value })} className={input} /></td>
                <td className="px-2 py-1"><input type="date" value={r.resign_date}
                  onChange={(e) => set(r.id, { resign_date: e.target.value, ...(e.target.value ? { active: false } : {}) })} className={input} /></td>
                <td className="px-2 py-1 text-center"><input type="checkbox" checked={r.active} onChange={(e) => set(r.id, { active: e.target.checked })} /></td>
                <td className="px-2 py-1 text-right whitespace-nowrap">
                  {confirm === r.id ? (
                    <button disabled={busy} onClick={() => act(() => deletePerson(r.id), `已刪除 ${r.name}`)}
                      className="px-2 py-1 text-xs rounded bg-red-600 text-white">連同所有年度紀錄刪除？</button>
                  ) : (
                    <button onClick={() => setConfirm(r.id)} className="px-2 py-1 text-xs rounded text-red-600 hover:bg-red-50">刪除</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-gray-400 mt-1">日曆暱稱＝日曆上「小林請假」的「小林」，多個用頓號或逗號隔開。填離職日會自動取消「在職」，就不會出現在新增年度；刪除會連同所有年度的假別與紀錄一起刪掉。</p>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <input value={newName} placeholder="新人員姓名" onChange={(e) => setNewName(e.target.value)} className={`${input} w-32`} />
        <button className={btn} disabled={busy || !newName.trim()}
          onClick={() => act(async () => { await savePerson({ name: newName, sort: rows.length }); setNewName('') }, '已新增')}>＋ 新增</button>
        <div className="flex-1" />
        <button className={btnPrimary} disabled={busy || !rows.some(dirty)}
          onClick={() => act(async () => { for (const r of rows.filter(dirty)) await savePerson({ ...r, aliases: splitAliases(r.aliasText) }) }, '已儲存')}>
          儲存變更</button>
      </div>
    </Modal>
  )
}

/* ========== 新增年度 ========== */

function NewYearModal({ people, years, law, onClose, onDone }) {
  const [year, setYear] = useState((years[0] ?? new Date().getFullYear() - 1) + 1)
  const prevYear = year - 1
  const { data: prev } = useSWR(['la-year-prev', prevYear], () => getYearData(prevYear))
  const exists = years.includes(Number(year))
  const active = people.filter((p) => p.active && !(p.resign_date && p.resign_date < `${year}-01-01`))
  const [vals, setVals] = useState({})   // person_id → 特休總數字串
  const [carry, setCarry] = useState(true)
  const [busy, setBusy] = useState(false)

  const prevLeft = (pid, kind) => {
    const a = prev?.accounts.find((x) => x.person_id === pid && x.kind === kind)
    return a ? accountBalance(a, prev.entries.filter((e) => e.account_id === a.id)).left : null
  }
  const suggest = (p) => calendarYearHours(p.hire_date, Number(year), law)
  const valOf = (p) => vals[p.id] ?? (suggest(p) != null ? String(suggest(p)) : '')
  const carryList = prev ? prev.accounts.filter((a) => a.kind !== DEFAULT_KIND && active.some((p) => p.id === a.person_id))
    .map((a) => ({ a, left: accountBalance(a, prev.entries.filter((e) => e.account_id === a.id)).left }))
    .filter((x) => x.left > 0) : []

  async function create() {
    const rows = []
    for (const p of active) {
      const v = valOf(p)
      if (v === '') continue
      const n = Number(v)
      if (!isHalfStep(n)) return toast.error(`${p.name} 的時數要 0 以上、最小 0.5`)
      rows.push({ person_id: p.id, kind: DEFAULT_KIND, unit: 'hour', total: n, note: '' })
    }
    if (carry) for (const { a, left } of carryList) rows.push({ person_id: a.person_id, kind: a.kind, unit: a.unit, total: left, note: a.note })
    if (!rows.length) return toast.error('沒有要建立的資料')
    setBusy(true)
    try {
      await createAccounts(Number(year), rows)
      toast.success(`已建立 ${year} 年 ${rows.length} 個假別`)
      await onDone(Number(year))
    } catch (err) {
      toast.error('建立失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="＋ 新增年度" onClose={onClose}>
      <div className="flex items-center gap-2 mb-2">
        <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} className={`${input} w-24`} />
        <span className="text-sm text-gray-600">年（民國 {year - 1911}）</span>
        {exists && <span className="text-xs text-red-600">這年已經有資料，請到該年度直接編輯</span>}
      </div>
      <p className="text-xs text-gray-500 mb-2">特休總數預填「依到職日按月份比例」的法定時數，有遞延請自己加上去；留空＝不建。</p>
      <div className="flex-1 overflow-auto border border-gray-200 rounded-lg">
        <table className="w-full text-sm">
          <thead><tr className="bg-gray-50 text-xs text-gray-500">
            <th className="px-3 py-2 text-left">人員</th><th className="px-2 py-2 text-right">{prevYear} 剩</th>
            <th className="px-2 py-2 text-right">依年資</th><th className="px-2 py-2">{year} 特休總數（小時）</th></tr></thead>
          <tbody>
            {active.map((p) => (
              <tr key={p.id} className="border-t border-gray-100">
                <td className="px-3 py-1">{p.name}</td>
                <td className="px-2 py-1 text-right text-gray-500">{prevLeft(p.id, DEFAULT_KIND) ?? '—'}</td>
                <td className="px-2 py-1 text-right text-gray-500">{suggest(p) ?? <span className="text-[11px]">沒到職日</span>}</td>
                <td className="px-2 py-1 text-center">
                  <input type="number" step="0.5" min="0" value={valOf(p)}
                    onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} className={`${input} w-24`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {carryList.length > 0 && (
        <label className="flex items-start gap-2 text-sm text-gray-700 mt-3">
          <input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} className="mt-1" />
          <span>其他假別帶入 {prevYear} 剩餘：{carryList.map(({ a, left }) =>
            `${people.find((p) => p.id === a.person_id)?.name} ${a.kind} ${left}${unitLabel(a.unit)}`).join('、')}</span>
        </label>
      )}
      <div className="flex justify-end gap-2 mt-3">
        <button onClick={onClose} className="px-4 py-2 text-sm text-gray-500">取消</button>
        <button onClick={create} disabled={busy || exists || !prev} className={btnPrimary}>{busy ? '建立中…' : '建立'}</button>
      </div>
    </Modal>
  )
}

/* ========== 匯入預覽 ========== */

function ImportModal({ data, fileName, existingYears, people, onClose, onDone }) {
  const [pick, setPick] = useState(() => Object.fromEntries(data.map((y) => [y.year, true])))
  const [busy, setBusy] = useState(false)
  const [showWarn, setShowWarn] = useState(false)
  const chosen = data.filter((y) => pick[y.year])
  const warnCount = chosen.reduce((s, y) => s + y.warnings.length, 0)

  async function go() {
    setBusy(true)
    try {
      let ppl = people
      // 舊到新匯入：到職日以最新那年的為準
      for (const y of [...chosen].sort((a, b) => a.year - b.year)) {
        await importYear(y, ppl)
        ppl = await getPeople()
      }
      toast.success(`已匯入 ${chosen.map((y) => y.year).join('、')} 年`)
      await onDone(Math.max(...chosen.map((y) => y.year)))
    } catch (err) {
      toast.error('匯入失敗（可再匯入一次）：' + errText(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="📥 匯入預覽" onClose={busy ? () => {} : onClose} wide>
      <p className="text-sm text-gray-500 mb-2">{fileName}：勾選的年度會<b className="text-red-600">整年覆蓋</b>網頁上的資料；人員依姓名對應，沒有的自動新增。</p>
      <div className="flex-1 overflow-auto space-y-2">
        {data.map((y) => {
          const n = y.accounts.reduce((s, a) => s + a.entries.length, 0)
          const ppl = new Set(y.accounts.map((a) => a.person))
          return (
            <label key={y.year} className={`block border rounded-lg p-3 ${pick[y.year] ? 'border-blue-300 bg-blue-50/40' : 'border-gray-200'}`}>
              <div className="flex items-center gap-2">
                <input type="checkbox" checked={!!pick[y.year]} onChange={(e) => setPick({ ...pick, [y.year]: e.target.checked })} />
                <b>{y.year} 年</b>
                <span className="text-sm text-gray-600">{ppl.size} 人、{y.accounts.length} 個假別、{n} 筆紀錄</span>
                {existingYears.includes(y.year) && <span className="text-xs text-red-600">⚠ 會覆蓋現有資料</span>}
              </div>
              <div className="mt-1 text-xs text-gray-500 leading-relaxed">
                {y.accounts.map((a) => {
                  const b = accountBalance(a, a.entries)
                  return <span key={`${a.person}${a.kind}`} className="inline-block mr-3">{a.person} {a.kind} 剩 {b.left}{unitLabel(a.unit)}</span>
                })}
              </div>
            </label>
          )
        })}
        {warnCount > 0 && (
          <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs text-amber-800">
            <button onClick={() => setShowWarn((v) => !v)} className="font-medium">⚠ {warnCount} 則提醒（原檔可能打錯，照原樣匯入）{showWarn ? '▲' : '▼'}</button>
            {showWarn && <ul className="mt-1 list-disc pl-4 space-y-0.5">
              {chosen.flatMap((y) => y.warnings.map((w, i) => <li key={`${y.year}-${i}`}>{w}</li>))}
            </ul>}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 mt-3">
        <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-gray-500">取消</button>
        <button onClick={go} disabled={busy || !chosen.length} className={btnPrimary}>{busy ? '匯入中…' : `確認匯入 ${chosen.length} 個年度`}</button>
      </div>
    </Modal>
  )
}

/* ========== 📅 日曆匯入 ========== */

const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`
const overlaps = (a1, a2, b1, b2) => a1 <= (b2 || b1) && (a2 || a1) >= b1

function CalImportModal({ year, people, yd, onClose, onDone }) {
  const today = todayYmd()
  const [from, setFrom] = useState(`${year}-01-01`)
  const [to, setTo] = useState(String(year) === today.slice(0, 4) ? today : `${year}-12-31`)
  const [items, setItems] = useState(null)        // calEventToLeave 結果
  const [nickMap, setNickMap] = useState({})      // 暱稱 → { id, guess }
  const [edit, setEdit] = useState({})            // ev.id → { checked, kind, amount }
  const [bulkKind, setBulkKind] = useState(DEFAULT_KIND)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  const accsOf = (pid) => yd.accounts.filter((a) => a.person_id === pid)
  const imported = useMemo(() => new Set(yd.entries.map((e) => e.cal_event_id).filter(Boolean)), [yd])

  async function load() {
    if (from.slice(0, 4) !== String(year) || to.slice(0, 4) !== String(year) || to < from) {
      return toast.error(`區間要在 ${year} 年內（要匯別年先切換上面的年度）`)
    }
    setLoading(true)
    try {
      const [hol, ...chunks] = await Promise.all([getHolidays(year), ...splitRange(from, to).map(([a, b]) => getCompanyEvents(a, b))])
      const seen = new Set()
      const evs = chunks.flat().filter((e) => e.startDate >= from && e.startDate <= to && !seen.has(e.id) && seen.add(e.id))
      const list = evs.map((e) => calEventToLeave(e, hol)).filter(Boolean)
      const nm = {}
      for (const it of list) {
        if (it.nick in nm) continue
        const m = matchPerson(it.nick, people)
        nm[it.nick] = m ? { id: m.person.id, guess: m.guess } : { id: '', guess: false }
      }
      setNickMap(nm)
      setEdit({})
      setItems(list)
      if (!evs.length) toast('這段期間日曆上沒有行程（本機開發沒有 /api，要在線上版測）')
    } catch (err) {
      toast.error('讀日曆失敗：' + err.message)
    } finally {
      setLoading(false)
    }
  }

  // 每列的最終狀態
  const rows = useMemo(() => (items || []).map((it) => {
    const ed = edit[it.ev.id] || {}
    const pid = nickMap[it.nick]?.id || ''
    const accs = pid ? accsOf(pid) : []
    const kind = ed.kind ?? (it.kind && accs.some((a) => a.kind === it.kind) ? it.kind : '')
    const acc = accs.find((a) => a.kind === kind)
    const amount = ed.amount ?? (it.hours ?? '')
    const done = imported.has(it.ev.id)
    const dup = !done && pid ? yd.entries.find((e) => !e.cal_event_id && e.date_from
      && accs.some((a) => a.id === e.account_id) && overlaps(e.date_from, e.date_to, it.date_from, it.date_to)) : null
    let problem = null
    if (done) problem = '已匯入過'
    else if (!pid) problem = '沒對應人員'
    else if (!kind) problem = it.kind ? `沒有「${it.kind}」額度，請選假別或先新增` : '請選假別'
    else if (!(Number(amount) > 0)) problem = '請填時數'
    const checked = ed.checked ?? (!problem && !dup)
    return { it, pid, accs, kind, acc, amount, done, dup, problem, checked: checked && !problem }
  }), [items, edit, nickMap, yd, imported])   // eslint-disable-line react-hooks/exhaustive-deps

  const setRow = (id, patch) => setEdit((m) => ({ ...m, [id]: { ...m[id], ...patch } }))
  const nicks = Object.keys(nickMap)
  const todo = rows.filter((r) => r.checked)
  const noKind = rows.filter((r) => !r.done && r.pid && !r.kind && !r.it.kind)

  async function doImport() {
    setBusy(true)
    try {
      const payload = todo.map((r) => {
        const h = Number(r.amount)
        return {
          account_id: r.acc.id,
          amount: r.acc.unit === 'day' ? Math.max(0.1, Math.round((h / 8) * 10) / 10) : h,
          date_from: r.it.date_from, date_to: r.it.date_to, note: r.it.ev.summary, cal_event_id: r.it.ev.id,
        }
      })
      const used = new Set(todo.map((r) => r.it.nick))
      const aliasUpdates = []
      for (const n of used) {
        const p = people.find((x) => x.id === nickMap[n]?.id)
        if (p && n !== p.name && !(p.aliases || []).includes(n)) {
          const prev = aliasUpdates.find((u) => u.id === p.id)
          if (prev) prev.aliases.push(n)
          else aliasUpdates.push({ id: p.id, aliases: [...(p.aliases || []), n] })
        }
      }
      await importCalendarLeaves(payload, aliasUpdates)
      toast.success(`已匯入 ${payload.length} 筆` + (aliasUpdates.length ? `，記住 ${aliasUpdates.length} 個暱稱` : ''))
      await onDone()
    } catch (err) {
      toast.error('匯入失敗：' + errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`📅 從日曆匯入請假（${year}）`} onClose={onClose} wide>
      <div className="flex flex-wrap items-end gap-2 mb-2">
        <label className="text-xs text-gray-500">從<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} block`} /></label>
        <label className="text-xs text-gray-500">到<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${input} block`} /></label>
        <button className={btnPrimary} onClick={load} disabled={loading}>{loading ? '讀取中…' : '讀取日曆'}</button>
        <span className="text-[11px] text-gray-400">讀「維興專用」日曆標題含「請假」的行程。標題寫「阿豪請假:特休」「小林請假：病假 2h」會自動帶假別與時數。</span>
      </div>

      {items && (
        <div className="flex-1 overflow-auto space-y-3">
          {nicks.length > 0 && (
            <div className="border border-gray-200 rounded-lg p-2">
              <div className="text-xs text-gray-500 mb-1">暱稱對應（匯入後會記到人員的「日曆暱稱」，下次自動對上）</div>
              <div className="flex flex-wrap gap-2">
                {nicks.map((n) => (
                  <label key={n} className={`text-sm flex items-center gap-1 px-2 py-1 rounded-lg border ${nickMap[n].id ? (nickMap[n].guess ? 'border-yellow-300 bg-yellow-50' : 'border-gray-200') : 'border-red-200 bg-red-50'}`}>
                    <span className="font-medium">{n || '（空白）'}</span>→
                    <select value={nickMap[n].id} onChange={(e) => setNickMap((m) => ({ ...m, [n]: { id: e.target.value, guess: false } }))}
                      className="border border-gray-300 rounded px-1 py-0.5 text-sm">
                      <option value="">略過</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    {nickMap[n].guess && <span className="text-[10px] text-yellow-700">猜的</span>}
                  </label>
                ))}
              </div>
            </div>
          )}

          {noKind.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm bg-blue-50 border border-blue-200 rounded-lg px-2 py-1.5">
              <span>{noKind.length} 筆標題沒寫假別，全部設為</span>
              <input list="la-kinds-cal" value={bulkKind} onChange={(e) => setBulkKind(e.target.value)} className={`${input} w-24 py-0.5`} />
              <datalist id="la-kinds-cal">{KIND_OPTIONS.map((k) => <option key={k} value={k} />)}</datalist>
              <button className={btn + ' py-1'} onClick={() => setEdit((m) => {
                const next = { ...m }
                for (const r of noKind) if (r.accs.some((a) => a.kind === bulkKind)) next[r.it.ev.id] = { ...next[r.it.ev.id], kind: bulkKind }
                return next
              })}>套用</button>
              <span className="text-[11px] text-gray-500">（沒有這個假別額度的人不會套用）</span>
            </div>
          )}

          <table className="w-full text-sm border border-gray-200 rounded-lg">
            <thead><tr className="bg-gray-50 text-xs text-gray-500">
              <th className="px-2 py-1.5" /><th className="px-2 py-1.5 text-left">日期</th><th className="px-2 py-1.5 text-left">日曆標題</th>
              <th className="px-2 py-1.5 text-left">人員</th><th className="px-2 py-1.5 text-left">假別</th>
              <th className="px-2 py-1.5 text-right">時數</th><th className="px-2 py-1.5 text-left">說明</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7} className="text-center text-gray-400 py-6">這段期間沒有「請假」行程</td></tr>}
              {rows.map((r) => {
                const { it } = r
                const pName = people.find((p) => p.id === r.pid)?.name
                return (
                  <tr key={it.ev.id} className={`border-t border-gray-100 ${r.done ? 'text-gray-400' : ''}`}>
                    <td className="px-2 py-1 text-center">
                      <input type="checkbox" checked={r.checked} disabled={!!r.problem}
                        onChange={(e) => setRow(it.ev.id, { checked: e.target.checked })} />
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">{md(it.date_from)}{it.date_to !== it.date_from && `-${md(it.date_to)}`}
                      {!it.ev.allDay && it.ev.startTime && <span className="text-[11px] text-gray-400 ml-1">{it.ev.startTime}-{it.ev.endTime}</span>}</td>
                    <td className="px-2 py-1">{it.ev.summary}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{pName || <span className="text-red-500">—</span>}</td>
                    <td className="px-2 py-1">
                      {!r.done && r.pid ? (
                        <select value={r.kind} onChange={(e) => setRow(it.ev.id, { kind: e.target.value })}
                          className={`border rounded px-1 py-0.5 text-sm ${r.kind ? 'border-gray-300' : 'border-red-300 bg-red-50'}`}>
                          <option value="">未選</option>
                          {r.accs.map((a) => <option key={a.id} value={a.kind}>{a.kind}</option>)}
                        </select>
                      ) : (it.kind || '')}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {!r.done ? (
                        <input type="number" step="0.5" min="0" value={r.amount} onChange={(e) => setRow(it.ev.id, { amount: e.target.value })}
                          className="border border-gray-300 rounded px-1 py-0.5 text-sm w-16 text-right" />
                      ) : it.hours}
                      {r.acc?.unit === 'day' && <div className="text-[10px] text-gray-400">÷8 存成天</div>}
                    </td>
                    <td className="px-2 py-1 text-xs">
                      {r.problem && <span className={r.done ? 'text-gray-400' : 'text-red-600'}>{r.problem}</span>}
                      {r.dup && <span className="text-yellow-700">{r.problem ? '；' : ''}表上已有 {fmtEntryDate(r.dup)} {r.dup.amount}（可能重複，預設不勾）</span>}
                      {!r.done && it.flags.length > 0 && <span className="text-gray-500">{(r.problem || r.dup) ? '；' : ''}{it.flags.join('；')}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center gap-2 mt-3">
        {items && <span className="text-xs text-gray-500">共 {rows.length} 筆請假行程，已匯入 {rows.filter((r) => r.done).length}，這次要匯 {todo.length}</span>}
        <div className="flex-1" />
        <button className={btn} onClick={onClose}>取消</button>
        <button className={btnPrimary} disabled={busy || !todo.length} onClick={doImport}>{busy ? '匯入中…' : `匯入 ${todo.length} 筆`}</button>
      </div>
    </Modal>
  )
}
