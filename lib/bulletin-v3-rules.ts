// BULLETIN v3 (Jon, 2026-12-21 7:15 AM ET: "clean up the bulletin… It should show KPIs, some highlights, etc., and
// alerts"; approved the mockup 7:21 AM ET). Spec: /mnt/project-files/bulletin/bulletin-revamp-spec.md, "v3".
// Pure: rows in, numbers out. No imports, so the test runs it directly. Counts only: no guest names, phones or $.
// The Ops desk owns cleans, inspections, hours vs KPI and ready-by-check-in; none of those are here.
// Pillar: Absolute clarity.

const t = (v: any): number => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : NaN }
const HOUR = 3600e3, DAY = 864e5

// ── "Needs someone now" ──────────────────────────────────────────────────────────────────────────────
export type AlertKey = 'waiting' | 'missed' | 'claims' | 'glitches'
export type Alert = { key: AlertKey; n: number; label: string; sub: string; urgent: boolean; tile: string }
/** The four alerts, hidden at 0. Red outline only for guests waiting and calls not returned (spec). `tile` = the Today
 *  tile it opens (DayKpis keys). */
export function alertsOf(c: { waiting: number; missed: number; claims: number; glitches: number }): Alert[] {
  const all: Alert[] = [
    { key: 'waiting', n: c.waiting, label: c.waiting === 1 ? 'guest waiting over 1h' : 'guests waiting over 1h', sub: 'Messages', urgent: true, tile: 'messages' },
    { key: 'missed', n: c.missed, label: c.missed === 1 ? 'missed call not returned' : 'missed calls not returned', sub: 'Last 24 hours', urgent: true, tile: 'missed' },
    { key: 'claims', n: c.claims, label: c.claims === 1 ? 'claim due, not filed' : 'claims due, not filed', sub: 'Due within 2 days', urgent: false, tile: 'claims' },
    { key: 'glitches', n: c.glitches, label: c.glitches === 1 ? 'guest issue open over 2 days' : 'guest issues open over 2 days', sub: 'Glitches', urgent: false, tile: 'glitches' },
  ]
  return all.filter(a => a.n > 0)
}
/** Guests whose unanswered run began over an hour ago. */
export function waitingOverHour(rows: { awaiting_since?: string | null; last_guest_at?: string | null }[], now: number): number {
  return rows.filter(r => { const s = t(r.awaiting_since || r.last_guest_at); return Number.isFinite(s) && now - s > HOUR }).length
}
/** Claims with a deadline within 2 days (or past), not filed and not decided. Dates are Eastern YYYY-MM-DD. */
export function claimsDue(rows: { due_on?: string | null; deadline_on?: string | null; submitted_on?: string | null; decided_on?: string | null; stage?: string | null }[], todayYmd: string): number {
  const lim = new Date(Date.parse(todayYmd + 'T12:00:00Z') + 2 * DAY).toISOString().slice(0, 10)
  return rows.filter(c => {
    const due = String(c.due_on || c.deadline_on || '').slice(0, 10)
    return !!due && due <= lim && !c.submitted_on && !c.decided_on && c.stage !== 'closed'
  }).length
}
/** Open glitches created more than 2 days ago. */
export function glitchesOld(rows: { created_at?: string | null }[], now: number): number {
  return rows.filter(g => { const c = t(g.created_at); return Number.isFinite(c) && now - c > 2 * DAY }).length
}

// ── "This week vs last week" ────────────────────────────────────────────────────────────────────────
export type Range = { from: string; to: string }
const inR = (v: any, r: Range) => { const n = t(v); return Number.isFinite(n) && n >= t(r.from) && n < t(r.to) }
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null)

/** Average stars of reviews written in the range (Guesty's own date), already on a 5-star scale. */
export function ratingOf(rows: { stars: number | null; at: string | null }[], r: Range): { avg: number | null; n: number; five: number; low: number } {
  const xs = rows.filter(x => typeof x.stars === 'number' && inR(x.at, r)).map(x => x.stars as number)
  return {
    avg: xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null,
    n: xs.length, five: xs.filter(s => s >= 4.8).length, low: xs.filter(s => s <= 3).length,
  }
}
/** % of guest threads in the range a person answered within 1h. A thread still waiting over an hour with no reply from
 *  a person is a miss (same rule as the inbox speed share); threads we can't classify are left out. */
