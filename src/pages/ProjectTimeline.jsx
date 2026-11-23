/**
 * 專案時間軸 — 選一個案件，看它的工作項目與送修依時間排成流程
 * 版本: v1.0
 * 日期: 2026-11-23
 * 檔案: src/pages/ProjectTimeline.jsx
 *
 * 資料來源（全部讀本機 IndexedDB，不多打 API）：
 *  - work_items：沿用 WorkContext.allWorkItems（跟工作總覽同一份，👤我的/👥全員 一起切換）
 *    日期 = 所屬日誌日期 → 到期日 → 建立日
 *  - repair_orders：送修產品 = 此案件綁定設備的 device_code 才列入
 * URL ?project=<id> 可直接開某案件（工作總覽篩選時的「📈 時間軸」按鈕用）
 */

import { useMemo } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import useSWR from 'swr'
import { format, parseISO, differenceInCalendarDays } from 'date-fns'
import { zhTW } from 'date-fns/locale'
import { useWork } from '../contexts/WorkContext'
import { getProjectDevices } from '../api/projects'
import { getRepairOrders, getAllUsersRepairOrders } from '../api/repairOrders'
import db from '../lib/offlineDb'

const STATUS_STYLE = {
  '待處理': { dot: 'bg-gray-400',   chip: 'bg-gray-100 text-gray-600' },
  '進行中': { dot: 'bg-blue-500',   chip: 'bg-blue-50 text-blue-700' },
  '已完成': { dot: 'bg-green-500',  chip: 'bg-green-50 text-green-700' },
  '擱置':   { dot: 'bg-amber-500',  chip: 'bg-amber-50 text-amber-700' },
  '送修':   { dot: 'bg-red-500',    chip: 'bg-red-50 text-red-700' },
}
const FLOW = ['待處理', '進行中', '已完成']

/** 每個案件的最後活動日（左欄排序與顯示用） */
function lastDateOf(items) {
  let d = ''
  for (const it of items) {
    const x = (it.updated_at || it.created_at || '').slice(0, 10)
    if (x > d) d = x
  }
  return d
}

