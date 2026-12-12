// GARDEN HOTEL: MINUTES PER OCCUPIED ROOM (MPOR). Jon, 2026-12-11: "An important KPI is minutes per room…
// start tracking that and build a way to view that in the lighthouse garden page".
// Spec: /mnt/project-files/cloudbeds/garden-mpor-spec.md (Adam defines it, Hazel reviewed it; her rules win).
//
// Pure: no database. lib/garden/mpor-data.ts loads the rows, /api/garden/mpor serves them, GardenMpor shows them.
//   Paid minutes  garden_timecards (Homebase) hours × 60, by role class:
//                   attendant   Housekeeper / Room Attendant                 → the HEADLINE MPOR
//                   support     Houseperson / Laundry / Public Area          → added for "All HK labor per room"
//                   other       everything else (supervisors, inspectors, front desk, kitchen…) → never counted
//                 A punch still open counts nothing yet; the day shows "partial".
//   Rooms         distinct rooms with a garden_hk_log `cleaned` event that day: departures (checkout, turn),
//                 stayovers, dirty/other. Arrival touch-ups are counted beside the headline, never in it.
//   Contract      a named cleaner with no attendant punch in the window (Homebase "contract", likely paid per
//                 room): headline MPOR = attendant minutes ÷ rooms named to attendants who punched that day;
//                 contract rooms are counted beside it with their share. All HK labor ÷ rooms not by contract staff.
//   Target        PROVISIONAL, moves with the mix: (30 × (departures + dirty) + 15 × stayovers) ÷ rooms serviced.
//   Guardrail     hotel-level numbers only on the tile and trend. The by-attendant table is a manager view:
//                 first names, no red/green, no over/under marks (Jon's KPI rule, Hazel 12-11).
//   Sides         Homebase hours are not split between Garden and Botanica, so a side shows its rooms only;
//                 MPOR is a whole-property figure.

export type RoleClass = 'attendant' | 'support' | 'other'
export type Side = 'garden' | 'botanica'
export type Scope = 'all' | Side
/** aliases: the Cloudbeds spellings of this person, from garden_name_aliases (keyed on their Homebase id). */
export type Punch = { date: string; name: string | null; staffName?: string | null; role: string | null; hours: number | null; open: boolean; aliases?: string[]
  /** $ per hour from Homebase (the punch's own wage rate, else the person's default rate); null = Homebase has none. Never guessed. */
  rate?: number | null }
/** A day's stayover due list (garden_hk_daily: in house, not skipped, DND or refused). */
export type Due = Record<string, number>
/** Punches under 15 minutes are clock mistakes, not work (Hazel 12-11): left out of the minutes, listed in Data checks. */
export const MIN_PUNCH_HOURS = 0.25
export const isShort = (p: Punch) => !p.open && p.hours != null && Number(p.hours) < MIN_PUNCH_HOURS
/** The stayover estimate stops once logged stayovers reach 90% of the due list over the 7 days to that day. */
export const LOGGED_ENOUGH = 0.9
export type Clean = { date: string; room: string; kind: string; housekeeper: string | null; side: Side }

const EXCLUDE = /supervisor|inspector|inspectress|manager|director|lead\b/i
const ATTENDANT = /house ?keeper|room attendant/i
const SUPPORT = /house ?person|laundry|public area/i
export function roleClass(role: string | null | undefined): RoleClass {
  const r = String(role || '')
  if (!r || EXCLUDE.test(r)) return 'other'
  if (ATTENDANT.test(r)) return 'attendant'
  if (SUPPORT.test(r)) return 'support'
  return 'other'
}

export const TARGET_DEPARTURE = 30, TARGET_STAYOVER = 15
const DEPART = new Set(['checkout', 'turn'])
type RoomKind = 'departure' | 'stayover' | 'other' | 'arrival'
const kindOf = (k: string): RoomKind => DEPART.has(k) ? 'departure' : k === 'stayover' ? 'stayover' : k === 'arrival' ? 'arrival' : 'other'
const RANK: Record<RoomKind, number> = { departure: 3, other: 2, stayover: 1, arrival: 0 }

