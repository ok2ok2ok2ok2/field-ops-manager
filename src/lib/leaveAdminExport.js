/**
 * 特休管理匯出 — 跟 NAS「115 特休.xlsx」同版面（一年一張、每人一區塊、剩餘欄用公式）
 * 版本: v1.0
 * 日期: 2026-12-11
 * 檔案: src/lib/leaveAdminExport.js
 *
 * buildLeaveWorkbook 不碰 DOM（node 測試 round-trip 用）；downloadLeaveWorkbook 給瀏覽器。
 * 紀錄備註寫成「使用時數」格的註解，再匯入會讀回來。
 */

import { buildSheetLayout, exportFileName, ymdToSerial } from './leaveAdmin.js'

/**
 * data: { people, years: [{ year, accounts, entries }] }（years 新到舊）
 */
export function buildLeaveWorkbook(ExcelJS, data) {
  const wb = new ExcelJS.Workbook()
  for (const { year, accounts, entries } of data.years) {
    const ws = wb.addWorksheet(String(year))
    const { cells, widths } = buildSheetLayout(data.people, accounts, entries)
    widths.forEach((w, i) => { if (w) ws.getColumn(i + 1).width = w })
    for (const x of cells) {
      const cell = ws.getCell(x.r + 1, x.c + 1)
      if (x.formula) cell.value = { formula: x.formula }
      else if (x.date) { cell.value = ymdToSerial(x.date); cell.numFmt = 'yyyy/m/d' }
      else if (x.value !== undefined) cell.value = x.value
      else cell.value = x.text
      if (x.note) cell.note = x.note
      if (x.header) {
        cell.font = { bold: true }
        cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0FE' } }
      } else if (x.text && x.text.includes('\n')) {
        cell.alignment = { wrapText: true }
      }
    }
    ws.getRow(1).height = 30
  }
  return wb
}

export async function downloadLeaveWorkbook(data) {
  const ExcelJS = (await import('exceljs')).default
  const wb = buildLeaveWorkbook(ExcelJS, data)
  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = exportFileName(data.years.map((y) => y.year))
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
