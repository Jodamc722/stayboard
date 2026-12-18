// ONE-PAGE DESK, PIECE 4: the Upkeep and Inventory tabs, READ-ONLY (Jon, 2026-12-17: "Upkeep board = own tab on the
// new ops page"; "no assigning from Upkeep until the data is clean"; PMs and deep cleans are market KPIs, "PM on time"
// and "Deep cleans on schedule" + overdue count, marked draft; "Inventory tab per market, read-only").
// Pure: no I/O, so the tests run under plain node.

export type DeskMarket = 'All' | 'Miami' | 'Broward' | 'North'

/** The program fields the desk reads off /api/upkeep's summary. */
export type UpkeepProgramLite = {
  key: string; label: string; units: number
  late: number; soon: number; ok: number; booked: number; none: number
  late90plus: number; healthPct: number; setup: string | null; mode: string
}
export type UpkeepTile = { key: 'pm' | 'deep'; label: string; pct: number | null; late: number; late90plus: number; units: number; draft: true }

const PM_KEY = 'pm_audit', DEEP_KEY = 'deep_clean'

/** /api/upkeep's market words: the portfolio is 'all'; the rest are lib/segments markets. */
export function upkeepMarket(m: DeskMarket): string { return m === 'All' ? 'all' : m }

/**
 * The two KPI tiles. pct = share of units with a record that are current (the page's healthPct), null when the
 * program is off or has no units yet: a dash, never a 0% that reads as failure.
 */
export function upkeepTiles(programs: UpkeepProgramLite[]): UpkeepTile[] {
  const one = (k: string, key: 'pm' | 'deep', label: string): UpkeepTile => {
    const p = programs.find(x => x.key === k)
    const live = !!p && p.mode !== 'off' && !p.setup && p.units > 0
    return { key, label, pct: live ? Math.max(0, Math.min(100, Math.round(p!.healthPct))) : null, late: live ? p!.late : 0, late90plus: live ? p!.late90plus : 0, units: live ? p!.units : 0, draft: true }
  }
  return [one(PM_KEY, 'pm', 'PM on time'), one(DEEP_KEY, 'deep', 'Deep cleans on schedule')]
}

/** The list under the tiles: programs that are on, most late first, then most due soon. Off / unset programs drop out. */
export function upkeepList(programs: UpkeepProgramLite[]): UpkeepProgramLite[] {
  return programs
    .filter(p => p.mode !== 'off' && !p.setup && p.units > 0)
    .slice()
    .sort((a, b) => b.late - a.late || b.soon - a.soon || a.label.localeCompare(b.label))
}

// ── INVENTORY ────────────────────────────────────────────────────────────────
/** supply_hubs.market says 'Miami' | 'Broward' | 'Palm Beach'; the boards call Palm Beach 'North'. */
export function hubInMarket(hubMarket: string, m: DeskMarket): boolean {
  if (m === 'All') return true
  const h = String(hubMarket || '').trim().toLowerCase()
  if (m === 'North') return h === 'palm beach' || h === 'north'
  return h === m.toLowerCase()
}

export type ShelfLineLite = { name: string; counted: number | null; countedAt: string | null; lowAt: number | null; par: number | null; expected: number | null; fast: boolean }
export type HubCard = {
  id: string; name: string; market: string
  lastCount: string | null; items: number; counted: number
  /** Expected on hand is at or under its low mark. Only items with a low mark set AND a count: no par → no red. */
  low: { name: string; expected: number; lowAt: number }[]
  /** Fast movers that were never counted here: what to count first. */
  uncountedFast: string[]
}

export function hubCard(hub: { id: string; name: string; market: string }, lines: ShelfLineLite[]): HubCard {
  const counted = lines.filter(l => l.countedAt)
  const lastCount = counted.map(l => l.countedAt as string).sort().pop() || null
  const low = lines
    .filter(l => l.countedAt && l.expected !== null && l.lowAt !== null && Number(l.lowAt) > 0 && (l.expected as number) <= Number(l.lowAt))
    .map(l => ({ name: l.name, expected: Math.max(0, Math.round(l.expected as number)), lowAt: Number(l.lowAt) }))
    .sort((a, b) => a.expected / a.lowAt - b.expected / b.lowAt || a.name.localeCompare(b.name))
  const uncountedFast = lines.filter(l => l.fast && !l.countedAt).map(l => l.name).sort()
  return { id: hub.id, name: hub.name, market: hub.market, lastCount, items: lines.length, counted: counted.length, low, uncountedFast }
}

/** "Counted Dec 15" / "Never counted"; days since for the slate note. */
export function countAge(lastCount: string | null, today: string): { label: string; days: number | null } {
  if (!lastCount) return { label: 'Never counted', days: null }
  const d = lastCount.slice(0, 10)
  const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(d + 'T12:00:00Z')) / 86400000)
  const [, mo, da] = d.split('-').map(Number)
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(mo || 1) - 1]
  return { label: `Counted ${mon} ${da}`, days }
}
