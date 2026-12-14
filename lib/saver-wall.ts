// SCREENSAVER v3 (Jon 2026-12-14 6:11 PM ET "Do it"; spec /mnt/project-files/screensaver/screensaver-v3-spec.md,
// mockup https://claude.ai/artifact/6WkA4bawjDJtJYqyRkiP25). Two new scenes:
//  - THE BIG-NUMBER WALL: a 4x3 grid of big numbers, cycling All → Miami → Broward → Palm Beach.
//  - OPS WATCH: what operations must act on now. A tile that needs action gets the words "Act now" (never colour alone).
// Rules, pure and tested (lib/__tests__/saver-wall.test.mjs); no imports, so node loads this file as it is.
// TEAM-SAFE: no dollars, no guest names, no codes, no people. Buildings by name only. Jon's two money tiles come from
// the owner-only forecast API and are added on the client, never here.
// NEVER AN EMPTY TILE: a tile whose source is missing, stale or too thin is left out and the grid reflows.

export type WallMarket = 'All' | 'Miami' | 'Broward' | 'North'
export const WALL_MARKETS: WallMarket[] = ['All', 'Miami', 'Broward', 'North']
/** "North" is the internal key; on a wall it is always written in full (Jon: never "PB"). */
export const MARKET_NAME: Record<WallMarket, string> = { All: 'All', Miami: 'Miami', Broward: 'Broward', North: 'Palm Beach' }
/** Seconds per market on the wall (spec: 15 s each). */
export const MARKET_SECONDS = 15

export type Tile = {
  key: string
  label: string
  /** The big number, already formatted ("50", "4.6", "6"). */
  value: string
  /** Small text after the number ("%", "/52", "min", "★"). */
  unit?: string
  sub?: string
  /** Change vs last week: the words and whether it is better (true), worse (false) or level (null). */
  delta?: { text: string; good: boolean | null }
  hero?: boolean
  /** Short lines beside the number (the check-ins split by market), so long names never get cut. */
  side?: string[]
  /** Needs action now (Ops watch): coral tile and the words "Act now". */
  act?: boolean
  /** 0 to 100, a thin bar under the number. */
  bar?: number
}

export type UnitIn = { listing: string; market: string | null; building: string; state: string; arrival: boolean; departure: boolean }
export type TaskIn = { listing: string | null; kind: 'clean' | 'inspection' | 'maintenance' | 'other'; status?: string | null; finished_at?: string | null; assignees: number }
export type MaintIn = { listing: string | null; urgent: boolean }
export type CleanWeekIn = { listing: string; ok: boolean; week: 'now' | 'prev' }
export type ReviewIn = { listing: string; stars: number }
export type GlitchIn = { market: string | null; open: boolean; openedToday: boolean; closedToday: boolean }

export type WallIn = {
  nowMs: number
  /** Today's fact_unit_day rows; null when the build is stale. */
  units: UnitIn[] | null
  /** The same weekday last week, for the occupancy arrow. */
  unitsLastWeek?: UnitIn[] | null
  /** Ray's home map (lib/bulletin-saver homeMap, the Big dates base): listing id → the physical homes it covers.
   *  When set, occupancy counts each home once (a booked Full listing fills its halves) and listings outside the
   *  base (Botanica, "!" units, 30-day units, homes in launch) are left out, so the % matches Big dates. */
  covers?: Record<string, string[]> | null
  tomorrow?: UnitIn[] | null
  /** Today's Breezeway tasks (deleted already dropped); null when the Breezeway sync is stale. */
  tasks: TaskIn[] | null
  /** Open maintenance (scheduled on or before today, last 60 days); null when stale. */
  maint?: MaintIn[] | null
  /** Cleans on arrival days, this week and last; null when stale. */
  cleanWeek?: CleanWeekIn[] | null
  /** 30-day reviews by Guesty's date; null when the review feed is paused. */
  reviews?: ReviewIn[] | null
  glitches?: GlitchIn[] | null
  /** Team totals only (calls and messages are not split by market). */
  replyMin?: { now: number | null; prev: number | null } | null
  calls?: { now: [number, number]; prev: [number, number] } | null
  waiting?: { count: number; longestMin: number | null } | null
  missedCalls?: { count: number; oldestMin: number | null } | null
  /** The ET hour now (0-23), for "overdue past 3 PM". */
  hourET: number
}

