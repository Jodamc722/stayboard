// THE TEAM SCORECARD, MONTH BY MONTH (Jon, 2026-12-08: "a robust scorecard and history for each team
// member. This needs to sync with their stats, be correct and ensure we are on top of this").
//
// ONE PERSON, ONE MONTH, THE SAME RULES AS EVERYWHERE ELSE. Nothing here is a new definition:
//   departure clean      lib/breezeway isDepartureCleanName (the one shared rule)
//   who did it           Breezeway finished_by_name + assignees, matched to a person by name and by every
//                        other spelling on file (lib/team-portal isPerson: roster merges + the name links
//                        set on this page)
//   ready by 4 pm        only a clean finished on a day a guest arrives in that unit has a deadline; late =
//                        finished after 4 pm Eastern (the Team tab and the portal count it the same way)
//   supervisor check     a finished inspection by a supervisor/manager (lib/team-portal isInspector), on the
//                        same unit, within 3 days after the clean; pass rate from inspection_results where
//                        the inspection was on a scored template
//   guest cleanliness    the guest's Airbnb cleanliness rating (1–5), credited to the LAST departure clean
//                        finished on or before the day that guest checked in (within 14 days) — the clean
//                        the guest actually walked into. Credited to the month the stay began.
//   hours                Homebase punches in the month (every location)
//
// THE DATA CHECK is the other half of "be correct": for every month it records how many departure cleans
// Breezeway has, how many were credited to a team member, and every name on a clean or a punch that matched
// nobody, with how many cleans / hours sit under it. A name there is work that is not on anyone's card yet;
// linking it (or marking it "not on the team") is one tap on the page.
//
// THE SCORE (0–100) is a summary, never the only thing shown. It is built only from the parts with enough
// behind them, each scaled from a floor (0) to perfect (100), and re-weighted over the parts present:
//   guest cleanliness 35 · supervisor pass rate 25 · ready by 4 pm 25 · clocked in on days worked 15
// Fewer than 5 departure cleans in the month: no score.
import 'server-only'
import { roleOf } from './team-roles'
import { supabaseAdmin } from './supabase-admin'
import { isDepartureCleanName } from './breezeway'
import { listPeople } from './training'
import { getTimecardsAudited } from './homebase-labor'
import { LIVE_STAY_STATUSES } from './basis'
import { primeAliases, primeInspectors, isPerson, isInspector, resetAliases } from './team-portal'
import { getSettingFresh, setSetting } from './app-settings'
import { faultsFor, counts } from './review-fault'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const norm = (v: any) => str(v).replace(/\s+/g, ' ').toLowerCase()
const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))
const etHM = (iso: string) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(iso)); const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0); return (g('hour') % 24) * 60 + g('minute') }
const plusDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export const monthOf = (d: string) => d.slice(0, 7)
export const nextMonth = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return mo === 12 ? (y + 1) + '-01' : y + '-' + String(mo + 1).padStart(2, '0') }
export const prevMonth = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return mo === 1 ? (y - 1) + '-12' : y + '-' + String(mo - 1).padStart(2, '0') }
export const todayET = () => etDay(new Date().toISOString())

const ARRIVAL_MIN = 16 * 60
const INSPECT_WINDOW_DAYS = 3
const GUEST_LOOKBACK_DAYS = 14
export const MIN_CLEANS_FOR_SCORE = 5
/** Each part's weight and the range it is scaled over (floor → 0 points, top → 100). */
export const SCORE_PARTS = {
  guest: { label: 'Guest cleanliness vs each unit\'s normal', weight: 35, floor: 4.0, top: 5.0, min: 5 },
  pass: { label: 'Supervisor pass rate', weight: 25, floor: 0.8, top: 1.0, min: 3 },
  ready: { label: 'Ready by 4 pm', weight: 25, floor: 0.75, top: 1.0, min: 3 },
  clock: { label: 'Clocked in on days worked', weight: 15, floor: 0.8, top: 1.0, min: 3 },
} as const
type PartKey = keyof typeof SCORE_PARTS

