/**
 * 常用／最近文字統計 — 給表單快速填入用
 * 版本: v1.1
 * 日期: 2026-11-23
 * 檔案: src/lib/phraseStats.js
 *
 * 不開新表：直接從已載入的歷史紀錄算，跨裝置自然同步。
 * v1.1：片段先正規化（去編號、中文旁空白、句尾標點）再統計，寫法小差異合併
 * 長文字以「換行」與「；」切成片段再統計，這樣「A；B」的兩段都能各自被點選。
 */

/**
 * 正規化單一片段，讓寫法小差異合併成同一個選項：
 * 去掉開頭編號（1. 2、 3) ）、中文旁的空白、句尾標點。
 * 例：「1.更換電池 *2」「更換電池*2。」→「更換電池*2」
 */
export function normalizePhrase(s) {
  return (s || '')
    .trim()
    .replace(/^\d+\s*[.．、)）]\s*/, '')
    .replace(/\s+(?=[^A-Za-z0-9\s])|(?<=[^A-Za-z0-9\s])\s+/g, '')
    .replace(/[。．.，,、]+$/, '')
    .trim()
}

/** 把一段文字切成可重用的片段 */
export function splitPhrases(text) {
  if (!text || typeof text !== 'string') return []
  return text
    .split(/[\n；;]+/)
    .map(normalizePhrase)
    .filter((s) => s.length > 0 && s.length <= 120)
}

/**
 * @param {string[]} texts 由新到舊排好的歷史文字
 * @param {object} opt
 *   split: 是否切片段（長文字 true，短欄位 false）
 *   presets: 一定要出現的預設選項（排在常用最前面）
 *   commonLimit / recentLimit: 各取幾個
 * @returns {{ common: {text,count}[], recent: string[], all: string[] }}
 */
export function buildPhraseStats(texts, { split = true, presets = [], commonLimit = 8, recentLimit = 5 } = {}) {
  const count = new Map()
  const firstSeen = new Map() // 越小越新
  let idx = 0
  for (const t of texts || []) {
    const parts = split ? splitPhrases(t) : [(t || '').trim()].filter(Boolean)
    for (const p of parts) {
      count.set(p, (count.get(p) || 0) + 1)
      if (!firstSeen.has(p)) firstSeen.set(p, idx)
      idx++
    }
  }

  const common = [...count.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1] || firstSeen.get(a[0]) - firstSeen.get(b[0]))
    .slice(0, commonLimit)
    .map(([text, c]) => ({ text, count: c }))

  for (const p of [...presets].reverse()) {
    if (!common.some((c) => c.text === p)) common.unshift({ text: p, count: count.get(p) || 0 })
  }

  const commonSet = new Set(common.map((c) => c.text))
  const recent = [...firstSeen.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([t]) => t)
    .filter((t) => !commonSet.has(t))
    .slice(0, recentLimit)

  const all = [...count.keys()].sort((a, b) => (count.get(b) - count.get(a)) || firstSeen.get(a) - firstSeen.get(b))
  return { common, recent, all }
}

/** 點選片段：空白就直接填；已經含有就不動；否則換行接在後面 */
export function appendPhrase(current, phrase) {
  const cur = (current || '').trimEnd()
  if (!cur) return phrase
  if (splitPhrases(cur).includes(phrase)) return current
  return `${cur}\n${phrase}`
}