const MIN_N = 5
const pct = (a: number, b: number) => b > 0 ? Math.round((a / b) * 100) : null
const plural = (n: number, one: string, many = one + 's') => n === 1 ? one : many
/** "6", "1 h 20" for minutes on a wall. */
export function minText(m: number): { value: string; unit: string } {
  const r = Math.max(0, Math.round(m))
  return r < 60 ? { value: String(r), unit: 'min' } : { value: Math.floor(r / 60) + ' h ' + (r % 60 ? String(r % 60) : ''), unit: r % 60 ? 'min' : '' }
}
/** "17 West · Eden · Pelican" (+N more): building names only, most first, at most `max`. */
export function buildingList(names: string[], max = 3): string {
  const n: Record<string, number> = {}
  for (const b of names) if (b) n[b] = (n[b] || 0) + 1
  const keys = Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b))
  const head = keys.slice(0, max).join(' · ')
  return keys.length > max ? head + ' +' + (keys.length - max) : head
}
/** Change in points: "▲ 4 pts vs last week", or null when level/unknown. Higher is better unless `lowerBetter`. */
export function ptsDelta(now: number | null, prev: number | null, o: { lowerBetter?: boolean; unit?: string; vs?: string } = {}): Tile['delta'] | undefined {
  if (now == null || prev == null || !Number.isFinite(now) || !Number.isFinite(prev)) return undefined
  const d = Math.round(now - prev)
  if (d === 0) return { text: 'Same as ' + (o.vs || 'last week'), good: null }
  const up = d > 0
  const unit = o.unit ?? (Math.abs(d) === 1 ? 'pt' : 'pts')
  return { text: (up ? '▲ ' : '▼ ') + Math.abs(d) + ' ' + unit + ' vs ' + (o.vs || 'last week'), good: o.lowerBetter ? !up : up }
}

/** Rows for one market view. 'All' keeps every row; a market keeps rows whose market matches. */
export function inMarket<T extends { market?: string | null }>(rows: T[], m: WallMarket): T[] {
  return m === 'All' ? rows : rows.filter(r => String(r.market || '') === m)
}
const marketOfListing = (units: UnitIn[] | null | undefined) => {
  const out: Record<string, UnitIn> = {}
  for (const u of units || []) out[u.listing] = u
  return out
}
/** Rows on homes in the wall's base, in this market. 'All' still drops rows on listings outside the base (Botanica etc). */
const onHomes = <T extends { listing: string | null }>(rows: T[], where: Record<string, UnitIn>, m: WallMarket) =>
  rows.filter(t => !!t.listing && !!where[t.listing] && (m === 'All' || where[t.listing].market === m))
const tasksIn = (tasks: TaskIn[], where: Record<string, UnitIn>, m: WallMarket) => onHomes(tasks, where, m)
const isDoneTask = (t: { status?: string | null; finished_at?: string | null }) => !!t.finished_at || /finish|complete|approved|closed/i.test(String(t.status || ''))