export type ScorePart = { key: PartKey; label: string; value: number; n: number; points: number; weight: number }
export type MonthCard = {
  month: string; key: string; name: string; market: string | null; track: string | null
  cleans: number; turns: number; late: number; onTime: number | null
  otherTasks: number; maintenance: number
  inspected: number; scored: number; passAvg: number | null; misses: number
  guestN: number; guestAvg: number | null; guestLow: number
  /** Her ratings against each unit's normal: the average gap, and that gap put back on the 1–5 scale. */
  guestVsUnit: number | null; guestAdj: number | null
  lowStays: { reviewId?: string; unit: string; checkIn: string; rating: number; comment: string; reason?: string; by?: string | null; norm?: number }[]
  /** Low ratings taken off her card because they were not about her clean (lib/review-fault). */
  guestExcluded: { reviewId: string; unit: string; checkIn: string; rating: number; comment: string; reason: string; by: string }[]
  /** Her guest ratings by building, against each building's normal. */
  byBuilding: { building: string; n: number; avg: number; norm: number }[]
  inspectionsDone: number
  hours: number | null; daysWorked: number | null; workDays: number; noClockDays: string[]
  cleansPerDay: number | null
  lastClean: string | null
  score: number | null; parts: ScorePart[]
}
export type MonthCheck = {
  month: string; from: string; to: string; partial: boolean
  cleansFound: number; cleansCredited: number; cleansNobody: number
  inspectionsFound: number; inspectionsWithClean: number; scoredInspections: number
  reviewsWithCleanliness: number; reviewsCredited: number; reviewsExcluded: number
  /** lead: a supervisor/manager by name (lib/team-portal isInspector) — known, just not in the portal yet. */
  unmatched: { name: string; source: 'breezeway' | 'homebase'; cleans: number; tasks: number; hours: number; lead?: boolean }[]
  homebase: { ok: boolean; error: string | null; cards: number; hours: number; hoursCredited: number }
  people: number
}

// ---------------------------------------------------------------- name links (shared with the portals)
// Jon links a spelling to a person (or marks it as not on the team) from the data check. lib/team-portal
// primeAliases() reads the same setting, so the portal, the Team tab and this card agree.
export const NAME_LINKS_KEY = 'team_name_links'
export async function nameLinks(): Promise<Record<string, string>> {
  const v = await getSettingFresh<Record<string, string>>(NAME_LINKS_KEY, {}).catch(() => ({}))
  return v && typeof v === 'object' ? (v as Record<string, string>) : {}
}
export async function setNameLink(raw: string, target: string): Promise<{ ok: boolean; error?: string }> {
  const k = norm(raw)
  if (!k) return { ok: false, error: 'No name.' }
  const links = await nameLinks()
  if (!target) delete links[k]; else links[k] = target
  const r = await setSetting(NAME_LINKS_KEY, links)
  if (!r.ok) return { ok: false, error: r.error }
  resetAliases()
  return { ok: true }
}

const whoOf = (t: any): string[] => {
  const a = (Array.isArray(t.assignees) ? t.assignees : []).map((x: any) => str(x && typeof x === 'object' ? (x.name || [x.first_name, x.last_name].filter(Boolean).join(' ')) : x)).filter(Boolean)
  const f = str(t.finished_by_name)
  return f && a.indexOf(f) < 0 ? [f].concat(a) : a
}
async function page(build: (a: number, b: number) => any, max = 20): Promise<any[]> {
  let out: any[] = []
  for (let i = 0; i < max; i++) {
    const { data, error } = await build(i * 1000, i * 1000 + 999)
    if (error) throw new Error(error.message)
    if (!data || !data.length) break
    out = out.concat(data)
    if (data.length < 1000) break
  }
  return out
}
function cleanlinessOf(raw: any): { rating: number; comment: string } | null {
  const rr = (raw && (raw.rawReview || raw.raw)) || {}
  const arr = rr.category_ratings || rr.categoryRatings || rr.categories
  if (!Array.isArray(arr)) return null
  for (const c of arr) {
    const key = norm(c && (c.category || c.name)).replace(/\s+/g, '_')
    const rating = Number(c && (c.rating ?? c.value))
    if (key === 'cleanliness' && Number.isFinite(rating) && rating > 0) return { rating: Math.min(5, rating), comment: str(c && c.comment).slice(0, 200) }
  }
  return null
}
const scale = (v: number, floor: number, top: number) => Math.max(0, Math.min(100, ((v - floor) / (top - floor)) * 100))

