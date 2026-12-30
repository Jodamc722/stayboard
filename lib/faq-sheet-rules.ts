// THE FAQ SHEET, READ FOR THE LAUNCH CHECKLIST (Jon, 2026-12-30: "see if it's been added to the listing/FAQ").
// Pure: picks a home's tabs in the team's FAQ sheet and says whether its parking, trash, check-in and building rules lines
// hold real words. It answers yes or no only, so nothing from the sheet is ever kept or shown. The sheet itself is never
// named here: its id lives in app_settings ('faq_sheet'), and lib/faq-sheet.ts reads it with Jon's Google read access.
// Tabs that hold logins, account or door codes, vendors, people or money are never read (SKIP_TAB), whatever they match.

export type FaqKey = 'parking' | 'trash' | 'checkin' | 'house_rules'
export type FaqFound = Record<FaqKey, boolean>
export type FaqHome = { building: string; nickname: string; unit?: string | null }

export const SKIP_TAB = /account|door|code|login|password|vendor|provider|phone|magic ?jack|team|client|inventory|fee|pricing|prior|airbnb link|lookup|\bmap\b|archive|channel|schedule|erp|^sheet ?\d*$|copy of/i

const LABELS: Record<FaqKey, RegExp> = {
  parking: /\bparking\b|\bvalet\b|\bgarage\b/i,
  trash: /\btrash\b|\bgarbage\b|\bwaste\b|\brecycl/i,
  checkin: /\bcheck[\s-]?in\b|\barrival\b|\bentry instructions?\b|\baccess instructions?\b/i,
  house_rules: /\b(house|building|hoa|condo|community)\s*rules\b|\brules\s*(&|and)\s*regulations\b/i,
}
const PLACEHOLDER = /^(tbd|tba|n\/?a|none|na|pending|-+|\.+|x+|\?+|test|todo|to do|coming soon|to be (added|confirmed|updated)|will (be )?(add|update|send)\w*.*)$|\bTBD\b|\bTBA\b|lorem ipsum|\{\{|\[insert|\binsert (the|your|here)\b/i
const clean = (v: unknown) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim()
const MIN: Record<FaqKey, number> = { parking: 10, trash: 5, checkin: 20, house_rules: 20 }
const real = (v: unknown, min: number) => { const s = clean(v); return s.length >= min && !PLACEHOLDER.test(s) }

const words = (s: string) => clean(s).toLowerCase().split(/[^a-z0-9#]+/).filter(Boolean)
/** The unit numbers a home goes by: digits in its nickname and unit (Salato 603 → 603; Arya 906/1 → 906, 1). */
export function unitNumbers(h: FaqHome): string[] {
  const out = new Set<string>()
  for (const s of [h.nickname, h.unit || '']) for (const m of String(s).match(/\d{2,5}/g) || []) out.add(m)
  return Array.from(out)
}

/** Which tabs belong to a home: the tab names the building (any word of three letters or more), and if the tab also
 *  names a unit number, it has to be one of this home's. A tab that is only a number matches that unit. */
export function tabsFor(titles: string[], h: FaqHome): string[] {
  const bw = new Set([...words(h.building), ...words(h.nickname).filter(w => !/\d/.test(w))].filter(w => w.length >= 3))
  const nums = unitNumbers(h)
  return titles.filter(t => {
    if (SKIP_TAB.test(t)) return false
    const tw = words(t)
    const tNums = tw.filter(w => /^\d{2,5}$/.test(w)), tWords = tw.filter(w => !/\d/.test(w) && w.length >= 3)
    const named = tWords.some(w => bw.has(w))
    if (tNums.length) return tNums.some(n => nums.includes(n)) && (named || !tWords.length)
    return named
  })
}

const isLabel = (s: string) => s.length > 0 && s.length <= 60 && Object.values(LABELS).some(r => r.test(s))

/** In one tab (rows of cells): does each line hold real words for this home? Looks for a short label cell, then the
 *  value in this home's column (a header cell in the first rows that names its unit), else the next cells to its right,
 *  else the cell below. Rows under a heading for another unit of the same building are skipped. */
export function readTab(rows: unknown[][], h: FaqHome): FaqFound {
  const found: FaqFound = { parking: false, trash: false, checkin: false, house_rules: false }
  const grid = rows.map(r => (Array.isArray(r) ? r : []).map(clean))
  const nums = unitNumbers(h)
  const hasNum = (s: string, list: string[]) => list.some(n => new RegExp('(^|[^0-9])' + n + '([^0-9]|$)').test(s))
  // this home's column, from a header cell in the first five rows
  let col = -1, firstUnitCol = -1
  for (let r = 0; r < Math.min(5, grid.length) && col < 0; r++) {
    // a header row names two units or more (a lone "Unit 404" line is a section heading, read below)
    const unitCells = grid[r].filter(c => c.length <= 40 && /\b\d{2,5}\b/.test(c)).length
    if (unitCells < 2) continue
    grid[r].forEach((c, i) => { if (col < 0 && c.length <= 40 && hasNum(c, nums)) col = i })
    if (col >= 0) firstUnitCol = grid[r].findIndex(c => c.length <= 40 && /\b\d{2,5}\b/.test(c))
  }
  // with a column per unit, labels sit to the left of the unit columns, and the cell below is another line
  const labelCol = (c: number) => col < 0 || c < (firstUnitCol >= 0 ? firstUnitCol : col)
  // rows that sit under another unit's heading (a short row that names a unit number that isn't this home's)
  const other = new Set<number>()
  let inOther = false
  grid.forEach((row, r) => {
    const cells = row.filter(Boolean)
    if (cells.length === 1 && cells[0].length <= 40 && /\b\d{3,5}\b/.test(cells[0]) && !isLabel(cells[0])) inOther = !hasNum(cells[0], nums)
    if (inOther) other.add(r)
  })
  grid.forEach((row, r) => {
    if (other.has(r)) return
    row.forEach((cell, c) => {
      if (!isLabel(cell) || !labelCol(c)) return
      for (const k of Object.keys(LABELS) as FaqKey[]) {
        if (found[k] || !LABELS[k].test(cell)) continue
        const cands: string[] = []
        if (col > c) cands.push(row[col] || '')
        else for (let j = c + 1; j <= c + 3; j++) if (row[j]) { cands.push(row[j]); break }
        const below = grid[r + 1]?.[c] || ''
        if (col < 0 && below && !isLabel(below)) cands.push(below)
        // a label that carries its own words ("Parking: valet at the front, $40") counts too
        const own = cell.replace(LABELS[k], '').replace(/^[\s:–-]+/, '')
        if (own) cands.push(own)
        if (cands.some(v => real(v, MIN[k]))) found[k] = true
      }
    })
  })
  return found
}

/** Across the home's tabs. */
export function faqFor(tabs: { title: string; rows: unknown[][] }[], h: FaqHome): { tabs: string[]; found: FaqFound } {
  const found: FaqFound = { parking: false, trash: false, checkin: false, house_rules: false }
  for (const t of tabs) { const f = readTab(t.rows, h); for (const k of Object.keys(found) as FaqKey[]) found[k] = found[k] || f[k] }
  return { tabs: tabs.map(t => t.title), found }
}