// ── THE BIG-NUMBER WALL ─────────────────────────────────────────────────────────────────────────────
export function wallTiles(x: WallIn, m: WallMarket): Tile[] {
  const out: Tile[] = []
  const where = marketOfListing(x.units)
  const units = x.units ? inMarket(x.units, m) : null
  const occ = (rows: UnitIn[]) => homesOcc(rows, x.covers)

  if (units && units.length) {
    const o = occ(units)
    const p = pct(o.occ, o.all)
    const lw = x.unitsLastWeek ? occ(inMarket(x.unitsLastWeek, m)) : null
    if (p != null) out.push({ key: 'occ', label: 'Homes occupied tonight', value: String(p), unit: '%', hero: true, delta: lw && lw.all ? ptsDelta(p, pct(lw.occ, lw.all), { vs: 'last ' + weekday(x.nowMs) }) : undefined })
    const arr = units.filter(u => u.arrival).length
    const split = m === 'All'
      ? (['Miami', 'Broward', 'North'] as WallMarket[]).map(k => ({ k, n: units.filter(u => u.arrival && u.market === k).length })).filter(r => r.n > 0).map(r => r.n + ' ' + MARKET_NAME[r.k])
      : []
    out.push({ key: 'in', label: 'Check-ins today', value: String(arr), side: split.length ? split : undefined })
    out.push({ key: 'out', label: 'Check-outs today', value: String(units.filter(u => u.departure).length) })
  }
  if (x.tasks) {
    const cl = tasksIn(x.tasks, where, m).filter(t => t.kind === 'clean')
    if (cl.length) {
      const done = cl.filter(isDoneTask).length
      out.push({ key: 'cleans', label: 'Cleans done', value: String(done), unit: '/' + cl.length, bar: pct(done, cl.length) ?? 0 })
    }
  }
  if (x.reviews) {
    const rs = onHomes(x.reviews, where, m)
    if (rs.length >= MIN_N) {
      const avg = Math.round((rs.reduce((a, r) => a + r.stars, 0) / rs.length) * 10) / 10
      out.push({ key: 'reviews', label: 'Reviews, last 30 days', value: avg.toFixed(1), unit: '★', sub: rs.length + ' ' + plural(rs.length, 'review') })
    }
  }
  if (m === 'All' && x.replyMin && x.replyMin.now != null) {
    const t = minText(x.replyMin.now)
    const d = x.replyMin.prev == null ? undefined : ptsDelta(Math.round(x.replyMin.now), Math.round(x.replyMin.prev), { lowerBetter: true, unit: 'min' })
    out.push({ key: 'reply', label: 'First reply to guests', value: t.value, unit: t.unit, sub: d ? undefined : 'median, last 7 days', delta: d })
  }
  if (m === 'All' && x.calls && x.calls.now[1] >= MIN_N) {
    const a = pct(x.calls.now[0], x.calls.now[1])!
    const b = x.calls.prev[1] >= MIN_N ? pct(x.calls.prev[0], x.calls.prev[1]) : null
    out.push({ key: 'calls', label: 'Calls answered', value: String(a), unit: '%', sub: 'last 7 days', delta: ptsDelta(a, b) })
  }
  if (x.maint) {
    const ms = onHomes(x.maint, where, m)
    out.push({ key: 'maint', label: 'Maintenance open', value: String(ms.length) })
  }
  if (x.cleanWeek) {
    const cw = onHomes(x.cleanWeek, where, m)
    const now = cw.filter(r => r.week === 'now'), prev = cw.filter(r => r.week === 'prev')
    if (now.length >= MIN_N) {
      const a = pct(now.filter(r => r.ok).length, now.length)!
      const b = prev.length >= MIN_N ? pct(prev.filter(r => r.ok).length, prev.length) : null
      out.push({ key: 'before', label: 'Cleans before check-in', value: String(a), unit: '%', sub: 'last 7 days', delta: ptsDelta(a, b) })
    }
  }
  if (x.glitches) {
    const gs = inMarket(x.glitches, m)
    out.push({ key: 'issues', label: 'Guest issues open', value: String(gs.filter(g => g.open).length) })
  }
  if (units && units.length) {
    const o = occ(units)
    out.push({ key: 'house', label: 'Homes with guests tonight', value: String(o.occ), sub: 'of ' + o.all + ' homes' })
  }
  return out
}

/** Homes occupied / homes. With a home map, each physical home counts once and is occupied when any listing covering
 *  it is; without one, each listing row counts. */
export function homesOcc(rows: UnitIn[], covers?: Record<string, string[]> | null): { occ: number; all: number } {
  if (!covers) return { occ: rows.filter(u => u.state === 'occupied').length, all: rows.length }
  const all = new Set<string>(), occ = new Set<string>()
  for (const u of rows) for (const h of covers[u.listing] || []) { all.add(h); if (u.state === 'occupied') occ.add(h) }
  return { occ: occ.size, all: all.size }
}