/** The score from the parts present (see SCORE_PARTS); null under MIN_CLEANS_FOR_SCORE cleans. */
export function scoreOf(c: Pick<MonthCard, 'cleans' | 'guestN' | 'guestAvg' | 'guestAdj' | 'scored' | 'passAvg' | 'turns' | 'onTime' | 'workDays' | 'noClockDays' | 'hours'>): { score: number | null; parts: ScorePart[] } {
  const parts: ScorePart[] = []
  const add = (key: PartKey, value: number | null, n: number) => {
    const p = SCORE_PARTS[key]
    if (value == null || n < p.min) return
    parts.push({ key, label: p.label, value, n, points: Math.round(scale(value, p.floor, p.top)), weight: p.weight })
  }
  // Against each unit's normal when known (guestAdj), the plain average otherwise.
  add('guest', c.guestAdj ?? c.guestAvg, c.guestN)
  add('pass', c.passAvg, c.scored)
  add('ready', c.onTime, c.turns)
  if (c.hours != null) add('clock', c.workDays ? (c.workDays - c.noClockDays.length) / c.workDays : null, c.workDays)
  if (c.cleans < MIN_CLEANS_FOR_SCORE || !parts.length) return { score: null, parts }
  const w = parts.reduce((s, p) => s + p.weight, 0)
  return { score: Math.round(parts.reduce((s, p) => s + p.points * p.weight, 0) / w), parts }
}
export const gradeOf = (s: number | null) => s == null ? null : s >= 90 ? 'Excellent' : s >= 80 ? 'Strong' : s >= 70 ? 'Steady' : 'Needs coaching'