export type MporDay = {
  date: string
  attMin: number; supportMin: number; partial: boolean
  serviced: number; departures: number; stayovers: number; other: number; arrivals: number; noName: number
  punchedRooms: number; contractRooms: number
  /** Stayovers due but not logged as cleaned ("estimated"); whole property only. Never in the headline. */
  estStayovers: number
  mpor: number | null; allMpor: number | null; target: number | null
  /** The same minutes counting estimated stayovers as rooms: a separate line, null when none were estimated. */
  mporEst: number | null; allMporEst: number | null
}
const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100
/** Labor $ shows only when Homebase has a wage rate for at least 90% of the hours behind it (no guessed rates). */
export const RATED_ENOUGH = 0.9
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export function datesBetween(from: string, to: string): string[] { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out }

/** One room counted once a day, by its heaviest kind of clean; arrival only when it had nothing else. */
function roomsOfDay(cleans: Clean[]) {
  const by: Record<string, { kind: RoomKind; named: boolean; who: string | null }> = {}
  for (const c of cleans) {
    const k = kindOf(c.kind), cur = by[c.room], nm = c.housekeeper && c.housekeeper.trim() ? c.housekeeper.trim() : null
    if (!cur) by[c.room] = { kind: k, named: !!nm, who: nm }
    else { if (RANK[k] > RANK[cur.kind]) cur.kind = k; if (nm) { cur.named = true; cur.who = cur.who || nm } }
  }
  return Object.values(by)
}

/**
 * Who punches. Resolves a desk name to the attendant who punched: exact name, first + last, a manual alias
 * (garden_name_aliases, Hazel 12-11: one row per Cloudbeds spelling, keyed on the Homebase id), or a bare first name
 * ("Bravo") that only one puncher has. No spelling guesses: a name with none of these is listed in Data checks.
 * A named cleaner who never punched as an attendant in the window is CONTRACT staff (Hazel 12-11: Homebase
 * "contract", zero punches, likely paid per room): their rooms stay out of the headline.
 */
export function nameIndex(punches: Punch[]) {
  const alias: Record<string, string> = {}, days: Record<string, Set<string>> = {}, display: Record<string, string> = {}
  for (const p of punches) {
    if (roleClass(p.role) !== 'attendant') continue
    const names = [normName(p.staffName), normName(p.name)].filter(Boolean)
    if (!names.length) continue
    const key = alias[names[0]] || names[0]
    for (const n of [...names, ...(p.aliases || []).map(normName).filter(Boolean)]) { alias[n] = alias[n] || key; alias[firstLast(n)] = alias[firstLast(n)] || key }
    display[key] = display[key] || p.staffName || p.name || ''
    if (!p.open) (days[key] = days[key] || new Set()).add(p.date)
  }
  const keys = Object.keys(display)
  const firsts: Record<string, string[]> = {}
  for (const k of keys) (firsts[k.split(' ')[0]] = firsts[k.split(' ')[0]] || []).push(k)
  const firstOnly: Record<string, string> = {}
  for (const [f, ks] of Object.entries(firsts)) if (ks.length === 1) firstOnly[f] = ks[0]
  const resolve = (raw: string | null | undefined): string | null => {
    const n = normName(raw); if (!n) return null
    return alias[n] || alias[firstLast(n)] || (n.includes(' ') ? null : firstOnly[n] || null)
  }
  return { resolve, days, display, keys }
}

