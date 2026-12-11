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
//   Target        PROVISIONAL, moves with the mix: (30 × (departures + dirty) + 15 × stayovers) ÷ rooms serviced.
//   Guardrail     hotel-level numbers only on the tile and trend. The by-attendant table is a manager view:
//                 first names, no red/green, no over/under marks (Jon's KPI rule, Hazel 12-11).
//   Sides         Homebase hours are not split between Garden and Botanica, so a side shows its rooms only;
//                 MPOR is a whole-property figure.

export type RoleClass = 'attendant' | 'support' | 'other'
export type Side = 'garden' | 'botanica'
export type Scope = 'all' | Side
export type Punch = { date: string; name: string | null; staffName?: string | null; role: string | null; hours: number | null; open: boolean }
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
  mpor: number | null; allMpor: number | null; target: number | null
}
const r1 = (n: number) => Math.round(n * 10) / 10
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export function datesBetween(from: string, to: string): string[] { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out }

/** One room counted once a day, by its heaviest kind of clean; arrival only when it had nothing else. */
function roomsOfDay(cleans: Clean[]) {
  const by: Record<string, { kind: RoomKind; named: boolean }> = {}
  for (const c of cleans) {
    const k = kindOf(c.kind), cur = by[c.room]
    if (!cur) by[c.room] = { kind: k, named: !!(c.housekeeper && c.housekeeper.trim()) }
    else { if (RANK[k] > RANK[cur.kind]) cur.kind = k; if (c.housekeeper && c.housekeeper.trim()) cur.named = true }
  }
  return Object.values(by)
}

export function mporDays(punches: Punch[], cleans: Clean[], from: string, to: string, scope: Scope = 'all'): MporDay[] {
  const P: Record<string, Punch[]> = {}, C: Record<string, Clean[]> = {}
  for (const p of punches) (P[p.date] = P[p.date] || []).push(p)
  for (const c of cleans) if (scope === 'all' || c.side === scope) (C[c.date] = C[c.date] || []).push(c)
  return datesBetween(from, to).map(date => {
    let attMin = 0, supportMin = 0, partial = false
    for (const p of P[date] || []) {
      const cls = roleClass(p.role); if (cls === 'other') continue
      if (p.open) { partial = true; continue }
      const m = Math.max(0, Number(p.hours) || 0) * 60
      if (cls === 'attendant') attMin += m; else supportMin += m
    }
    const rooms = roomsOfDay(C[date] || [])
    const served = rooms.filter(r => r.kind !== 'arrival')
    const departures = served.filter(r => r.kind === 'departure').length, stayovers = served.filter(r => r.kind === 'stayover').length, other = served.filter(r => r.kind === 'other').length
    const serviced = served.length
    const whole = scope === 'all'
    return {
      date, attMin: Math.round(attMin), supportMin: Math.round(supportMin), partial,
      serviced, departures, stayovers, other, arrivals: rooms.length - serviced, noName: served.filter(r => !r.named).length,
      mpor: whole && serviced && attMin ? r1(attMin / serviced) : null,
      allMpor: whole && serviced && attMin + supportMin ? r1((attMin + supportMin) / serviced) : null,
      target: serviced ? r1((TARGET_DEPARTURE * (departures + other) + TARGET_STAYOVER * stayovers) / serviced) : null,
    }
  })
}

/** Minutes-weighted over a window (Σ minutes ÷ Σ rooms), counting only days that have both hours and rooms, and no open punch. */
export function windowMpor(days: MporDay[]) {
  const ok = days.filter(d => d.mpor != null && !d.partial)
  const rooms = ok.reduce((a, d) => a + d.serviced, 0)
  const att = ok.reduce((a, d) => a + d.attMin, 0), sup = ok.reduce((a, d) => a + d.supportMin, 0)
  const tgt = ok.reduce((a, d) => a + (d.target || 0) * d.serviced, 0)
  return { days: ok.length, rooms, mpor: rooms ? r1(att / rooms) : null, allMpor: rooms ? r1((att + sup) / rooms) : null, target: rooms ? r1(tgt / rooms) : null }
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
  type Row = { key: string; first: string; minutes: number; rooms: number; departures: number; stayovers: number; other: number; days: Set<string> }
  const rows: Record<string, Row> = {}, alias: Record<string, string> = {}
  const row = (key: string, display: string) => rows[key] = rows[key] || { key, first: firstName(display), minutes: 0, rooms: 0, departures: 0, stayovers: 0, other: 0, days: new Set() }
  for (const p of punches) {
    if (p.date < from || p.date > to || roleClass(p.role) !== 'attendant' || p.open) continue
    const names = [normName(p.staffName), normName(p.name)].filter(Boolean)
    if (!names.length) continue
    const key = names[0]
    for (const n of names) { alias[n] = alias[n] || key; alias[firstLast(n)] = alias[firstLast(n)] || key }
    const r = row(key, p.staffName || p.name || ''); r.minutes += Math.max(0, Number(p.hours) || 0) * 60; r.days.add(p.date)
  }
  // A clean that names only a first name ("Belkys") goes to the one attendant with that first name, if only one punched.
  const firsts: Record<string, string[]> = {}
  for (const k of Object.keys(rows)) (firsts[k.split(' ')[0]] = firsts[k.split(' ')[0]] || []).push(k)
  for (const [f, ks] of Object.entries(firsts)) if (ks.length === 1 && !alias[f]) alias[f] = ks[0]
  // Spelling drift between Homebase and the desk ("Imoslene Etienne" / "Imoselene Ettiene"): first and last
  // names each within 2 edits of exactly one attendant who punched.
  const punchKeys = Object.keys(rows)
  const near = (n: string): string | null => {
    const t = n.split(' '); if (t.length < 2) return null
    const hits = punchKeys.filter(k => { const u = k.split(' '); return u.length > 1 && edits(t[0], u[0]) <= 2 && edits(t[t.length - 1], u[u.length - 1]) <= 2 })
    if (hits.length === 1) { alias[n] = hits[0]; return hits[0] }
    return null
  }
  const seen = new Set<string>()
  for (const c of cleans) {
    if (c.date < from || c.date > to || (scope !== 'all' && c.side !== scope)) continue
    const k = kindOf(c.kind); if (k === 'arrival') continue
    const n = normName(c.housekeeper); if (!n) continue
    const once = c.date + '|' + c.room + '|' + n; if (seen.has(once)) continue; seen.add(once)
    const key = alias[n] || alias[firstLast(n)] || near(n) || n
    const r = row(key, c.housekeeper || '')
    r.rooms++; if (k === 'departure') r.departures++; else if (k === 'stayover') r.stayovers++; else r.other++
  }
  // Two people with one first name: add the last initial so the table never merges them by eye.
  const list = Object.values(rows)
  const dup = new Set(list.map(r => r.first).filter((f, i, a) => a.indexOf(f) !== i))
  return list.map(r => ({
    name: dup.has(r.first) ? `${r.first} ${(r.key.split(' ').slice(-1)[0] || '').slice(0, 1).toUpperCase()}.` : r.first,
    hours: r1(r.minutes / 60), days: r.days.size, rooms: r.rooms, departures: r.departures, stayovers: r.stayovers, other: r.other,
    mpor: scope === 'all' && r.rooms && r.minutes ? r1(r.minutes / r.rooms) : null,
    hoursMatched: r.minutes > 0, roomsMatched: r.rooms > 0,
  })).sort((a, b) => a.name.localeCompare(b.name))
}
