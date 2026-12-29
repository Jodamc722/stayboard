// OPS BOARD v3.3 (Jon 2026-12-19 14:40Z: "put in Lighthouse and push the ops preview dash"). Owner-only preview at /ops.
// Mock: canvas "OPS BOARD v3.1"; build list market-dashboards/v3/build-list-v3.md. Pure rules, no I/O (tests in node).
//
// A unit's day = its departure (planned check-out, or checked out already), its arrival (check-in time), and its tasks.
// The board answers "will today land?": readiness counts, what needs action now, and each unit's status.

export type V3Task = {
  id: string; name: string; kind: string; unit: string; building: string; listingId: string | null
  assignees: string[]; assigneeIds?: number[]; done: boolean; started: boolean; kpiMin?: number | null
  startedAt?: string | null; finishedAt?: string | null
  /** command-center's short name for a "multiple items" guest task (piece 2, Mia); /ops shows it in place of `name`. */
  shortName?: string
}
/** listingId → the unit's day from Guesty: out "11:00" when a stay leaves today (checkedOut when Guesty already says so),
 *  in "16:00" when one arrives today, nextIn = the next arrival date when none today, vacantNights before today. */
export type V3Stay = { out: string | null; checkedOut: boolean; in: string | null; nextIn: string | null; occupied: boolean }
export type UnitState = 'toClean' | 'cleaning' | 'clean' | 'inspected' | 'noWork' | 'atRisk'

export const DAY_START = '09:00'
export const isClean = (k: string) => k === 'departures' || k === 'strips' || k === 'deep'
export const isInspection = (k: string) => k === 'inspections'