export default function ProjectTimeline() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const { projects, allWorkItems, teamMode, userNameMap, PROJECT_TYPE_ICON, setFilterProjectId } = useWork()
  const projectId = params.get('project') || ''
  const project = projects.find((p) => p.id === projectId)

  // 各案件的工作項目
  const byProject = useMemo(() => {
    const m = {}
    for (const wi of allWorkItems || []) {
      if (!wi.project_id) continue
      ;(m[wi.project_id] ||= []).push(wi)
    }
    return m
  }, [allWorkItems])

  const projectList = useMemo(() => projects
    .map((p) => ({ ...p, count: (byProject[p.id] || []).length, last: lastDateOf(byProject[p.id] || []) }))
    .sort((a, b) => (b.last || '').localeCompare(a.last || '')), [projects, byProject])

  // 選定案件的事件
  const { data: events } = useSWR(
    projectId ? ['project-timeline', projectId, teamMode, (byProject[projectId] || []).length] : null,
    async () => {
      const items = byProject[projectId] || []
      const logIds = [...new Set(items.map((i) => i.log_id).filter(Boolean))]
      const logs = logIds.length ? await db.daily_logs.bulkGet(logIds) : []
      const logDate = {}
      logs.filter(Boolean).forEach((l) => { logDate[l.id] = l.log_date })

      const ev = items.map((wi) => {
        const d = logDate[wi.log_id] || wi.due_date || (wi.created_at || '').slice(0, 10)
        const via = logDate[wi.log_id] ? '日誌' : wi.due_date ? '到期' : '建立'
        return { key: wi.id, date: d, via, status: wi.status || '待處理', title: wi.name,
          desc: wi.description, who: wi.user_id, priority: wi.priority, kind: 'work' }
      })

      const devices = await getProjectDevices(projectId)
      const codes = new Set(devices.map((d) => d.device_code).filter(Boolean))
      if (codes.size) {
        const orders = teamMode ? await getAllUsersRepairOrders() : await getRepairOrders()
        for (const o of orders) {
          if (!codes.has(o.product_name) && !codes.has(o.device?.device_code)) continue
          ev.push({ key: `ro-${o.id}`, date: o.repair_date, via: '送修單', status: '送修',
            title: `送修 ${o.product_name || ''}`, desc: o.reason, who: o.user_id, kind: 'repair' })
        }
      }
      return ev.filter((e) => e.date).sort((a, b) => b.date.localeCompare(a.date))
    },
  )

  // 依月 → 日分組
  const grouped = useMemo(() => {
    const months = []
    for (const e of events || []) {
      const mk = e.date.slice(0, 7)
      let m = months[months.length - 1]
      if (!m || m.key !== mk) { m = { key: mk, days: [] }; months.push(m) }
      let d = m.days[m.days.length - 1]
      if (!d || d.date !== e.date) { d = { date: e.date, items: [] }; m.days.push(d) }
      d.items.push(e)
    }
    return months
  }, [events])

  const counts = useMemo(() => {
    const c = {}
    for (const e of events || []) c[e.status] = (c[e.status] || 0) + 1
    return c
  }, [events])

  const span = events?.length
    ? differenceInCalendarDays(parseISO(events[0].date), parseISO(events[events.length - 1].date)) + 1
    : 0

  function pick(id) { setParams(id ? { project: id } : {}) }
  function openInDashboard() { setFilterProjectId(projectId); navigate('/') }

  return (
    <div className="flex flex-col md:flex-row h-full min-h-0">
      {/* 左：案件清單 */}
      <aside className="md:w-64 flex-shrink-0 border-b md:border-b-0 md:border-r border-gray-200 bg-white overflow-auto max-h-56 md:max-h-none">
        <div className="px-4 py-3 text-sm font-bold text-gray-700 border-b border-gray-100 sticky top-0 bg-white">
          專案時間軸
          {teamMode && <span className="ml-2 text-xs font-normal text-purple-500">👥 全員</span>}
        </div>
        {projectList.map((p) => (
          <button key={p.id} onClick={() => pick(p.id)}
            className={`w-full text-left px-4 py-2 border-b border-gray-50 transition-colors ${
              p.id === projectId ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
            <div className="text-sm text-gray-800 truncate">{PROJECT_TYPE_ICON?.[p.type] || '📁'} {p.name}</div>
            <div className="text-[11px] text-gray-400">{p.count} 項{p.last && ` · 最後 ${p.last.slice(5)}`}</div>
          </button>
        ))}
        {projectList.length === 0 && <p className="text-xs text-gray-400 p-4">尚無案件</p>}
      </aside>

      {/* 右：時間軸 */}
      <main className="flex-1 overflow-auto p-4 md:p-6 min-w-0">
        {!project ? (
          <p className="text-sm text-gray-400 mt-10 text-center">← 從左邊選一個案件</p>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
              <div>
                <h2 className="text-lg font-bold text-gray-800">{PROJECT_TYPE_ICON?.[project.type] || '📁'} {project.name}</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {events ? `${events.length} 筆事件` : '載入中…'}
                  {span > 0 && ` · 跨 ${span} 天（${events[events.length - 1].date} ～ ${events[0].date}）`}
                </p>
              </div>
              <button onClick={openInDashboard}
                className="text-xs px-2.5 py-1 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200">在工作總覽篩選這個案件</button>
            </div>

            {/* 流程概覽 */}
            <div className="flex flex-wrap items-center gap-1.5 mb-6 text-xs">
              {FLOW.map((s, i) => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className={`px-2.5 py-1 rounded-full ${STATUS_STYLE[s].chip}`}>{s} {counts[s] || 0}</span>
                  {i < FLOW.length - 1 && <span className="text-gray-300">→</span>}
                </span>
              ))}
              {counts['擱置'] > 0 && <span className={`ml-2 px-2.5 py-1 rounded-full ${STATUS_STYLE['擱置'].chip}`}>擱置 {counts['擱置']}</span>}
              {counts['送修'] > 0 && <span className={`px-2.5 py-1 rounded-full ${STATUS_STYLE['送修'].chip}`}>送修 {counts['送修']}</span>}
            </div>

            {events && events.length === 0 && <p className="text-sm text-gray-400">這個案件還沒有工作項目或送修紀錄</p>}

            {grouped.map((m) => (
              <section key={m.key} className="mb-6">
                <h3 className="text-xs font-bold text-gray-500 mb-2 sticky top-0 bg-gray-50/90 py-1 z-10">
                  {format(parseISO(`${m.key}-01`), 'yyyy 年 M 月', { locale: zhTW })}
                </h3>
                <ol className="relative border-l-2 border-gray-200 ml-2">
                  {m.days.map((d) => (
                    <li key={d.date} className="ml-5 mb-4">
                      <span className="absolute -left-[7px] mt-1.5 w-3 h-3 rounded-full bg-white border-2 border-gray-300" />
                      <div className="text-xs text-gray-500 mb-1">
                        {format(parseISO(d.date), 'M/d（EEEEE）', { locale: zhTW })}
                      </div>
                      <div className="space-y-1.5">
                        {d.items.map((e) => (
                          <div key={e.key} className="bg-white border border-gray-100 rounded-lg px-3 py-2 shadow-sm">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${STATUS_STYLE[e.status]?.dot || 'bg-gray-300'}`} />
                              <span className="text-sm text-gray-800 truncate">{e.title}</span>
                              <span className={`ml-auto flex-shrink-0 text-[11px] px-1.5 py-0.5 rounded ${STATUS_STYLE[e.status]?.chip || ''}`}>{e.status}</span>
                            </div>
                            {e.desc && <p className="text-xs text-gray-500 mt-1 whitespace-pre-wrap line-clamp-3">{e.desc}</p>}
                            <p className="text-[11px] text-gray-300 mt-1">
                              {e.via}{teamMode && e.who && userNameMap[e.who] ? ` · ${userNameMap[e.who]}` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  )
}