export function mporDays(punches: Punch[], cleans: Clean[], from: string, to: string, scope: Scope = 'all', due: Due = {}): MporDay[] {
  const P: Record<string, Punch[]> = {}, C: Record<string, Clean[]> = {}
  for (const p of punches) (P[p.date] = P[p.date] || []).push(p)
  for (const c of cleans) if (scope === 'all' || c.side === scope) (C[c.date] = C[c.date] || []).push(c)
  const idx = nameIndex(punches)
  const whole = scope === 'all'
  // Logged stayovers per day (whole property), for the 90% rule.
  const loggedStay: Record<string, number> = {}
  for (const c of cleans) if (kindOf(c.kind) === 'stayover') loggedStay[c.date] = (loggedStay[c.date] || 0) + 1
  const estimating = (date: string) => {
    let d = 0, l = 0
    for (let i = 0; i < 7; i++) { const x = addDays(date, -i); if (due[x] != null) { d += due[x]; l += Math.min(loggedStay[x] || 0, due[x]) } }
    return d > 0 && l / d < LOGGED_ENOUGH
  }
  return datesBetween(from, to).map(date => {
    let attMin = 0, supportMin = 0, partial = false
    for (const p of P[date] || []) {
      const cls = roleClass(p.role); if (cls === 'other') continue
      if (p.open) { partial = true; continue }
      if (isShort(p)) continue
      const m = Math.max(0, Number(p.hours) || 0) * 60
      if (cls === 'attendant') attMin += m; else supportMin += m
    }
    const rooms = roomsOfDay(C[date] || [])
    const served = rooms.filter(r => r.kind !== 'arrival')
    const departures = served.filter(r => r.kind === 'departure').length, stayovers = served.filter(r => r.kind === 'stayover').length, other = served.filter(r => r.kind === 'other').length
    const serviced = served.length
    // Rooms named to an attendant who punched (that day), and rooms named to someone who never punched (contract).
    let punchedRooms = 0, contractRooms = 0
    for (const r of served) {
      if (!r.who) continue
      const k = idx.resolve(r.who)
      if (k && idx.days[k]?.has(date)) punchedRooms++
      else if (!k) contractRooms++
    }
    const estStayovers = whole && due[date] != null && estimating(date) ? Math.max(0, due[date] - stayovers) : 0
    // The estimate never feeds the headline (Hazel/Adam 12-11, until Jon confirms the stayover policy): it has its own line.
    const clocked = serviced - contractRooms
    const roomsE = punchedRooms + estStayovers, clockedE = clocked + estStayovers
    return {
      date, attMin: Math.round(attMin), supportMin: Math.round(supportMin), partial,
      serviced, departures, stayovers, other, arrivals: rooms.length - serviced, noName: served.filter(r => !r.named).length,
      punchedRooms, contractRooms, estStayovers,
      mpor: whole && punchedRooms && attMin ? r1(attMin / punchedRooms) : null,
      allMpor: whole && clocked > 0 && attMin + supportMin ? r1((attMin + supportMin) / clocked) : null,
      target: serviced ? r1((TARGET_DEPARTURE * (departures + other) + TARGET_STAYOVER * stayovers) / serviced) : null,
      mporEst: whole && estStayovers && roomsE && attMin ? r1(attMin / roomsE) : null,
      allMporEst: whole && estStayovers && clockedE > 0 && attMin + supportMin ? r1((attMin + supportMin) / clockedE) : null,
    }
  })
}

/** Minutes-weighted over a window (Σ attendant minutes ÷ Σ rooms by attendants who punched), days with hours and no open punch only. */
export function windowMpor(days: MporDay[]) {
  const ok = days.filter(d => d.mpor != null && !d.partial)
  const rooms = ok.reduce((a, d) => a + d.punchedRooms, 0), clocked = ok.reduce((a, d) => a + d.serviced - d.contractRooms, 0)
  const att = ok.reduce((a, d) => a + d.attMin, 0), sup = ok.reduce((a, d) => a + d.supportMin, 0)
  const tgt = ok.reduce((a, d) => a + (d.target || 0) * d.serviced, 0), all = ok.reduce((a, d) => a + d.serviced, 0)
  const estimated = ok.reduce((a, d) => a + (d.estStayovers || 0), 0)
  return {
    days: ok.length, rooms, estimated, mpor: rooms ? r1(att / rooms) : null, allMpor: clocked ? r1((att + sup) / clocked) : null, target: all ? r1(tgt / all) : null,
    // Separate line: the same minutes over rooms plus estimated stayovers. Null when nothing was estimated.
    mporEst: estimated && rooms + estimated ? r1(att / (rooms + estimated)) : null,
  }
}

/** Days with rooms cleaned but no attendant hours, and the roles that did punch that day (Adam: are day attendants under another role?). */
export function hourGaps(days: MporDay[], punches: Punch[]) {
  return days.filter(d => d.serviced > 0 && d.attMin === 0 && !d.partial).map(d => ({
    date: d.date, rooms: d.serviced,
    roles: Array.from(new Set(punches.filter(p => p.date === d.date && p.role).map(p => String(p.role)))).sort(),
  }))
}