/** Compute one month for everyone on the team. Pure read: saveMonth() writes it. */
export async function computeMonth(month: string): Promise<{ cards: MonthCard[]; check: MonthCheck }> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('month must be YYYY-MM')
  const db = supabaseAdmin()
  const from = month + '-01', to = nextMonth(month) + '-01' // [from, to)
  const today = todayET()
  const last = today < to ? today : plusDays(to, -1) // the last day counted
  await primeAliases(); await primeInspectors()

  const [people, tpRes, links] = await Promise.all([listPeople(), db.from('training_people').select('key,role_track,active,market'), nameLinks()])
  const tp: Record<string, any> = {}
  for (const r of (tpRes.data || []) as any[]) tp[str(r.key)] = r
  // Everyone who has ever been on a track, active or not: last spring's cleans still belong to whoever did them.
  const team = people.filter(p => tp[p.key]?.role_track)
  const byKey: Record<string, typeof team[number]> = {}
  for (const p of team) byKey[p.key] = p
  const memo: Record<string, string | null> = {}
  const keyOf = (raw: string): string | null => {
    const k = norm(raw)
    if (!k) return null
    if (memo[k] !== undefined) return memo[k]
    const linked = links[k]
    if (linked === 'ignore') return (memo[k] = 'ignore')
    if (linked && byKey[linked]) return (memo[k] = linked)
    const hit = team.find(p => norm(p.name) === k) || team.find(p => isPerson(raw, p.name))
    return (memo[k] = hit ? hit.key : null)
  }

  // Window reads. Tasks from 14 days before the month: the clean a month's first guests walked into.
  const tFrom = new Date(plusDays(from, -GUEST_LOOKBACK_DAYS - 1) + 'T00:00:00Z').toISOString()
  const tTo = new Date(plusDays(to, 1) + 'T12:00:00Z').toISOString()
  const [tasks, stays] = await Promise.all([
    page((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,reference_property_id,finished_at,assignees,finished_by_name,status')
      .gte('finished_at', tFrom).lt('finished_at', tTo).order('finished_at').order('id').range(a, b)),
    page((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in').in('status', LIVE_STAY_STATUSES)
      .gte('check_in', from).lt('check_in', to).order('check_in').order('id').range(a, b)),
  ])
  const done = tasks.filter(t => t.finished_at && !/deleted|cancel/i.test(str(t.status)))
  const inMonth = (iso: string) => { const d = etDay(iso); return d >= from && d < to }
  const arriving: Record<string, boolean> = {}
  for (const s of stays) arriving[str(s.listing_id) + '|' + str(s.check_in).slice(0, 10)] = true

  const blank = (k: string): MonthCard => {
    const p = byKey[k]
    return {
      month, key: k, name: p.name, market: p.market || tp[k]?.market || null, track: roleOf(tp[k]?.role_track),
      cleans: 0, turns: 0, late: 0, onTime: null, otherTasks: 0, maintenance: 0,
      inspected: 0, scored: 0, passAvg: null, misses: 0, guestN: 0, guestAvg: null, guestLow: 0, guestVsUnit: null, guestAdj: null, lowStays: [], guestExcluded: [], byBuilding: [],
      inspectionsDone: 0, hours: null, daysWorked: null, workDays: 0, noClockDays: [], cleansPerDay: null, lastClean: null, score: null, parts: [],
    }
  }
  const cards: Record<string, MonthCard> = {}
  const card = (k: string) => (cards[k] = cards[k] || blank(k))
  const workDays: Record<string, Record<string, boolean>> = {}
  const unmatched: Record<string, MonthCheck['unmatched'][number]> = {}
  const miss = (name: string, source: 'breezeway' | 'homebase') => (unmatched[source + '|' + norm(name)] = unmatched[source + '|' + norm(name)] || { name, source, cleans: 0, tasks: 0, hours: 0 })

  // Departure cleans by unit, oldest first (for "the clean before" lookups), plus the month's own work.
  const cleansByUnit: Record<string, { id: string; at: string; keys: string[] }[]> = {}
  let cleansFound = 0, cleansCredited = 0
  for (const t of done) {
    const at = str(t.finished_at)
    const names = whoOf(t)
    const keys = Array.from(new Set(names.map(keyOf).filter((k): k is string => !!k && k !== 'ignore')))
    const dep = str(t.type_department) === 'housekeeping' && isDepartureCleanName(t.name) && !!t.reference_property_id
    if (dep) (cleansByUnit[str(t.reference_property_id)] = cleansByUnit[str(t.reference_property_id)] || []).push({ id: str(t.id), at, keys })
    if (!inMonth(at)) continue
    const d = etDay(at)
    // A VENDOR CREW (2026-12-08): some vendor cleans are assigned to a whole crew list (Pro Bowl Cleaning
    // Services puts 14–16 names on every task). With nobody from the team on it, that is one vendor line in
    // the data check, not sixteen names to dismiss one by one.
    const crew = !keys.length && names.length > 3
    const crewName = crew ? (str(t.finished_by_name) || names[0]) + ' + ' + (names.length - 1) + ' others (crew)' : ''
    if (dep) {
      cleansFound++
      if (keys.length) cleansCredited++
      if (crew) miss(crewName, 'breezeway').cleans++
      else for (const n of names) if (!keyOf(n)) miss(n, 'breezeway').cleans++
    } else if (str(t.type_department) !== 'inspection') {
      if (crew) miss(crewName, 'breezeway').tasks++
      else for (const n of names) if (!keyOf(n)) miss(n, 'breezeway').tasks++
    }
    for (const k of keys) {
      const c = card(k)
      ;(workDays[k] = workDays[k] || {})[d] = true
      if (dep) {
        c.cleans++
        if (!c.lastClean || d > c.lastClean) c.lastClean = d
        if (arriving[str(t.reference_property_id) + '|' + d]) { c.turns++; if (etHM(at) > ARRIVAL_MIN) c.late++ }
      } else if (str(t.type_department) === 'maintenance') c.maintenance++
      else if (str(t.type_department) !== 'inspection') c.otherTasks++
    }
  }

  // Supervisor inspections in the month, and the clean each one checked.
  const insp = done.filter(t => str(t.type_department) === 'inspection' && inMonth(str(t.finished_at)) && whoOf(t).some(isInspector))
  const scores: Record<string, { pass: number | null; misses: number }> = {}
  const ids = insp.map(t => str(t.id))
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('inspection_results').select('task_id,pass_rate,misses').in('task_id', ids.slice(i, i + 200))
    for (const r of (data || []) as any[]) scores[str(r.task_id)] = { pass: r.pass_rate != null ? Number(r.pass_rate) : null, misses: Array.isArray(r.misses) ? r.misses.length : 0 }
  }
  const passSum: Record<string, number> = {}
  let withClean = 0, scoredN = 0
  for (const t of insp) {
    const at = str(t.finished_at)
    const inspectorKeys = Array.from(new Set(whoOf(t).filter(isInspector).map(keyOf).filter((k): k is string => !!k && k !== 'ignore')))
    for (const k of inspectorKeys) card(k).inspectionsDone++
    const list = cleansByUnit[str(t.reference_property_id)] || []
    const floor = new Date(new Date(at).getTime() - INSPECT_WINDOW_DAYS * 864e5).toISOString()
    let prior: { keys: string[] } | null = null
    for (let i = list.length - 1; i >= 0; i--) { if (list[i].at < at) { prior = list[i].at >= floor ? list[i] : null; break } }
    if (!prior) continue
    withClean++
    const sc = scores[str(t.id)]
    if (sc && sc.pass != null) scoredN++
    for (const k of prior.keys) {
      if (inspectorKeys.indexOf(k) >= 0) continue // their own clean, checked by themselves, is not a check
      const c = card(k)
      c.inspected++
      if (sc && sc.pass != null) { c.scored++; passSum[k] = (passSum[k] || 0) + sc.pass; c.misses += sc.misses }
    }
  }

  // Guest cleanliness: stays that began this month, the clean before each one.
  // TWO REFINEMENTS (Jon, 2026-12-08: "smart enough to remove reviews that were clearly out of her control and
  // intuitive on the property"):
  //   1. Every rating of 4 or under is read once (lib/review-fault): about her clean, or about something she
  //      could not control? Not-her-clean ratings come off her card and are listed for the manager with the
  //      reason, who can put any of them back.
  //   2. Each rating is measured against THAT unit's normal: its cleanliness average over the last 12 months,
  //      leaning on its building's average when the unit has few ratings (and the building on the portfolio's).
  //      A unit every guest rates 4.6 is not her fault; 4.6 there is par. The score uses how far above or below
  //      each unit's normal her ratings sit, put back on the 1–5 scale around the portfolio average.
  let reviewsWithCleanliness = 0, reviewsCredited = 0, reviewsExcluded = 0
  const stayById: Record<string, any> = {}
  for (const s of stays) stayById[str(s.id)] = s
  const sIds = Object.keys(stayById)
  const credit: { reviewId: string; rating: number; comment: string; listing: string; ci: string; keys: string[]; raw: any; content: string }[] = []
  for (let i = 0; i < sIds.length; i += 150) {
    const { data, error } = await db.from('guesty_reviews').select('id,raw,content,listing_id,removed_at,excluded_from_score').in('raw->>reservationId', sIds.slice(i, i + 150))
    if (error) throw new Error('reviews: ' + error.message)
    for (const r of (data || []) as any[]) {
      if (r.removed_at || r.excluded_from_score) continue
      const c = cleanlinessOf(r.raw)
      if (!c) continue
      reviewsWithCleanliness++
      const s = stayById[str(r.raw?.reservationId)]
      if (!s) continue
      const ci = str(s.check_in).slice(0, 10)
      const list = cleansByUnit[str(s.listing_id)] || []
      const lo = plusDays(ci, -GUEST_LOOKBACK_DAYS)
      let before: { keys: string[] } | null = null
      for (let j = list.length - 1; j >= 0; j--) { const d = etDay(list[j].at); if (d <= ci) { before = d >= lo ? list[j] : null; break } }
      if (!before || !before.keys.length) continue
      credit.push({ reviewId: str(r.id), rating: c.rating, comment: c.comment, listing: str(s.listing_id), ci, keys: before.keys, raw: r.raw, content: str(r.content) })
    }
  }
  const faults = await faultsFor(credit.filter(x => x.rating <= 4).map(x => ({ id: x.reviewId, rating: x.rating, raw: x.raw, content: x.content })))
  const norms = await unitNorms(to)
  const unitName: Record<string, string> = {}, bldOf: Record<string, string> = {}
  const listingIds = Array.from(new Set(credit.map(x => x.listing)))
  for (let i = 0; i < listingIds.length; i += 300) {
    const { data } = await db.from('guesty_listings').select('id,nickname,title,building').in('id', listingIds.slice(i, i + 300))
    for (const l of (data || []) as any[]) { unitName[str(l.id)] = str(l.nickname || l.title) || 'Unit'; bldOf[str(l.id)] = str(l.building) }
  }
  const guestSum: Record<string, number> = {}, devSum: Record<string, number> = {}
  const bb: Record<string, Record<string, { n: number; sum: number; normSum: number }>> = {}
  for (const x of credit) {
    const f = faults[x.reviewId]
    const unit = unitName[x.listing] || 'Unit'
    const norm = norms.of(x.listing, bldOf[x.listing] || '')
    if (!counts(f)) {
      reviewsExcluded++
      for (const k of x.keys) {
        const cc = card(k)
        if (cc.guestExcluded.length < 12) cc.guestExcluded.push({ reviewId: x.reviewId, unit, checkIn: x.ci, rating: x.rating, comment: x.comment, reason: f?.reason || '', by: f?.by || 'rule' })
      }
      continue
    }
    reviewsCredited++
    for (const k of x.keys) {
      const cc = card(k)
      cc.guestN++; guestSum[k] = (guestSum[k] || 0) + x.rating; devSum[k] = (devSum[k] || 0) + (x.rating - norm)
      const bld = bldOf[x.listing] || 'Other'
      const e = ((bb[k] = bb[k] || {})[bld] = bb[k][bld] || { n: 0, sum: 0, normSum: 0 })
      e.n++; e.sum += x.rating; e.normSum += norm
      if (x.rating <= 4) {
        cc.guestLow++
        if (cc.lowStays.length < 8) cc.lowStays.push({ reviewId: x.reviewId, unit, checkIn: x.ci, rating: x.rating, comment: x.comment, reason: f?.reason || '', by: f?.by || null, norm: Math.round(norm * 100) / 100 })
      }
    }
  }
  for (const k of Object.keys(cards)) {
    const c = cards[k]
    if (c.guestN) {
      c.guestVsUnit = Math.round((devSum[k] / c.guestN) * 100) / 100
      c.guestAdj = Math.max(1, Math.min(5, Math.round((norms.portfolio + devSum[k] / c.guestN) * 100) / 100))
    }
    c.byBuilding = Object.keys(bb[k] || {}).map(b => ({ building: b, n: bb[k][b].n, avg: Math.round((bb[k][b].sum / bb[k][b].n) * 100) / 100, norm: Math.round((bb[k][b].normSum / bb[k][b].n) * 100) / 100 }))
      .sort((x, y) => y.n - x.n)
  }

  // Homebase punches for the month.
  const hb: MonthCheck['homebase'] = { ok: true, error: null, cards: 0, hours: 0, hoursCredited: 0 }
  const hoursBy: Record<string, number> = {}, punchDays: Record<string, Record<string, boolean>> = {}
  try {
    const audit = await getTimecardsAudited(from, last)
    const failed = audit.failedWeeks
    if (failed.length) { hb.ok = false; hb.error = 'Homebase did not answer for ' + failed.length + ' week' + (failed.length === 1 ? '' : 's') }
    for (const c of audit.cards) {
      const d = str(c.date)
      if (d < from || d >= to) continue
      const h = Number(c.hours) || 0
      hb.cards++; hb.hours += h
      const k = keyOf(str(c.name))
      if (!k) { miss(str(c.name), 'homebase').hours += h; continue }
      if (k === 'ignore') continue
      hb.hoursCredited += h
      hoursBy[k] = (hoursBy[k] || 0) + h
      ;(punchDays[k] = punchDays[k] || {})[d] = true
    }
  } catch (e: any) { hb.ok = false; hb.error = str(e?.message || e).slice(0, 160) }

  // Everyone on an active track gets a card, even a quiet month (zero is an answer too).
  for (const p of team) if (tp[p.key]?.active !== false) card(p.key)
  const out = Object.keys(cards).map(k => {
    const c = cards[k]
    c.onTime = c.turns ? (c.turns - c.late) / c.turns : null
    c.passAvg = c.scored ? passSum[k] / c.scored : null
    c.guestAvg = c.guestN ? Math.round((guestSum[k] / c.guestN) * 100) / 100 : null
    const wd = Object.keys(workDays[k] || {}).sort()
    c.workDays = wd.length
    if (hb.ok || hb.cards) {
      c.hours = Math.round((hoursBy[k] || 0) * 10) / 10
      const pd = punchDays[k] || {}
      c.daysWorked = Object.keys(pd).length
      // Today's work may not be punched out yet; the check is for days that are over.
      c.noClockDays = wd.filter(d => d < today && !pd[d])
      c.cleansPerDay = c.daysWorked ? Math.round((c.cleans / c.daysWorked) * 10) / 10 : null
    }
    const s = scoreOf(c)
    c.score = s.score; c.parts = s.parts
    return c
  }).sort((a, b) => a.name.localeCompare(b.name))

  const check: MonthCheck = {
    month, from, to: plusDays(to, -1), partial: today < to,
    cleansFound, cleansCredited, cleansNobody: cleansFound - cleansCredited,
    inspectionsFound: insp.length, inspectionsWithClean: withClean, scoredInspections: scoredN,
    reviewsWithCleanliness, reviewsCredited, reviewsExcluded,
    unmatched: Object.keys(unmatched).map(k => unmatched[k]).map(u => ({ ...u, hours: Math.round(u.hours * 10) / 10, ...(isInspector(u.name) ? { lead: true } : {}) }))
      .sort((a, b) => (b.cleans - a.cleans) || (b.hours - a.hours) || (b.tasks - a.tasks)),
    homebase: { ...hb, hours: Math.round(hb.hours * 10) / 10, hoursCredited: Math.round(hb.hoursCredited * 10) / 10 },
    people: out.length,
  }
  return { cards: out, check }
}

