/**
 * 水平時間軸（主軸＋上下交錯事件框，月份可展開/收合）
 * 版本: v1.0
 * 日期: 2026-11-23
 * 檔案: src/components/HorizontalTimeline.jsx
 *
 * 版型參考使用者給的 ProcessOn 範例：一條左舊右新的主軸、日期點、
 * 虛線事件框以細線掛在軸上下兩側；需要注意的（送修／未完成）標紅。
 * 收合的月份在軸上縮成一顆「YYYY/MM ▸ N 件」；預設只展開最新一個月，載入後捲到最右。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { zhTW } from 'date-fns/locale'

const DOT = {
  '待處理': 'bg-gray-400', '進行中': 'bg-blue-500', '已完成': 'bg-green-500',
  '擱置': 'bg-amber-500', '送修': 'bg-red-500',
}
const ATTENTION = new Set(['待處理', '進行中', '擱置', '送修'])
const MAX_LINES = 3
const SLOT_H = 150   // 軸上方／下方各自的高度 (px)

/** events: [{key,date,status,title,desc}] 任意順序 → 依月、日分組（舊→新） */
function groupByMonth(events) {
  const sorted = [...(events || [])].sort((a, b) => a.date.localeCompare(b.date))
  const months = []
  for (const e of sorted) {
    const mk = e.date.slice(0, 7)
    let m = months[months.length - 1]
    if (!m || m.key !== mk) { m = { key: mk, days: [], count: 0 }; months.push(m) }
    let d = m.days[m.days.length - 1]
    if (!d || d.date !== e.date) { d = { date: e.date, items: [] }; m.days.push(d) }
    d.items.push(e)
    m.count++
  }
  return months
}

export default function HorizontalTimeline({ events }) {
  const months = useMemo(() => groupByMonth(events), [events])
  const latest = months[months.length - 1]?.key
  const [open, setOpen] = useState(() => new Set(latest ? [latest] : []))
  const scroller = useRef(null)

  // 換案件由外層 key={projectId} 重建元件，展開狀態自然重設；這裡只負責捲到最右
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [])   // 只在第一次顯示時捲到最新；之後點月份展開/收合不自動捲動

  function toggle(k) {
    setOpen((prev) => {
      const n = new Set(prev)
      if (n.has(k)) n.delete(k); else n.add(k)
      return n
    })
  }

  if (months.length === 0) return null

  // 展開月份的日期依整體順序交錯上下
  let side = 0

  return (
    <div>
      <div className="flex items-center gap-2 mb-2 text-xs">
        <button type="button" onClick={() => setOpen(new Set(months.map((m) => m.key)))}
          className="px-2.5 py-1 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200">全部展開</button>
        <button type="button" onClick={() => setOpen(new Set())}
          className="px-2.5 py-1 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200">全部收合</button>
        <span className="text-gray-400 ml-1">點軸上的月份可展開／收合 · 紅色＝送修或未完成</span>
      </div>

      <div ref={scroller} className="overflow-x-auto pb-2">
        <div className="relative inline-flex items-stretch min-w-full pr-10" style={{ height: SLOT_H * 2 + 44 }}>
          {/* 主軸 + 箭頭 */}
          <div className="absolute left-0 right-2 border-t-2 border-gray-500" style={{ top: SLOT_H + 21 }} />
          <div className="absolute right-0 w-0 h-0 border-y-[6px] border-y-transparent border-l-[10px] border-l-gray-500"
            style={{ top: SLOT_H + 16 }} />

          {months.map((m) => {
            const isOpen = open.has(m.key)
            const attention = m.days.some((d) => d.items.some((e) => ATTENTION.has(e.status)))
            return (
              <div key={m.key} className="relative flex items-stretch">
                {/* 月份節點（軸上） */}
                <div className="flex flex-col items-center justify-center px-2" style={{ width: isOpen ? 96 : 120 }}>
                  <button type="button" onClick={() => toggle(m.key)} title={isOpen ? '收合這個月' : '展開這個月'}
                    className={`relative z-10 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      isOpen
                        ? 'bg-gray-800 text-white border-gray-800'
                        : attention
                          ? 'bg-white text-red-600 border-red-300 hover:bg-red-50'
                          : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}>
                    {m.key.replace('-', '/')} {isOpen ? '▾' : `▸ ${m.count} 件`}
                  </button>
                </div>

                {isOpen && m.days.map((d) => {
                  const up = side++ % 2 === 0
                  return <DayColumn key={d.date} day={d} up={up} />
                })}

                {/* 月份分隔虛線 */}
                {isOpen && <div className="w-px self-stretch border-l border-dashed border-gray-200 mx-1" />}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function DayColumn({ day, up }) {
  const red = day.items.some((e) => ATTENTION.has(e.status))
  const stem = red ? 'bg-red-400' : 'bg-gray-400'
  const shown = day.items.slice(0, MAX_LINES)
  const more = day.items.length - shown.length

  const box = (
    <div className={`w-44 bg-white border border-dashed rounded px-2 py-1.5 text-[11px] leading-snug ${
      red ? 'border-red-400' : 'border-gray-400'}`}
      title={day.items.map((e) => `${e.title}（${e.status}）${e.desc ? `\n${e.desc}` : ''}`).join('\n\n')}>
      {shown.map((e) => (
        <div key={e.key} className="flex items-start gap-1 min-w-0">
          <span className={`w-1.5 h-1.5 mt-1 rounded-full flex-shrink-0 ${DOT[e.status] || 'bg-gray-300'}`} />
          <span className={`line-clamp-2 break-all ${e.status === '送修' ? 'text-red-600' : 'text-gray-700'}`}>{e.title}</span>
        </div>
      ))}
      {more > 0 && <div className="text-gray-400">＋{more} 項</div>}
    </div>
  )
  const line = <div className="flex flex-col items-center flex-1 min-h-3">
    <span className={`w-1.5 h-1.5 rounded-full ${stem} ${up ? '' : 'order-2'}`} />
    <span className={`w-px flex-1 ${stem}`} />
  </div>
  const label = (
    <span className="text-[11px] font-medium text-gray-600 whitespace-nowrap">
      {format(parseISO(day.date), 'M/d（EEEEE）', { locale: zhTW })}
    </span>
  )

  return (
    <div className="flex flex-col items-center w-48 flex-shrink-0">
      {/* 上半 */}
      <div className="flex flex-col items-center justify-end" style={{ height: SLOT_H }}>
        {up ? <>{box}{line}</> : <div className="mb-1">{label}</div>}
      </div>
      {/* 軸上的點 */}
      <div className="h-11 flex items-center">
        <span className={`relative z-10 w-3.5 h-3.5 rounded-full border-2 border-white shadow ${red ? 'bg-red-500' : 'bg-gray-700'}`} />
      </div>
      {/* 下半 */}
      <div className="flex flex-col items-center justify-start" style={{ height: SLOT_H }}>
        {up ? <div className="mt-1">{label}</div> : <>{line}{box}</>}
      </div>
    </div>
  )
}
