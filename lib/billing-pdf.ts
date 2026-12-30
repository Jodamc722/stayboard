// BILLABLE SERVICES AS A PDF (Jon 2026-12-23: "when you're downloading the billable hours, can you also have a
// function to download it as a PDF"). The same lines, hours, rates and totals as the Excel owner sheet
// (app/api/billing/export ownerLines / ownerSummary), laid out as a printable statement: letterhead with the
// logo, who it is for, the period and the total; then the work; then the total again. One owner per page run;
// with more than one owner a Summary page comes first. Pure: the caller hands in the jsPDF constructor.

export type PdfOwner = { name: string; total: number; lines: { cells: (string | number)[] }[] }
export type PdfSummaryRow = { o: string; n: number; mins: number; billed: number; laborIn: number; laborVen: number }
export type PdfInput = {
  period: string                       // "December 2026"
  owners: PdfOwner[]
  summary?: { body: PdfSummaryRow[]; grand: number; grandIn: number; grandVen: number; grandOther?: number } | null
  logoPngBase64?: string; logoW?: number; logoH?: number
}

const NAVY: [number, number, number] = [10, 23, 95]
const SAND: [number, number, number] = [243, 234, 219]
const ZEBRA: [number, number, number] = [250, 247, 241]
const SLATE: [number, number, number] = [109, 116, 128]
const INK: [number, number, number] = [33, 37, 48]
const RULE: [number, number, number] = [222, 216, 204]