/** Every Homebase role seen, with how it is counted, so Hazel can map new ones. */
export function roleMap(punches: Punch[]) {
  const by: Record<string, { role: string; cls: RoleClass; punches: number; hours: number }> = {}
  for (const p of punches) { const k = String(p.role || '(no role)'); const x = by[k] = by[k] || { role: k, cls: roleClass(p.role), punches: 0, hours: 0 }; x.punches++; x.hours += Number(p.hours) || 0 }
  return Object.values(by).map(x => ({ ...x, hours: r1(x.hours) })).sort((a, b) => b.hours - a.hours)
}

export const normName = (s: string | null | undefined) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
export const firstName = (s: string | null | undefined) => { const n = String(s || '').trim().split(/\s+/)[0] || ''; return n ? n[0].toUpperCase() + n.slice(1).toLowerCase() : '' }
/** Levenshtein distance, capped work for short names. */
export function edits(a: string, b: string): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 3) return 9
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur }
  return prev[b.length]
}
const firstLast = (n: string) => { const t = n.split(' '); return t.length > 1 ? t[0] + ' ' + t[t.length - 1] : n }

/**
 * The manager view: per attendant over a range, paid hours, rooms whose clean names them, MPOR. First names
 * only, sorted by name (never ranked). Rooms with no name are counted in the hotel total, never against anyone.
 */
export function byAttendant(punches: Punch[], cleans: Clean[], from: string, to: string, scope: Scope = 'all') {
  type Row = { key: string; first: string; minutes: number; rooms: number; departures: number; stayovers: number; other: number; days: Set<string>; contract: boolean; cost: number; ratedMin: number }
  const idx = nameIndex(punches)
  const rows: Record<string, Row> = {}
  const row = (key: string, display: string, contract: boolean) => rows[key] = rows[key] || { key, first: firstName(display), minutes: 0, rooms: 0, departures: 0, stayovers: 0, other: 0, days: new Set(), contract, cost: 0, ratedMin: 0 }
  for (const p of punches) {
    if (p.date < from || p.date > to || roleClass(p.role) !== 'attendant' || p.open || isShort(p)) continue
    const key = idx.resolve(p.staffName) || idx.resolve(p.name); if (!key) continue
    const r = row(key, idx.display[key] || p.name || '', false); const mins = Math.max(0, Number(p.hours) || 0) * 60
    r.minutes += mins; r.days.add(p.date)
    if (p.rate != null && p.rate > 0) { r.ratedMin += mins; r.cost += (mins / 60) * p.rate }
  }
  const seen = new Set<string>()
  for (const c of cleans) {
    if (c.date < from || c.date > to || (scope !== 'all' && c.side !== scope)) continue
    const k = kindOf(c.kind); if (k === 'arrival') continue
    const n = normName(c.housekeeper); if (!n) continue
    const key = idx.resolve(c.housekeeper) || n
    const once = c.date + '|' + c.room + '|' + key; if (seen.has(once)) continue; seen.add(once)
    const r = row(key, idx.display[key] || c.housekeeper || '', !idx.display[key])
    r.rooms++; if (k === 'departure') r.departures++; else if (k === 'stayover') r.stayovers++; else r.other++
  }
  // Two people with one first name: add the last initial so the table never merges them by eye.
  const list = Object.values(rows)
  const dup = new Set(list.map(r => r.first).filter((f, i, a) => a.indexOf(f) !== i))
  return list.map(r => ({
    name: dup.has(r.first) ? `${r.first} ${(r.key.split(' ').slice(-1)[0] || '').slice(0, 1).toUpperCase()}.` : r.first,
    hours: r1(r.minutes / 60), days: r.days.size, rooms: r.rooms, departures: r.departures, stayovers: r.stayovers, other: r.other,
    mpor: scope === 'all' && r.rooms && r.minutes ? r1(r.minutes / r.rooms) : null,
    contract: r.contract,
    /** Labor $ per room: only when Homebase has a wage rate for (nearly) all of this person's hours. */
    costPerRoom: scope === 'all' && r.rooms && r.minutes && r.ratedMin >= RATED_ENOUGH * r.minutes ? r2(r.cost / r.rooms) : null,
    rateKnown: r.minutes > 0 && r.ratedMin >= RATED_ENOUGH * r.minutes,
    _cost: r.cost, _ratedMin: r.ratedMin, _minutes: r.minutes,
  })).sort((a, b) => a.name.localeCompare(b.name))
}