/** Compute and store one month (replaces that month's rows). */
export async function saveMonth(month: string): Promise<{ month: string; people: number; check: MonthCheck }> {
  const { cards, check } = await computeMonth(month)
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const { error: e1 } = await db.from('team_scorecards').delete().eq('month', month)
  if (e1) throw new Error(e1.message)
  if (cards.length) {
    const { error } = await db.from('team_scorecards').insert(cards.map(c => ({ month, person_key: c.key, name: c.name, score: c.score, data: c, computed_at: now })))
    if (error) throw new Error(error.message)
  }
  const { error: e2 } = await db.from('team_scorecard_months').upsert({ month, check_data: check, people: cards.length, computed_at: now }, { onConflict: 'month' })
  if (e2) throw new Error(e2.message)
  return { month, people: cards.length, check }
}

export const FIRST_MONTH = '2025-12'
/** Months from FIRST_MONTH through this one, newest first. */
export function allMonths(): string[] {
  const out: string[] = []
  for (let m = monthOf(todayET()); m >= FIRST_MONTH; m = prevMonth(m)) out.push(m)
  return out
}

// ---------------------------------------------------------------- reading it back
export type StoredMonth = { month: string; computedAt: string; check: MonthCheck; cards: MonthCard[] }
export async function readMonth(month: string): Promise<StoredMonth | null> {
  const db = supabaseAdmin()
  const [{ data: m }, { data: rows }] = await Promise.all([
    db.from('team_scorecard_months').select('*').eq('month', month).maybeSingle(),
    db.from('team_scorecards').select('data').eq('month', month),
  ])
  if (!m) return null
  return { month, computedAt: str((m as any).computed_at), check: (m as any).check_data, cards: ((rows || []) as any[]).map(r => r.data as MonthCard) }
}
export async function readHistory(personKey: string): Promise<MonthCard[]> {
  const { data } = await supabaseAdmin().from('team_scorecards').select('data').eq('person_key', personKey).order('month', { ascending: false }).limit(36)
  return ((data || []) as any[]).map(r => r.data as MonthCard)
}
export async function storedMonths(): Promise<{ month: string; computedAt: string; people: number }[]> {
  const { data } = await supabaseAdmin().from('team_scorecard_months').select('month,computed_at,people').order('month', { ascending: false })
  return ((data || []) as any[]).map(r => ({ month: str(r.month), computedAt: str(r.computed_at), people: Number(r.people) || 0 }))
}

