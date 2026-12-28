// KPI FROM ERIC'S DRR (Jon 2026-12-18 22:37Z: "It should pull the data directly from Erick's app … all the KPI data").
// Eric's kpi-scorecard document (rev_feed_row 'doc:kpi-scorecard', synced hourly) carries, per unit, the clean's
// budget minutes and, per housekeeper, the window's clocked hours, cleans, minutes per clean, speed vs budget and score.
// These rules only READ that document. Where it has no number, callers fall back to the Lighthouse calculation and
// label it "Lighthouse estimate". Pure and self-contained (no imports) so the tests run in node.

const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : null }
const arr = (v: unknown): any[] => { if (Array.isArray(v)) return v; if (typeof v === 'string') { try { const j = JSON.parse(v); return Array.isArray(j) ? j : [] } catch { return [] } } return [] }
/** A list as the feed carries it: an array, or the JSON text of one. */
export const drrList = arr
export const unitKey = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/** units[] → unit name (lowercased) → budget minutes for one clean. Units without a budget are left out. */
export function drrUnitMinutes(units: unknown): Map<string, number> {
  const m = new Map<string, number>()
  for (const u of arr(units)) {
    const k = unitKey(u?.unit); const b = num(u?.budgetMinutes)
    if (k && b != null && b > 0) m.set(k, Math.round(b))
  }
  return m
}

export type KpiSrc = 'drr' | 'estimate' | 'none'
/** One clean's KPI minutes: 0 when outsourced/owner-cleaned (not our cleaners' time), else Eric's budget for the unit,
 *  else the Lighthouse estimate. */
export function kpiMinutesFor(unitName: string, drr: Map<string, number>, est: { minutes: number | null; skip: boolean }): { min: number; src: KpiSrc } {
  if (est.skip) return { min: 0, src: 'none' }
  const d = drr.get(unitKey(unitName))
  if (d != null) return { min: d, src: 'drr' }
  if (est.minutes != null && est.minutes > 0) return { min: est.minutes, src: 'estimate' }
  return { min: 0, src: 'none' }
}

/** MIAMI / BROWARD / PALMBEACH → the desk markets (Palm Beach is "North" in Lighthouse). */
export function drrMarket(region: unknown): 'Miami' | 'Broward' | 'North' | '' {
  const r = String(region ?? '').toUpperCase().replace(/[^A-Z]/g, '')
  if (r === 'MIAMI') return 'Miami'
  if (r === 'BROWARD') return 'Broward'
  if (r === 'PALMBEACH' || r === 'WESTPALM' || r === 'NORTH') return 'North'
  return ''
}

/** "Maria Fernanda Soto" → "Maria S." (the scorecard's way, so two Marias stay apart). */
export function shortName(name: string): string {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (p.length < 2) return p[0] || ''
  const last = p[p.length - 1]
  return /^[A-Za-zÀ-ÿ]\.$/.test(last) ? p.join(' ') : `${p[0]} ${last.charAt(0).toUpperCase()}.`
}

export type DrrPerson = { name: string; market: string; cleans: number; hoursClocked: number | null; minPerClean: number | null; vsBudget: number | null; score: number | null; slow: boolean; shared: boolean; counted: boolean }
export type DrrTeam = { people: number; cleans: number; hoursClocked: number | null; minPerClean: number | null; vsBudget: number | null; score: number | null; slow: boolean }
/** Speed vs budget is actual ÷ budget: 1.00 = on budget, lower is faster. At or over this it is flagged (navy bold, never red). */
export const SLOW_AT = 1.1
const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100

/** The housekeepers in the given desk markets (null = all), each person's window numbers, and the team line:
 *  clocked hours and cleans summed, minutes per clean weighted by cleans, speed weighted by budgeted cleans, score
 *  weighted by cleans over ranked people. Shared (agency) logins count in the team totals but show as one line. */
export function drrTeam(housekeepers: unknown, markets: string[] | null, counts?: (name: string, shared: boolean) => boolean): { people: DrrPerson[]; team: DrrTeam } {
  const people: DrrPerson[] = []
  let cl = 0, hrs = 0, anyH = false, mpcW = 0, mpcN = 0, vbW = 0, vbN = 0, scW = 0, scN = 0
  for (const h of arr(housekeepers)) {
    const name = String(h?.name ?? '').trim(); if (!name) continue
    const market = drrMarket(h?.region)
    if (markets && !markets.includes(market)) continue
    const cleans = num(h?.cleans) ?? 0
    const hc = num(h?.hoursClocked); const hoursClocked = hc != null && hc > 0 ? r1(hc) : null
    const mpc = num(h?.minutesPerClean); const vb = num(h?.vsBudget); const sc = num(h?.score)
    const bc = num(h?.budgetCleans) ?? cleans
    const shared = h?.shared === true || h?.shared === 'true'
    const ranked = h?.ranked === true || h?.ranked === 'true'
    // Staffing (Jon 22:54Z): who the KPI applies to comes from our scheduling; a person it doesn't apply to stays listed but
    // leaves the team totals.
    const counted = counts ? counts(name, shared) : true
    people.push({ name: shared ? name : shortName(name), market, cleans, hoursClocked, minPerClean: mpc != null ? Math.round(mpc) : null, vsBudget: vb != null ? r2(vb) : null, score: sc != null && ranked && !shared ? Math.round(sc) : null, slow: vb != null && vb >= SLOW_AT, shared, counted })
    if (!counted) continue
    cl += cleans
    if (hoursClocked != null) { hrs += hc as number; anyH = true }
    if (mpc != null && cleans > 0) { mpcW += mpc * cleans; mpcN += cleans }
    if (vb != null && bc > 0) { vbW += vb * bc; vbN += bc }
    if (sc != null && ranked && !shared && cleans > 0) { scW += sc * cleans; scN += cleans }
  }
  people.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.cleans - a.cleans || a.name.localeCompare(b.name))
  const vsBudget = vbN ? r2(vbW / vbN) : null
  return { people, team: { people: people.length, cleans: cl, hoursClocked: anyH ? r1(hrs) : null, minPerClean: mpcN ? Math.round(mpcW / mpcN) : null, vsBudget, score: scN ? Math.round(scW / scN) : null, slow: vsBudget != null && vsBudget >= SLOW_AT } }
}

/** Which source a set of cleans used: all Eric's, all estimate, or mixed (for the footnote). */
export function srcSummary(srcs: KpiSrc[]): 'drr' | 'estimate' | 'mixed' | null {
  const s = new Set(srcs.filter(x => x !== 'none'))
  if (!s.size) return null
  return s.size > 1 ? 'mixed' : (s.has('drr') ? 'drr' : 'estimate')
}

/** The footnote under KPI hours: where the numbers came from. Empty when there are no cleans. */
export function kpiSourceLine(src: 'drr' | 'estimate' | 'mixed' | null | undefined): string {
  if (src === 'drr') return "KPI hours from Eric's scorecard"
  if (src === 'mixed') return "KPI hours from Eric's scorecard · some units: Lighthouse estimate"
  if (src === 'estimate') return 'KPI hours: Lighthouse estimate'
  return ''
}