export const toMin = (hhmm: string | null | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
/** "3 PM", "12:30 PM". */
export function clock(t: string | number | null | undefined): string {
  const m = typeof t === 'number' ? t : toMin(t as string)
  if (m == null) return ''
  const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1
  return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`
}
/** The line under every clean: "in 3 PM" or "no arrival today". */
export const arrivalWord = (s: V3Stay | undefined) => (s?.in ? `in ${clock(s.in)}` : 'no arrival today')

/** When a cleaner can start: vacant (no departure today) = start of day; checked out already = now (or start of day);
 *  else the planned check-out. Minutes from midnight. */
export function freeAt(s: V3Stay | undefined, nowMin: number): { min: number; waiting: boolean } {
  const start = toMin(DAY_START)!
  if (!s || !s.out) return { min: start, waiting: false }
  if (s.checkedOut) return { min: Math.max(start, Math.min(nowMin, toMin(s.out) ?? nowMin)), waiting: false }
  const out = toMin(s.out) ?? toMin('11:00')!
  return { min: out, waiting: nowMin < out }
}

/** A unit's status tile. Inspected beats clean beats cleaning; a clean not started with an arrival within
 *  LATE_RISK_MIN of its KPI end is at risk; a unit with no clean or inspection has no work. */
export function unitState(tasks: V3Task[], s: V3Stay | undefined, nowMin: number): UnitState {
  const cleans = tasks.filter(t => isClean(t.kind)), insp = tasks.filter(t => isInspection(t.kind))
  if (!cleans.length && !insp.length) return 'noWork'
  if (insp.length && insp.every(t => t.done)) return 'inspected'
  if (cleans.length && cleans.every(t => t.done)) return 'clean'
  if (cleans.some(t => t.started && !t.done)) return 'cleaning'
  if (atRisk(cleans, s, nowMin)) return 'atRisk'
  return 'toClean'
}
export function atRisk(cleans: V3Task[], s: V3Stay | undefined, nowMin: number): boolean {
  const open = cleans.filter(t => !t.done && !t.started)
  if (!open.length || !s?.in) return false
  const arrive = toMin(s.in)!, need = Math.max(...open.map(t => t.kpiMin || 120))
  const start = Math.max(freeAt(s, nowMin).min, nowMin)
  // At risk: nobody holds it, or starting when the unit is free and taking its KPI time ends within 30 min of check-in.
  return !open.some(t => t.assignees.length) || start + need > arrive - 30
}

export type Readiness = { checkIns: number; ready: number; atRisk: number; unassigned: number; kpiBooked: number; capacity: number; byState: Record<UnitState, number> }
/** The strip on top of the Board. Capacity = people on shift × their shift minutes. */
export function readiness(tasks: V3Task[], stays: Record<string, V3Stay>, nowMin: number, shiftMinByPerson: Record<string, number>): Readiness {
  const byUnit = groupUnits(tasks)
  const byState: Record<UnitState, number> = { toClean: 0, cleaning: 0, clean: 0, inspected: 0, noWork: 0, atRisk: 0 }
  let ready = 0, risk = 0
  const arrivals = Object.entries(stays).filter(([, s]) => s.in)
  for (const [lid, ts] of Array.from(byUnit)) { const st = unitState(ts, stays[lid], nowMin); byState[st]++ }
  for (const [lid] of arrivals) {
    const st = unitState(byUnit.get(lid) || [], stays[lid], nowMin)
    if (st === 'clean' || st === 'inspected' || st === 'noWork') ready++
    if (st === 'atRisk') risk++
  }
  const cleans = tasks.filter(t => isClean(t.kind))
  return {
    checkIns: arrivals.length, ready, atRisk: risk, unassigned: cleans.filter(t => !t.assignees.length && !t.done).length,
    kpiBooked: cleans.filter(t => t.assignees.length).reduce((a, t) => a + (t.kpiMin || 0), 0),
    capacity: Object.values(shiftMinByPerson).reduce((a, b) => a + b, 0), byState,
  }
}
export function groupUnits(tasks: V3Task[]): Map<string, V3Task[]> {
  const m = new Map<string, V3Task[]>()
  for (const t of tasks) { if (!t.listingId) continue; const a = m.get(t.listingId) || []; a.push(t); m.set(t.listingId, a) }
  return m
}

export type NeedNow = { key: string; unit: string; line: string; action: 'Assign' | 'Move' | 'Start'; taskId: string; late: boolean }
/** "Needs action now" (max 5): at-risk first by arrival, then unassigned cleans with an arrival, then not started past free time. */
export function needsNow(tasks: V3Task[], stays: Record<string, V3Stay>, nowMin: number, label: (t: V3Task) => string): NeedNow[] {
  const out: (NeedNow & { at: number })[] = []
  for (const t of tasks.filter(x => isClean(x.kind) && !x.done)) {
    const s = t.listingId ? stays[t.listingId] : undefined
    const at = toMin(s?.in) ?? 24 * 60
    const arr = s?.in ? `Guest ${clock(s.in)}` : 'No arrival today'
    if (!t.assignees.length) { if (s?.in) out.push({ key: t.id, unit: label(t), line: `no cleaner · ${arr}`, action: 'Assign', taskId: t.id, late: atRisk([t], s, nowMin), at }); continue }
    if (!t.started && s?.in && atRisk([t], s, nowMin)) out.push({ key: t.id, unit: label(t), line: `not started · ${arr} · ${t.assignees[0].split(/\s+/)[0]}`, action: 'Move', taskId: t.id, late: true, at })
  }
  return out.sort((a, b) => Number(b.late) - Number(a.late) || a.at - b.at).slice(0, 5).map(({ at: _a, ...r }) => r)
}

/** SMART ORDER (build list 4): earliest arrival first, no arrival last; within a person keep one building together. */
export function smartOrder<T extends { listingId: string | null; building: string }>(rows: T[], stays: Record<string, V3Stay>): T[] {
  const arr = (r: T) => toMin(r.listingId ? stays[r.listingId]?.in : null) ?? 24 * 60
  const firstArr = new Map<string, number>()
  for (const r of rows) firstArr.set(r.building, Math.min(firstArr.get(r.building) ?? 99999, arr(r)))
  return [...rows].sort((a, b) => (firstArr.get(a.building)! - firstArr.get(b.building)!) || a.building.localeCompare(b.building) || arr(a) - arr(b))
}

/** Inspections tab (build list 7): the day's inspections in check-in order. Late (guest due in, not done) lead,
 *  then by the unit's arrival time, no arrival last; done ones sink to the bottom. */
export type InspRowState = 'late' | 'started' | 'due' | 'done'
export function inspOrder<T extends V3Task>(tasks: T[], stays: Record<string, V3Stay>, nowMin: number, isToday: boolean): { t: T; state: InspRowState; arrive: number | null }[] {
  const rank: Record<InspRowState, number> = { late: 0, started: 1, due: 2, done: 3 }
  return tasks.filter(t => isInspection(t.kind)).map(t => {
    const arrive = toMin(t.listingId ? stays[t.listingId]?.in : null)
    const state: InspRowState = t.done ? 'done' : isToday && arrive != null && nowMin >= arrive - 30 ? 'late' : t.started ? 'started' : 'due'
    return { t, state, arrive }
  }).sort((a, b) => rank[a.state] - rank[b.state] || (a.arrive ?? 9999) - (b.arrive ?? 9999) || a.t.unit.localeCompare(b.t.unit, undefined, { numeric: true }))
}

/** A cleaner's day laid out: each clean starts at max(previous end, unit free time). */
export type Block = { task: V3Task; start: number; end: number; waitFrom: number | null; late: boolean }
export function layDay(cleans: V3Task[], stays: Record<string, V3Stay>, nowMin: number): Block[] {
  let cur = toMin(DAY_START)!
  const out: Block[] = []
  for (const t of smartOrder(cleans, stays)) {
    const s = t.listingId ? stays[t.listingId] : undefined
    // A clean already started or done had its unit free: it never waits for checkout.
    const f = t.done || t.started ? { min: cur, waiting: false } : freeAt(s, nowMin)
    const start = Math.max(cur, f.min), end = start + (t.kpiMin || 120)
    const arrive = toMin(s?.in)
    out.push({ task: t, start, end, waitFrom: f.min > cur ? cur : null, late: arrive != null && end > arrive && !t.done })
    cur = end
  }
  return out
}

/** SAME-BUILDING FILL (build list 4): a cleaner whose day has a gap (unit freed early, or idle before a late checkout)
 *  gets one suggestion: an unassigned clean in a building they already work in that fits before the next block. */
export type Suggestion = { person: string; taskId: string; unit: string; why: string; start: number }
export function suggestFill(person: string, blocks: Block[], tray: V3Task[], stays: Record<string, V3Stay>, nowMin: number, label: (t: V3Task) => string): Suggestion | null {
  const mine = new Set(blocks.map(b => b.task.building))
  const cands = tray.filter(t => isClean(t.kind) && !t.done && mine.has(t.building))
  if (!cands.length) return null
  let cur = toMin(DAY_START)!
  for (const b of blocks) {
    const gap = b.start - Math.max(cur, nowMin)
    if (gap >= 60) {
      const fit = smartOrder(cands, stays).find(t => (t.kpiMin || 120) <= gap && freeAt(t.listingId ? stays[t.listingId] : undefined, nowMin).min <= Math.max(cur, nowMin))
      if (fit) return { person, taskId: fit.id, unit: label(fit), why: `${clock(Math.max(cur, nowMin))}–${clock(b.start)} is open in ${fit.building}`, start: Math.max(cur, nowMin) }
    }
    cur = b.end
  }
  return null
}

// ---- Dashboard tiles (build list 3). All from Eric's scorecard (DRR) + Homebase + Breezeway inspections. ----
export type V3Tile = { key: string; label: string; value: string; sub: string; goal: string; flag: boolean; ownerOnly?: boolean }
export type V3Person = { name: string; cleans: number; clockedH: number | null; kpiH: number | null; laborPct: number | null; speed: number | null; untimedPct: number | null; noTaskPct: number | null; turns: string; score: number | null; counted: boolean; role: string }
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100))
export function dashTiles(o: {
  people: V3Person[]; minPerCleanBudget: number | null; turnsOnTime: number; turns: number; inspPassed: number; inspTotal: number; reclean: number
  untimedShare: number | null; noTaskShare: number | null; stars: number | null; norm: number | null; reviews: number; score: number | null; owner: boolean
}): V3Tile[] {
  const c = o.people.filter(p => p.counted)
  const clocked = c.reduce((a, p) => a + (p.clockedH || 0), 0), kpi = c.reduce((a, p) => a + (p.kpiH || 0), 0)
  const labor = kpi > 0 && clocked > 0 ? Math.round(100 * clocked / kpi) : null
  const sp = c.filter(p => p.speed != null && p.cleans), speed = sp.length ? Math.round(100 * sp.reduce((a, p) => a + p.speed! * p.cleans, 0) / sp.reduce((a, p) => a + p.cleans, 0)) / 100 : null
  const turnsPct = o.turns ? Math.round(100 * o.turnsOnTime / o.turns) : null
  const insp = o.inspTotal ? Math.round(100 * o.inspPassed / o.inspTotal) : null
  const timer = o.untimedShare == null ? null : 100 - pct(o.untimedShare)!
  const noTask = pct(o.noTaskShare)
  const t: V3Tile[] = [
    { key: 'labor', label: 'Labor vs KPI', value: labor == null ? '—' : labor + '%', sub: labor == null ? 'no clocked hours yet' : `${Math.round(clocked)} of ${Math.round(kpi)} h · ${Math.abs(Math.round(clocked - kpi))} h ${clocked >= kpi ? 'over' : 'under'}`, goal: "goal ≤ 100% · Eric's budget hours", flag: labor != null && labor > 105 },
    { key: 'speed', label: 'Speed index', value: speed == null ? '—' : speed.toFixed(2), sub: 'time ÷ usual · lower is better', goal: 'good ≤ 0.90 · flag ≥ 1.10', flag: speed != null && speed >= 1.1 },
    { key: 'turns', label: 'Turns ready before check-in', value: turnsPct == null ? '—' : turnsPct + '%', sub: `${o.turnsOnTime} of ${o.turns}${o.turns - o.turnsOnTime ? ' · ' + (o.turns - o.turnsOnTime) + ' late' : ''}`, goal: 'goal 100%', flag: turnsPct != null && turnsPct < 100 },
    { key: 'insp', label: 'Inspections passed', value: insp == null ? '—' : insp + '%', sub: `${o.inspPassed} of ${o.inspTotal}${o.reclean ? ' · ' + o.reclean + ' with misses' : ''}`, goal: 'goal ≥ 90% · Breezeway arrival + post-clean', flag: insp != null && insp < 90 },
    { key: 'timer', label: 'Clean timer used', value: timer == null ? '—' : timer + '%', sub: o.untimedShare == null ? '' : `${pct(o.untimedShare)}% untimed`, goal: 'goal ≥ 90%', flag: timer != null && timer < 90 },
    { key: 'notask', label: 'Clocked time with no task', value: noTask == null ? '—' : noTask + '%', sub: '', goal: 'goal ≤ 20%', flag: noTask != null && noTask > 20 },
    { key: 'stars', label: 'Guest cleanliness', value: o.stars == null ? '—' : o.stars.toFixed(1), sub: o.norm == null ? `${o.reviews} reviews` : `vs unit norm ${o.norm.toFixed(1)} · ${o.reviews} reviews`, goal: 'at or above unit norm', flag: o.stars != null && o.norm != null && o.stars < o.norm },
  ]
  if (o.owner) t.push({ key: 'score', label: 'KPI score', value: o.score == null ? '—' : String(o.score), sub: 'team', goal: 'goal 70', flag: o.score != null && o.score < 70, ownerOnly: true })
  return t
}

/** Eric's scorecard housekeepers → Dashboard people + team sums for dashTiles. markets null = all.
 *  KPI hours ≈ cleans × minutes per clean ÷ speed (time ÷ usual) ÷ 60. counts(name, shared) = staffing says KPI applies. */
const num = (v: unknown) => { const n = typeof v === 'number' ? v : Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : n }
const region = (r: unknown) => { const x = String(r ?? '').toUpperCase().replace(/[^A-Z]/g, ''); return x === 'MIAMI' ? 'Miami' : x === 'BROWARD' ? 'Broward' : x === 'PALMBEACH' || x === 'WESTPALM' || x === 'NORTH' ? 'North' : '' }
const short = (n: string) => { const p = n.trim().split(/\s+/); return p.length < 2 ? p[0] || '' : `${p[0]} ${p[p.length - 1].charAt(0).toUpperCase()}.` }
export type V3Team = { turns: number; turnsOnTime: number; untimedShare: number | null; noTaskShare: number | null; stars: number | null; norm: number | null; reviews: number; score: number | null }
export function v3People(housekeepers: unknown, markets: string[] | null, owner: boolean, counts?: (name: string, shared: boolean) => boolean): { people: V3Person[]; team: V3Team } {
  const people: V3Person[] = []
  let turns = 0, onTime = 0, unW = 0, ntW = 0, wN = 0, stW = 0, nmW = 0, rv = 0, scW = 0, scN = 0
  for (const h of (Array.isArray(housekeepers) ? housekeepers : []) as any[]) {
    const name = String(h?.name ?? '').trim(); if (!name) continue
    if (markets && !markets.includes(region(h?.region))) continue
    const shared = h?.shared === true || h?.shared === 'true', ranked = h?.ranked === true || h?.ranked === 'true'
    const cleans = num(h?.cleans) ?? 0, mpc = num(h?.minutesPerClean), vb = num(h?.vsBudget), hc = num(h?.hoursClocked), sc = num(h?.score)
    const kpiH = cleans && mpc && vb ? Math.round(10 * cleans * mpc / vb / 60) / 10 : null
    const clockedH = hc != null && hc > 0 ? Math.round(hc * 10) / 10 : null
    const t = num(h?.turns) ?? 0, ot = num(h?.turnsOnTime) ?? 0, un = num(h?.untimedShare), nt = num(h?.noTaskShare)
    const counted = counts ? counts(name, shared) : !shared
    people.push({
      name: shared ? name : short(name), cleans, clockedH, kpiH, laborPct: kpiH && clockedH ? Math.round(100 * clockedH / kpiH) : null,
      speed: vb != null ? Math.round(vb * 100) / 100 : null, untimedPct: un == null ? null : Math.round(un * 100), noTaskPct: nt == null ? null : Math.round(nt * 100),
      turns: t ? `${ot} of ${t}` : '—', score: owner && ranked && !shared && sc != null ? Math.round(sc) : null, counted, role: shared ? 'agency login' : '',
    })
    if (!counted) continue
    turns += t; onTime += ot
    if (cleans) { if (un != null) unW += un * cleans; if (nt != null) ntW += nt * cleans; wN += cleans }
    const st = num(h?.avgStars), vs = num(h?.reviewsVsUnit), n = num(h?.scoredReviews) ?? 0
    if (st != null && n > 0) { stW += st * n; nmW += (st - (vs ?? 0)) * n; rv += n }
    if (sc != null && ranked && !shared && cleans) { scW += sc * cleans; scN += cleans }
  }
  people.sort((a, b) => Number(b.counted) - Number(a.counted) || b.cleans - a.cleans || a.name.localeCompare(b.name))
  const r1 = (x: number) => Math.round(x * 10) / 10
  return { people, team: { turns, turnsOnTime: onTime, untimedShare: wN ? unW / wN : null, noTaskShare: wN ? ntW / wN : null, stars: rv ? r1(stW / rv) : null, norm: rv ? r1(nmW / rv) : null, reviews: rv, score: owner && scN ? Math.round(scW / scN) : null } }
}

/** NEEDS ACTION, one tap (Mia 12-19): who should take this clean. Same building first (one building per cleaner),
 *  then someone with nothing booked, then the least booked; only people with room for its KPI time in their shift. */
export type Pick = { person: string; why: string }
export function suggestPerson(t: V3Task, people: string[], tasks: V3Task[], shiftMin: number): Pick | null {
  const need = t.kpiMin || 120
  const cands = people.filter(p => !t.assignees.includes(p)).map(p => {
    const mine = tasks.filter(x => isClean(x.kind) && !x.done && x.assignees.includes(p))
    const booked = mine.reduce((a, x) => a + (x.kpiMin || 120), 0)
    return { p, booked, same: mine.some(x => x.building === t.building), free: !mine.length }
  }).filter(c => c.booked + need <= shiftMin)
  if (!cands.length) return null
  cands.sort((a, b) => Number(b.same) - Number(a.same) || Number(b.free) - Number(a.free) || a.booked - b.booked || a.p.localeCompare(b.p))
  const c = cands[0], h = Math.round(c.booked / 6) / 10
  return { person: c.p, why: c.same ? `same building · ${h} h booked` : c.free ? 'free all day' : `${h} h booked` }
}

// ---- Schedule · Day (build list 4) ----
export type TypeKey = 'clean' | 'inspection' | 'maintenance' | 'other'
export const typeOf = (kind: string): TypeKey => (isClean(kind) ? 'clean' : isInspection(kind) ? 'inspection' : kind === 'maintenance' ? 'maintenance' : 'other')
/** Planned minutes: a clean its KPI time (2 h when unknown), an inspection 30, maintenance 60, anything else 45. */
export const durOf = (t: V3Task) => (isClean(t.kind) ? t.kpiMin || 120 : isInspection(t.kind) ? 30 : t.kind === 'maintenance' ? 60 : 45)
/** Paired cleans show once, on the lead (first assignee), with "+ others" (Mia 12-19). */
export const leadOf = (t: V3Task) => t.assignees[0] || ''
/** One person's day, every selected type: cleans in smart order wait for their unit; an inspection waits for that unit's
 *  clean on the same row; the rest follow in order. Same Block shape as layDay. */
export function layLane(tasks: V3Task[], stays: Record<string, V3Stay>, nowMin: number): Block[] {
  const cleans = layDay(tasks.filter(t => isClean(t.kind)), stays, nowMin)
  const doneAt = new Map<string, number>(); for (const b of cleans) if (b.task.listingId) doneAt.set(b.task.listingId, b.end)
  let cur = cleans.length ? cleans[cleans.length - 1].end : toMin(DAY_START)!
  const rest = smartOrder(tasks.filter(t => !isClean(t.kind)), stays).sort((a, b) => Number(isInspection(b.kind)) - Number(isInspection(a.kind)))
  const out = [...cleans]
  for (const t of rest) {
    const after = t.listingId ? doneAt.get(t.listingId) : undefined
    const start = Math.max(cur, after ?? 0), end = start + durOf(t), arrive = toMin(t.listingId ? stays[t.listingId]?.in : null)
    out.push({ task: t, start, end, waitFrom: null, late: isInspection(t.kind) && arrive != null && end > arrive && !t.done })
    cur = end
  }
  return out
}

// ---- Board · Departures to schedule (Jon 2026-12-19 23:22 ET: "make it very clear and easy for the team to schedule the
// departures, which is the most important part of the schedule because it's the one thing that you can influence") ----
/** A departure clean is the turnover itself: departures and strips. Deep cleans and the rest are planned work, not turns. */
export const isDeparture = (k: string) => k === 'departures' || k === 'strips'
export type DepStatus = 'toAssign' | 'assigned' | 'cleaning' | 'done'
export type DepRow<T extends V3Task = V3Task> = { t: T; turn: boolean; status: DepStatus; arrive: number | null; out: number | null; late: boolean }
export type DepSummary = { total: number; turns: number; toAssign: number; turnsToAssign: number; done: number; atRisk: number }
/** The day's departure cleans in the order to schedule them: same-day turns (a guest arrives) first by check-in time, then
 *  the rest by check-out time; within a time, the ones nobody holds first. Done ones go last. */
export function departureQueue<T extends V3Task>(tasks: T[], stays: Record<string, V3Stay>, nowMin: number): { rows: DepRow<T>[]; sum: DepSummary } {
  const rows: DepRow<T>[] = tasks.filter(t => isDeparture(t.kind)).map(t => {
    const s = t.listingId ? stays[t.listingId] : undefined
    const status: DepStatus = t.done ? 'done' : t.started ? 'cleaning' : t.assignees.length ? 'assigned' : 'toAssign'
    return { t, turn: !!s?.in, status, arrive: toMin(s?.in), out: toMin(s?.out), late: !t.done && atRisk([t], s, nowMin) }
  })
  const rank = (r: DepRow<T>) => (r.status === 'done' ? 2 : r.turn ? 0 : 1)
  const at = (r: DepRow<T>) => (r.turn ? r.arrive : r.out) ?? 24 * 60
  rows.sort((a, b) => rank(a) - rank(b) || at(a) - at(b) || Number(b.status === 'toAssign') - Number(a.status === 'toAssign') || a.t.unit.localeCompare(b.t.unit, undefined, { numeric: true }))
  const open = rows.filter(r => r.status !== 'done')
  return { rows, sum: { total: rows.length, turns: rows.filter(r => r.turn).length, toAssign: open.filter(r => r.status === 'toAssign').length,
    turnsToAssign: open.filter(r => r.turn && r.status === 'toAssign').length, done: rows.length - open.length, atRisk: open.filter(r => r.late).length } }
}
/** "12 departures · 8 same-day turns · 3 to assign" (the line over the list). */
export function depLine(s: DepSummary): string {
  if (!s.total) return 'No departures on this day'
  const parts = [`${s.total} departure${s.total === 1 ? '' : 's'}`, `${s.turns} same-day turn${s.turns === 1 ? '' : 's'}`]
  parts.push(s.toAssign ? `${s.toAssign} to assign` : s.done === s.total ? 'all done' : 'all assigned')
  return parts.join(' · ')
}

// ---- Board · Maintenance and supervisors (Jon 2026-12-19: "be able to assign our maintenance team supervisors tasks") ----
export type CrewPerson = { name: string; dept: 'maintenance' | 'supervision' }
/** The day's work for the maintenance crew and supervisors: anything that is not a clean or an inspection. Nobody holding
 *  it first, then not started, then by unit; done last. `load` = open tasks each crew member holds that day. */
export function crewQueue<T extends V3Task>(tasks: T[], crew: CrewPerson[]): { rows: T[]; load: Record<string, number> } {
  const rows = tasks.filter(t => !isClean(t.kind) && !isInspection(t.kind))
  const rank = (t: T) => (t.done ? 3 : !t.assignees.length ? 0 : t.started ? 2 : 1)
  rows.sort((a, b) => rank(a) - rank(b) || a.unit.localeCompare(b.unit, undefined, { numeric: true }))
  const load: Record<string, number> = {}
  for (const p of crew) load[p.name] = tasks.filter(t => !t.done && t.assignees.includes(p.name)).length
  return { rows, load }
}
