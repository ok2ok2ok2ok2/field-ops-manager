/**
 * 快速填入片語列 — 顯示在 textarea 下方
 * 版本: v1.0
 * 日期: 2026-11-23
 * 檔案: src/components/QuickPhrases.jsx
 *
 * 「常用」= 出現 2 次以上（依次數），「最近」= 其餘最新幾筆。
 * 點一下 → 空白直接填，有字則換行接上（appendPhrase）。
 */

import { useMemo, useState } from 'react'
import { buildPhraseStats, appendPhrase, splitPhrases } from '../lib/phraseStats'

export default function QuickPhrases({ texts, value, onChange, presets = [] }) {
  const [showAll, setShowAll] = useState(false)
  const stats = useMemo(() => buildPhraseStats(texts, { presets }), [texts, presets])
  const used = useMemo(() => new Set(splitPhrases(value)), [value])

  if (stats.common.length === 0 && stats.recent.length === 0) return null

  const chip = (text, tone, count) => (
    <button key={`${tone}-${text}`} type="button"
      disabled={used.has(text)}
      onClick={() => onChange(appendPhrase(value, text))}
      title={text}
      className={`max-w-full truncate px-2 py-0.5 rounded-full text-xs border transition-colors disabled:opacity-40 disabled:cursor-default ${
        tone === 'common'
          ? 'bg-blue-50 border-blue-100 text-blue-700 hover:bg-blue-100'
          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
      }`}
    >{text}{count >= 2 && <span className="ml-1 text-[10px] opacity-60">×{count}</span>}</button>
  )

  const extra = stats.all.filter((t) => !stats.common.some((c) => c.text === t) && !stats.recent.includes(t))

  return (
    <div className="mt-1.5 space-y-1">
      {stats.common.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-gray-400 mr-0.5">常用</span>
          {stats.common.map((c) => chip(c.text, 'common', c.count))}
        </div>
      )}
      {stats.recent.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-gray-400 mr-0.5">最近</span>
          {stats.recent.map((t) => chip(t, 'recent'))}
          {extra.length > 0 && (
            <button type="button" onClick={() => setShowAll((v) => !v)}
              className="text-[11px] text-blue-500 hover:text-blue-700 ml-1">
              {showAll ? '收起' : `更多 ${extra.length}`}
            </button>
          )}
        </div>
      )}
      {showAll && extra.length > 0 && (
        <div className="flex flex-wrap gap-1 max-h-32 overflow-auto">
          {extra.map((t) => chip(t, 'recent'))}
        </div>
      )}
    </div>
  )
}

/** 短欄位用的 datalist（原生下拉建議），值依出現次數排序 */
export function PhraseDatalist({ id, texts, presets = [] }) {
  const options = useMemo(() => {
    const s = buildPhraseStats(texts, { split: false, presets, commonLimit: 30, recentLimit: 30 })
    const seen = new Set()
    return [...s.common.map((c) => c.text), ...s.recent, ...s.all].filter((t) => !seen.has(t) && seen.add(t))
  }, [texts, presets])
  return (
    <datalist id={id}>
      {options.map((t) => <option key={t} value={t} />)}
    </datalist>
  )
}