/** The standard PDF fonts only carry Latin-1 plus a few typographic marks; anything else is dropped, not garbled. */
export function pdfText(v: any): string {
  return String(v == null ? '' : v)
    .replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...')
    .replace(/[\u2013]/g, '-').replace(/\u2014/g, ' - ').replace(/\u2022/g, '-').replace(/\u00D7/g, 'x')
    .replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, '')
    .replace(/\s+/g, ' ').trim()
}
export const usd = (n: number) => { const v = Math.round((Number(n) || 0) * 100) / 100; return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
const num2 = (v: any) => v === '' || v == null ? '' : (Math.round(Number(v) * 100) / 100).toFixed(2)

type Col = { h: string; w: number; right?: boolean; wrap?: boolean }
const OWNER_COLS: Col[] = [
  { h: 'Scheduled', w: 52 }, { h: 'Unit', w: 96, wrap: true }, { h: 'Service', w: 220, wrap: true }, { h: 'Type', w: 66 },
  { h: 'Completed by', w: 86, wrap: true }, { h: 'Completed', w: 62 }, { h: 'Hours', w: 40, right: true },
  { h: 'Rate', w: 40, right: true }, { h: 'Amount', w: 58, right: true },
]
const SUMMARY_COLS: Col[] = [
  { h: 'Billing owner', w: 250, wrap: true }, { h: 'Jobs', w: 50, right: true }, { h: 'Hours', w: 60, right: true },
  { h: 'In-house labor', w: 90, right: true }, { h: 'Vendor labor', w: 90, right: true }, { h: 'Supplies & other', w: 90, right: true }, { h: 'Billed', w: 90, right: true },
]

export function buildBillingPdf(JsPDF: any, input: PdfInput): ArrayBuffer {
  const doc = new JsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight()
  const M = 36, BOTTOM = H - 46
  let y = M
  let first = true

  const letterhead = (title: string, sub: string, total: number) => {
    if (!first) doc.addPage()
    first = false
    y = M
    let tx = M
    if (input.logoPngBase64 && input.logoW && input.logoH) {
      const lh = 36, lw = lh * input.logoW / input.logoH
      try { doc.addImage('data:image/png;base64,' + input.logoPngBase64, 'PNG', M, y, lw, lh); tx = M + lw + 18 } catch { /* no logo */ }
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...NAVY)
    doc.text(pdfText(title).slice(0, 70), tx, y + 15)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...SLATE)
    doc.text(pdfText(sub), tx, y + 31)
    // The total, hard right, in a sand block: the one number an owner looks for.
    const bw = 150, bx = W - M - bw
    doc.setFillColor(...SAND); doc.rect(bx, y, bw, 40, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...SLATE)
    doc.text('TOTAL', bx + bw - 10, y + 13, { align: 'right' })
    doc.setFontSize(16); doc.setTextColor(...NAVY)
    doc.text(usd(total), bx + bw - 10, y + 32, { align: 'right' })
    y += 56
  }

  const header = (cols: Col[]) => {
    doc.setFillColor(...NAVY); doc.rect(M, y, W - 2 * M, 18, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(255, 255, 255)
    let x = M
    for (const c of cols) { doc.text(c.h.toUpperCase(), c.right ? x + c.w - 5 : x + 5, y + 12, c.right ? { align: 'right' } : undefined); x += c.w }
    y += 18
  }

  const table = (cols: Col[], rows: string[][], contTitle: string, totalRow?: string[]) => {
    header(cols)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    rows.forEach((r, i) => {
      const parts = cols.map((c, k) => c.wrap ? doc.splitTextToSize(r[k] || '', c.w - 10) as string[] : [r[k] || ''])
      const h = Math.max(...parts.map(p => p.length)) * 10 + 7
      if (y + h > BOTTOM) {
        doc.addPage(); y = M
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...SLATE)
        doc.text(pdfText(contTitle) + ' (continued)', M, y + 8); y += 16
        header(cols)
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
      }
      if (i % 2 === 1) { doc.setFillColor(...ZEBRA); doc.rect(M, y, W - 2 * M, h, 'F') }
      doc.setTextColor(...INK)
      let x = M
      cols.forEach((c, k) => {
        const p = parts[k]
        p.forEach((line, j) => doc.text(line, c.right ? x + c.w - 5 : x + 5, y + 11 + j * 10, c.right ? { align: 'right' } : undefined))
        x += c.w
      })
      y += h
      doc.setDrawColor(...RULE); doc.setLineWidth(0.4); doc.line(M, y, W - M, y)
    })
    if (totalRow) {
      if (y + 22 > BOTTOM) { doc.addPage(); y = M }
      doc.setDrawColor(...NAVY); doc.setLineWidth(1); doc.line(M, y, W - M, y)
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...NAVY)
      let x = M
      cols.forEach((c, k) => { const v = totalRow[k] || ''; if (v) doc.text(v, c.right ? x + c.w - 5 : x + 5, y + 14, c.right ? { align: 'right' } : undefined); x += c.w })
      y += 22
    }
  }

  if (input.summary && input.owners.length > 1) {
    const s = input.summary
    letterhead('Billable services', input.period + ' · ' + s.body.length + ' owner' + (s.body.length === 1 ? '' : 's'), s.grand)
    // Labor + vendor + supplies & other = billed, on every row and on the total (Penny, PR 611).
    table(SUMMARY_COLS, s.body.map(r => [pdfText(r.o), String(r.n), num2(r.mins / 60), usd(r.laborIn), usd(r.laborVen), usd(r.billed - r.laborIn - r.laborVen), usd(r.billed)]),
      'Billable services', ['TOTAL', '', '', usd(s.grandIn), usd(s.grandVen), usd(s.grandOther ?? (s.grand - s.grandIn - s.grandVen)), usd(s.grand)])
  }
  for (const o of input.owners) {
    letterhead(o.name, 'Billable services · ' + input.period, o.total)
    const rows = o.lines.map(l => {
      const c = l.cells
      return [pdfText(c[0]), pdfText(c[1]), pdfText(c[2]), pdfText(c[3]), pdfText(c[4]), pdfText(c[5]), num2(c[6]), c[7] === '' ? '' : usd(Number(c[7])), usd(Number(c[8]))]
    })
    if (!rows.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...SLATE)
      doc.text('Nothing billable in this period.', M, y + 12); y += 24
    } else {
      table(OWNER_COLS, rows, o.name, ['TOTAL', '', '', '', '', '', '', '', usd(o.total)])
    }
  }
  if (first) letterhead('Billable services', input.period, 0)

  // Footer on every page: who to ask, and where you are in the document.
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...SLATE)
    doc.text('Stay Hospitality · questions about any line on this statement: support@stay-hospitality.com', M, H - 22)
    doc.text('Page ' + p + ' of ' + pages, W - M, H - 22, { align: 'right' })
  }
  return doc.output('arraybuffer')
}