// ── OPS WATCH ───────────────────────────────────────────────────────────────────────────────────────
/** Inspections still open after this ET hour are overdue. */
export const INSPECTION_DUE_HOUR = 15
export function opsTiles(x: WallIn, m: WallMarket): Tile[] {
  const out: Tile[] = []
  const where = marketOfListing(x.units)
  const units = x.units ? inMarket(x.units, m) : null
  const tasks = x.tasks ? tasksIn(x.tasks, where, m) : null
  const bld = (listing: string | null) => (listing && where[listing]?.building) || ''

  if (units && tasks) {
    const cleans = tasks.filter(t => t.kind === 'clean')
    const doneAt = new Set(cleans.filter(isDoneTask).map(t => String(t.listing)))
    const openAt = new Set(tasks.filter(t => (t.kind === 'clean' || t.kind === 'inspection') && !isDoneTask(t)).map(t => String(t.listing)))
    // SAME-DAY TURNS (Jon 12-14: this name, never "arriving before clean"): a guest leaves and a guest arrives today.
    const turns = units.filter(u => u.arrival && u.departure)
    if (turns.length) {
      const dirty = turns.filter(u => !doneAt.has(u.listing))
      out.push({ key: 'turns', label: 'Same-day turns', value: String(dirty.length), unit: '/' + turns.length, sub: dirty.length ? 'not clean yet · ' + buildingList(dirty.map(u => u.building)) : 'all clean', act: dirty.length > 0 })
    }
    const open = cleans.filter(t => !isDoneTask(t))
    if (cleans.length) {
      const nobody = open.filter(t => !(t.assignees > 0))
      out.push({ key: 'unassigned', label: 'Cleans unassigned', value: String(nobody.length), sub: nobody.length ? buildingList(nobody.map(t => bld(t.listing))) || undefined : undefined, act: nobody.length > 0 })
      out.push({ key: 'left', label: 'Cleans left today', value: String(open.length), sub: 'of ' + cleans.length + ' due today' })
    }
    const arr = units.filter(u => u.arrival)
    if (arr.length) {
      // ready = nothing open on it today, and a turn's clean is done
      const ready = arr.filter(u => !openAt.has(u.listing) && (!u.departure || doneAt.has(u.listing))).length
      out.push({ key: 'ready', label: 'Homes ready for tonight', value: String(ready), unit: '/' + arr.length, sub: 'clean and inspected' })
    }
    const insp = tasks.filter(t => t.kind === 'inspection')
    if (insp.length) {
      const left = insp.filter(t => !isDoneTask(t)).length
      const overdue = x.hourET >= INSPECTION_DUE_HOUR ? left : 0
      out.push({ key: 'insp', label: 'Inspections left', value: String(left), sub: overdue ? overdue + ' overdue past 3 PM' : 'of ' + insp.length + ' today', act: overdue > 0 })
    }
  }
  if (m === 'All' && x.waiting) {
    const w = x.waiting
    out.push({ key: 'waiting', label: 'Guests waiting', value: String(w.count), sub: w.count && w.longestMin != null ? 'on a reply · longest ' + minText(w.longestMin).value + ' ' + minText(w.longestMin).unit : 'on a reply', act: w.count > 0 })
  }
  if (m === 'All' && x.missedCalls) {
    const c = x.missedCalls
    out.push({ key: 'missed', label: 'Calls to return', value: String(c.count), sub: c.count && c.oldestMin != null ? 'missed · oldest ' + minText(c.oldestMin).value + ' ' + minText(c.oldestMin).unit + ' ago' : 'missed calls not returned', act: c.count > 0 })
  }
  if (x.maint) {
    const urgent = onHomes(x.maint, where, m).filter(t => t.urgent)
    out.push({ key: 'urgent', label: 'Urgent maintenance', value: String(urgent.length), sub: urgent.length ? buildingList(urgent.map(t => bld(t.listing))) || undefined : undefined, act: urgent.length > 0 })
  }
  if (x.glitches) {
    const gs = inMarket(x.glitches, m)
    const opened = gs.filter(g => g.openedToday).length, closed = gs.filter(g => g.closedToday).length
    out.push({ key: 'glitches', label: 'Guest issues opened today', value: String(opened), sub: closed + ' closed today' })
  }
  if (x.tomorrow && x.tomorrow.length) {
    const t = inMarket(x.tomorrow, m)
    const arr = t.filter(u => u.arrival).length, turns = t.filter(u => u.arrival && u.departure).length
    out.push({ key: 'tomorrow', label: 'Arrivals tomorrow', value: String(arr), sub: turns + ' same-day ' + plural(turns, 'turn') })
  }
  return out
}

/** The markets worth a turn on the wall: All, then each market that has homes today. */
export function wallMarkets(units: UnitIn[] | null | undefined): WallMarket[] {
  if (!units || !units.length) return []
  return WALL_MARKETS.filter(m => m === 'All' || units.some(u => u.market === m))
}

function weekday(ms: number): string {
  try { return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/New_York' }).format(new Date(ms)) } catch { return 'week' }
}