/** Desk names on cleans that match no one who punched (Data checks: "names with no match"), with their rooms. */
export function unmatchedNames(punches: Punch[], cleans: Clean[], from: string, to: string) {
  const idx = nameIndex(punches), by: Record<string, number> = {}
  for (const c of cleans) {
    if (c.date < from || c.date > to || kindOf(c.kind) === 'arrival') continue
    const who = c.housekeeper && c.housekeeper.trim()
    if (who && !idx.resolve(who)) by[who] = (by[who] || 0) + 1
  }
  return Object.entries(by).map(([name, rooms]) => ({ name, rooms })).sort((a, b) => b.rooms - a.rooms)
}

/** Punches under 15 minutes, left out of the minutes (Data checks). First names only. */
export function shortPunches(punches: Punch[], from: string, to: string) {
  return punches.filter(p => isShort(p) && p.date >= from && p.date <= to)
    .map(p => ({ date: p.date, first: firstName(p.staffName || p.name), role: p.role || '', minutes: Math.round(Number(p.hours) * 60) }))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
}

/**
 * LABOR $ PER ROOM (Jon 12-12 via Adam: "labor for clean and minutes per clean"). Money: the API sends this only to
 * logins that may see money (lib/access canSeeMoney). Same rooms and guardrails as MPOR: attendants who clock in,
 * contract rooms apart, no per-person marks. Costs = hours × Homebase wage rate; a punch with no rate is never priced.
 *   costPerRoom     attendant $ ÷ rooms by attendants who clocked in; null unless rates cover 90% of attendant hours
 *   allCostPerRoom  attendant + support $ ÷ rooms not by contract staff; null unless both are 90% covered
 *   sample          while coverage is short: $ ÷ rooms for the attendants whose hours all have a rate, labelled as a sample
 */
export function laborPerRoom(people: ReturnType<typeof byAttendant>, punches: Punch[], from: string, to: string, clockedRooms: number) {
  const att = people.filter(p => !p.contract)
  const minutes = att.reduce((a, p) => a + p._minutes, 0), rated = att.reduce((a, p) => a + p._ratedMin, 0), cost = att.reduce((a, p) => a + p._cost, 0)
  const rooms = att.reduce((a, p) => a + p.rooms, 0)
  let supMin = 0, supRated = 0, supCost = 0
  for (const p of punches) {
    if (p.date < from || p.date > to || roleClass(p.role) !== 'support' || p.open || isShort(p)) continue
    const m = Math.max(0, Number(p.hours) || 0) * 60; supMin += m
    if (p.rate != null && p.rate > 0) { supRated += m; supCost += (m / 60) * p.rate }
  }
  const coverage = minutes ? rated / minutes : 0, supCoverage = supMin ? supRated / supMin : 1
  const full = att.filter(p => p.rateKnown && p.rooms > 0)
  const fRooms = full.reduce((a, p) => a + p.rooms, 0), fCost = full.reduce((a, p) => a + p._cost, 0)
  const unrated = att.filter(p => p._minutes > 0 && !p.rateKnown).length
  return {
    coverage: r2(coverage), supportCoverage: r2(supCoverage), unratedAttendants: unrated, attendants: att.filter(p => p._minutes > 0).length,
    costPerRoom: coverage >= RATED_ENOUGH && rooms ? r2(cost / rooms) : null,
    allCostPerRoom: coverage >= RATED_ENOUGH && supCoverage >= RATED_ENOUGH && clockedRooms > 0 ? r2((cost + supCost) / clockedRooms) : null,
    sample: coverage < RATED_ENOUGH && full.length && fRooms ? { costPerRoom: r2(fCost / fRooms), attendants: full.length, rooms: fRooms } : null,
  }
}