// ---------------------------------------------------------------- what needs attention
// Jon: "ensure we are on top of this". Read off the stored month and the one before it; every line says
// what happened and to whom. Order: data first (work credited to nobody), then people.
export type Flag = { tone: 'bad' | 'warn' | 'info'; key: string | null; text: string }
export function attentionFor(cur: StoredMonth, prev: StoredMonth | null): Flag[] {
  const out: Flag[] = []
  const ck = cur.check
  const bz = ck.unmatched.filter(u => u.source === 'breezeway' && u.cleans > 0 && !u.lead)
  if (bz.length) out.push({ tone: 'bad', key: null, text: `${bz.reduce((s, u) => s + u.cleans, 0)} departure clean${bz.reduce((s, u) => s + u.cleans, 0) === 1 ? ' is' : 's are'} under ${bz.length === 1 ? 'a name' : bz.length + ' names'} that match nobody on the team (${bz.slice(0, 3).map(u => u.name).join(', ')}${bz.length > 3 ? '…' : ''}). Link or dismiss them below.` })
  if (ck.cleansNobody) out.push({ tone: 'warn', key: null, text: `${ck.cleansNobody} of ${ck.cleansFound} departure cleans have no team member on them in Breezeway.` })
  const hbx = ck.unmatched.filter(u => u.source === 'homebase' && u.hours > 0 && !u.lead)
  if (hbx.length) out.push({ tone: 'info', key: null, text: `${Math.round(hbx.reduce((s, u) => s + u.hours, 0))} Homebase hours under names not on the team portal (${hbx.slice(0, 3).map(u => u.name).join(', ')}${hbx.length > 3 ? '…' : ''}).` })
  if (!ck.homebase.ok) out.push({ tone: 'warn', key: null, text: 'Hours are incomplete: ' + (ck.homebase.error || 'Homebase did not answer') + '. Recompute the month to retry.' })
  const before: Record<string, MonthCard> = {}
  for (const c of prev?.cards || []) before[c.key] = c
  for (const c of cur.cards) {
    const p = before[c.key]
    // A month still running is not compared with a finished one: eight days in, one late turn moves a score 20 points.
    if (!cur.check.partial && c.score != null && p?.score != null && p.score - c.score >= 10) out.push({ tone: 'bad', key: c.key, text: `${c.name}: score down ${p.score - c.score} points (${p.score} → ${c.score}).` })
    if (c.late >= 3) out.push({ tone: 'warn', key: c.key, text: `${c.name}: ${c.late} of ${c.turns} same-day turns finished after 4 pm.` })
    if (c.guestN >= 5 && c.guestVsUnit != null && c.guestVsUnit <= -0.25) out.push({ tone: 'warn', key: c.key, text: `${c.name}: guests rate her cleans ${Math.abs(c.guestVsUnit).toFixed(2)} below what those units usually get (${c.guestAvg?.toFixed(2)} of 5 over ${c.guestN} stays, ${c.guestLow} at 4 or under).` })
    if (c.scored >= 2 && c.passAvg != null && c.passAvg < 0.85) out.push({ tone: 'warn', key: c.key, text: `${c.name}: supervisor inspections after their cleans pass ${Math.round(c.passAvg * 100)}% of items.` })
    if (c.noClockDays.length >= 2) out.push({ tone: 'warn', key: c.key, text: `${c.name}: finished work on ${c.noClockDays.length} days with no Homebase punch.` })
    if (c.cleans >= 15 && !c.inspected) out.push({ tone: 'info', key: c.key, text: `${c.name}: ${c.cleans} cleans and no supervisor inspection after any of them.` })
    if (!c.cleans && !c.otherTasks && !c.maintenance && !c.inspectionsDone && !(c.hours || 0) && c.track && !cur.check.partial) out.push({ tone: 'info', key: c.key, text: `${c.name}: no work and no hours all month. Still on the team?` })
  }
  return out
}