export function repliedPct(rows: { last_guest_at?: string | null; human_first_ms?: number | null; awaiting?: boolean | null; awaiting_since?: string | null }[], r: Range, now: number): number | null {
  let hit = 0, all = 0
  for (const x of rows) {
    if (!inR(x.last_guest_at, r)) continue
    const h = x.human_first_ms == null ? NaN : Number(x.human_first_ms)
    if (Number.isFinite(h) && h >= 0) { all++; if (h <= HOUR) hit++; continue }
    const s = t(x.awaiting_since || x.last_guest_at)
    if (x.awaiting && Number.isFinite(s) && now - s > HOUR) all++
  }
  return pct(hit, all)
}
/** Occupancy: occupied / (occupied + vacant) unit-days. Owner stays and blocks are left out of both. */
export function occupancyPct(c: { occupied: number; vacant: number }): number | null { return pct(c.occupied, c.occupied + c.vacant) }

export type V3Kpi = { key: string; label: string; value: number | null; prior: number | null; unit: 'stars' | 'pct' | 'ratio' | 'days'; sub?: string; /** higher is better */ up: boolean; /** closed/opened */ pair?: [number, number]; priorPair?: [number, number] }
/** The change line under a tile: "vs 4.54 last week", with an arrow. Bad changes are flagged (navy bold, never red). */
export function changeLine(k: V3Kpi, priorWord: string): { text: string; bad: boolean } {
  const fmt = (v: number) => k.unit === 'stars' ? v.toFixed(2) : k.unit === 'pct' ? v + '%' : k.unit === 'days' ? v.toFixed(1) : String(v)
  if (k.unit === 'ratio') {
    if (!k.pair) return { text: 'could not be read', bad: false }
    if (!k.priorPair) return { text: 'no ' + priorWord + ' to compare', bad: false }
    const [c, o] = k.pair || [0, 0], [pc, po] = k.priorPair
    return { text: `${pc} / ${po} ${priorWord}`, bad: c < o && pc >= po }
  }
  if (k.value == null || k.prior == null) return { text: k.prior == null ? 'no ' + priorWord + ' to compare' : 'vs ' + fmt(k.prior) + ' ' + priorWord, bad: false }
  const d = k.value - k.prior
  const arrow = Math.abs(d) < 1e-9 ? '' : d > 0 ? '▲ ' : '▼ '
  return { text: arrow + 'vs ' + fmt(k.prior) + ' ' + priorWord, bad: Math.abs(d) > 1e-9 && (d > 0) !== k.up }
}

/** The six tiles, in spec order. */
export function kpisOf(a: {
  rating: { now: number | null; prior: number | null; n: number }
  replied: { now: number | null; prior: number | null }
  answered: { now: number | null; prior: number | null; n?: number; of?: number }
  /** null = the glitch read failed: the tile shows "—", never 0 / 0 */
  glitch: { closed: number; opened: number; pClosed: number; pOpened: number } | null
  close: { now: number | null; prior: number | null }
  occ: { now: number | null; prior: number | null }
}): V3Kpi[] {
  return [
    { key: 'rating', label: 'Guest rating', value: a.rating.now, prior: a.rating.prior, unit: 'stars', up: true, sub: a.rating.n + (a.rating.n === 1 ? ' review' : ' reviews') },
    { key: 'replied', label: 'Guests replied to within 1h', value: a.replied.now, prior: a.replied.prior, unit: 'pct', up: true },
    { key: 'answered', label: 'Calls answered', value: a.answered.now, prior: a.answered.prior, unit: 'pct', up: true, sub: a.answered.of ? `${a.answered.n ?? 0} of ${a.answered.of} calls` : undefined },
    a.glitch
      ? { key: 'issues', label: 'Guest issues closed / opened', value: a.glitch.closed, prior: a.glitch.pClosed, unit: 'ratio', up: true, pair: [a.glitch.closed, a.glitch.opened], priorPair: [a.glitch.pClosed, a.glitch.pOpened] }
      : { key: 'issues', label: 'Guest issues closed / opened', value: null, prior: null, unit: 'ratio', up: true },
    { key: 'close', label: 'Days to close an issue', value: a.close.now, prior: a.close.prior, unit: 'days', up: false },
    { key: 'occ', label: 'Occupancy', value: a.occ.now, prior: a.occ.prior, unit: 'pct', up: true },
  ]
}

/** Watch: only what the tiles above don't already say, each with who owns it and a link to that desk. */
export type Watch = { text: string; href: string }
export function watchOf(c: { lowReviews: number }, rangeWord: string): Watch[] {
  const out: Watch[] = []
  if (c.lowReviews > 0) out.push({ text: `${c.lowReviews} ${c.lowReviews === 1 ? 'review' : 'reviews'} at 3★ or under ${rangeWord} · Reviews desk to reply`, href: '/reviews' })
  return out
}