// ---------------------------------------------------------------- each unit's normal
// The cleanliness a unit usually gets: its Airbnb cleanliness ratings over the 12 months before `to`, shrunk
// toward its building's average (5 ratings' worth) and the building toward the portfolio (10 ratings' worth),
// so a unit with three reviews does not set its own bar. Ratings a reader or a manager ruled "not her clean"
// are left out of the normal too.
async function unitNorms(to: string): Promise<{ portfolio: number; of: (listing: string, building: string) => number }> {
  const db = supabaseAdmin()
  const since = plusDays(to, -365)
  const rows = await page((a, b) => db.from('guesty_reviews').select('id,listing_id,cc:raw->rawReview->>category_ratings_cleanliness,removed_at,excluded_from_score')
    .gte('created_at', since).lt('created_at', to).order('created_at').order('id').range(a, b), 15)
  const ratings = rows.filter(r => !r.removed_at && !r.excluded_from_score && Number(r.cc) > 0).map(r => ({ id: str(r.id), listing: str(r.listing_id), v: Math.min(5, Number(r.cc)) }))
  const off: Record<string, boolean> = {}
  const lowIds = ratings.filter(r => r.v <= 4).map(r => r.id)
  for (let i = 0; i < lowIds.length; i += 300) {
    const { data } = await db.from('review_clean_verdicts').select('review_id,verdict,manager_call').in('review_id', lowIds.slice(i, i + 300))
    for (const v of (data || []) as any[]) if (v.manager_call ? v.manager_call === 'exclude' : v.verdict === 'not_her_clean') off[str(v.review_id)] = true
  }
  const kept = ratings.filter(r => !off[r.id])
  const lids = Array.from(new Set(kept.map(r => r.listing)))
  const bOf: Record<string, string> = {}
  for (let i = 0; i < lids.length; i += 300) {
    const { data } = await db.from('guesty_listings').select('id,building').in('id', lids.slice(i, i + 300))
    for (const l of (data || []) as any[]) bOf[str(l.id)] = str(l.building) || ''
  }
  const tot = kept.reduce((a, r) => a + r.v, 0)
  const portfolio = kept.length ? tot / kept.length : 4.8
  const bS: Record<string, { n: number; s: number }> = {}, uS: Record<string, { n: number; s: number }> = {}
  for (const r of kept) {
    const b = bOf[r.listing] || ''
    const x = (bS[b] = bS[b] || { n: 0, s: 0 }); x.n++; x.s += r.v
    const u = (uS[r.listing] = uS[r.listing] || { n: 0, s: 0 }); u.n++; u.s += r.v
  }
  const bNorm = (b: string) => { const x = bS[b]; return x ? (10 * portfolio + x.s) / (10 + x.n) : portfolio }
  return {
    portfolio: Math.round(portfolio * 100) / 100,
    of: (listing: string, building: string) => { const base = bNorm(bOf[listing] ?? building); const u = uS[listing]; return u ? (5 * base + u.s) / (5 + u.n) : base },
  }
}
