// THE SCHEDULE STUDY — the rules (pure: no database, no clock, no imports).
//
// Jon, 2026-11-30: "do a deep study of the schedule, from the days each team member is working, what
// they do, what properties they work, when they complete them, in what order — and start to
// understand so Eve can draft the weekly schedule and the daily schedule when asked."
//
// What lib/eve/schedule-knowledge already held was the departure clean: who cleans which building and
// how long a unit takes. What it did not hold is the SHAPE OF THE WORK: which weekdays a person
// actually works, what else they do in a day (unit checks, exterior cleans, arrival inspections,
// maintenance), when their day starts and ends, and the order a day runs in. Those are in the same
// finished tasks, read by who FINISHED each one (the assignee list on a task is often the whole crew).
//
// Three things come out of it:
//   studySchedule()   the picture: every person's week and day, and the practice the team follows
//   orderCleans() / dayTimeline()   a day drafted the way the team actually runs one
//   draftWeek()       a week's roster drafted from who usually works each weekday, against the need
//
// Everything here is a draft for a person to read. Nothing is written anywhere.

export type TaskKind = 'clean' | 'inspection' | 'maintenance' | 'other'
export type StudyTask = {
  who: string
  /** The ET day the work was finished, YYYY-MM-DD. */
  date: string
  kind: TaskKind
  name: string
  /** ET minutes past midnight; null when the task was closed without a start. */
  startMin: number | null
  endMin: number | null
  building: string
  market: string
  unit: string
  bedrooms: number | null
  /** A departure clean with a guest arriving in the same unit the same day. */
  turn: boolean
  /** The vendor that cleans this building, when one does. */
  vendor?: string | null
}

export type Role = 'cleaner' | 'supervisor' | 'maintenance' | 'vendor'
export type PersonShape = {
  name: string
  role: Role
  market: string | null
  days: number
  lastDay: string
  /** Worked in the last three weeks of the window. */
  active: boolean
  /** Share of the window's weeks they worked each weekday (0..1), index 0 = Sunday. */
  weekdays: number[]
  usualDays: string[]
  usualOff: string[]
  daysPerWeek: number
  cleansPerDay: number | null
  maxCleans: number
  tasksPerDay: number
  mix: Record<TaskKind, number>
  buildings: { name: string; share: number }[]
  /** Median first start and last finish of their day, ET minutes past midnight. */
  startsAt: number | null
  endsAt: number | null
  /** What they do besides departure cleans, most often first. */
  otherWork: string[]
}
export type Practice = {
  /** Of the pairs (a same-day turn, another clean) on one person's day: how often the turn went first. */
  turnFirstPct: number | null
  /** Of the days a person cleaned in two or more buildings: how often each building was finished before the next. */
  blockPct: number | null
  /** Median minutes between one clean ending and the next starting. */
  gapSameMin: number | null
  gapMoveMin: number | null
  minutesByBeds: Record<string, Record<string, { med: number; p75: number; n: number }>>
  turnsBy4Pct: Record<string, number>
  firstCleanStart: Record<string, number>
  cleansPerPersonDay: Record<string, { med: number; p90: number }>
  /** Average per weekday (index 0 = Sunday), in-house departure cleans and the people who did them. */
  demandByDow: Record<string, number[]>
  peopleByDow: Record<string, number[]>
  /** What is started before 11:00, by kind, as a share of everything started before 11:00. */
  before11: Record<TaskKind, number>
  /** Buildings the same person cleans on the same day, most common first. */
  pairs: { a: string; b: string; n: number }[]
}
export type ScheduleStudy = {
  asOf: string
  from: string
  to: string
  weeks: number
  tasks: number
  people: PersonShape[]
  practice: Practice
  /** The study in plain sentences. */
  lines: string[]
}

export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// North joined on 2026-12-07 (Jon: "lucerne, capri and Boynton. We do them inhouse now").
export const IN_HOUSE = ['Miami', 'Broward', 'North']
const USUAL = 0.5
const ACTIVE_DAYS = 21

const dowOf = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay()
const dayNum = (ymd: string) => Math.round(Date.parse(ymd + 'T12:00:00Z') / 86400000)
export const shiftYmd = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const r1 = (n: number) => Math.round(n * 10) / 10
export function median(xs: number[]): number | null {
  const a = xs.filter(x => Number.isFinite(x)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}
export function quantile(xs: number[], q: number): number | null {
  const a = xs.filter(x => Number.isFinite(x)).sort((x, y) => x - y)
  if (!a.length) return null
  const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos)
  return a[lo] + (a[hi] - a[lo]) * (pos - lo)
}
/** Names come typed by hand from three systems: one key per person, whatever the spacing or case. */
export const whoKey = (name: string) => String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
const nice = (name: string) => String(name || '').replace(/\s+/g, ' ').trim().split(' ').map(w => (w && w === w.toLowerCase()) || w === w.toUpperCase() ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w).join(' ')
export const clock = (min: number | null | undefined): string => {
  if (min == null || !Number.isFinite(min)) return ''
  const m = Math.max(0, Math.round(min)), h = Math.floor(m / 60) % 24, mm = m % 60
  return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}
const bedKey = (b: number | null) => b == null ? '?' : b <= 0 ? 'studio' : b >= 3 ? '3+' : String(b)
const baseName = (n: string) => String(n || '').replace(/\s*[:—–|(⚠].*$/, '').replace(/\s+-\s+.*$/, '').trim().slice(0, 40)

/** What a person is, from what they finish: mostly cleans, mostly inspections, or mostly repairs. */
export function roleOf(mix: Record<TaskKind, number>, vendor: boolean): Role {
  if (vendor) return 'vendor'
  const total = mix.clean + mix.inspection + mix.maintenance + mix.other || 1
  if (mix.clean / total >= 0.35) return 'cleaner'
  if (mix.maintenance >= mix.inspection && mix.maintenance / total >= 0.4) return 'maintenance'
  if (mix.inspection / total >= 0.3) return 'supervisor'
  return mix.maintenance > mix.inspection ? 'maintenance' : 'supervisor'
}

export function studySchedule(tasks: StudyTask[], opts: { from: string; to: string; asOf?: string }): ScheduleStudy {
  const { from, to } = opts
  const rows = tasks.filter(t => t && t.who && t.date >= from && t.date <= to)
  const span = Math.max(1, dayNum(to) - dayNum(from) + 1)
  // How many of each weekday the window holds: a share of weeks, not a raw count.
  const dowCount = [0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < span; i++) dowCount[dowOf(shiftYmd(from, i))]++

  const byWho: Record<string, StudyTask[]> = {}
  for (const t of rows) (byWho[whoKey(t.who)] ||= []).push(t)

  const people: PersonShape[] = []
  for (const k of Object.keys(byWho)) {
    const list = byWho[k]
    const byDay: Record<string, StudyTask[]> = {}
    for (const t of list) (byDay[t.date] ||= []).push(t)
    const dates = Object.keys(byDay).sort()
    if (dates.length < 3) continue
    const mix: Record<TaskKind, number> = { clean: 0, inspection: 0, maintenance: 0, other: 0 }
    const bld: Record<string, number> = {}, mk: Record<string, number> = {}, other: Record<string, number> = {}
    let vendorN = 0
    for (const t of list) {
      mix[t.kind]++
      if (t.building) bld[t.building] = (bld[t.building] || 0) + 1
      if (t.market) mk[t.market] = (mk[t.market] || 0) + 1
      if (t.vendor) vendorN++
      if (t.kind !== 'clean') { const b = baseName(t.name); if (b) other[b] = (other[b] || 0) + 1 }
    }
    const wd = [0, 0, 0, 0, 0, 0, 0]
    for (const d of dates) wd[dowOf(d)]++
    const weekdays = wd.map((n, i) => dowCount[i] ? Math.min(1, Math.round((n / dowCount[i]) * 100) / 100) : 0)
    const cleanDays = dates.map(d => byDay[d].filter(t => t.kind === 'clean').length).filter(n => n > 0)
    const starts = dates.map(d => Math.min(...byDay[d].map(t => t.startMin ?? Infinity))).filter(Number.isFinite)
    const ends = dates.map(d => Math.max(...byDay[d].map(t => t.endMin ?? -Infinity))).filter(Number.isFinite)
    const total = list.length
    const top = Object.entries(bld).sort((a, b) => b[1] - a[1])
    const market = Object.entries(mk).sort((a, b) => b[1] - a[1])[0]?.[0] || null
    const lastDay = dates[dates.length - 1]
    people.push({
      name: nice(list[0].who), role: roleOf(mix, vendorN / total >= 0.6), market,
      days: dates.length, lastDay, active: dayNum(to) - dayNum(lastDay) <= ACTIVE_DAYS,
      weekdays,
      usualDays: DOW.filter((_, i) => weekdays[i] >= USUAL),
      usualOff: DOW.filter((_, i) => weekdays[i] < 0.2),
      daysPerWeek: r1(dates.length / (span / 7)),
      cleansPerDay: cleanDays.length ? r1(median(cleanDays) as number) : null,
      maxCleans: cleanDays.length ? Math.max(...cleanDays) : 0,
      tasksPerDay: r1(total / dates.length),
      mix,
      buildings: top.slice(0, 5).map(([name, n]) => ({ name, share: Math.round((n / total) * 100) / 100 })),
      startsAt: starts.length ? Math.round(median(starts) as number) : null,
      endsAt: ends.length ? Math.round(median(ends) as number) : null,
      otherWork: Object.entries(other).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n),
    })
  }
  people.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name))

  // ── the practice: how a day actually runs ──
  let pairs = 0, turnFirst = 0, multi = 0, blocks = 0
  const gapSame: number[] = [], gapMove: number[] = []
  const mins: Record<string, Record<string, number[]>> = {}
  const turnsBy4: Record<string, { n: number; ok: number }> = {}
  const firstStart: Record<string, number[]> = {}
  const perDay: Record<string, number[]> = {}
  const demand: Record<string, number[]> = {}, headcount: Record<string, number[]> = {}
  const pairN: Record<string, number> = {}
  const dayMarket: Record<string, { cleans: number; who: Set<string> }> = {}
  for (const k of Object.keys(byWho)) {
    const byDay: Record<string, StudyTask[]> = {}
    for (const t of byWho[k]) if (t.kind === 'clean' && !t.vendor) (byDay[t.date] ||= []).push(t)
    for (const d of Object.keys(byDay)) {
      const day = byDay[d].slice().sort((a, b) => (a.startMin ?? 0) - (b.startMin ?? 0))
      const m = day[0].market
      ;(perDay[m] ||= []).push(day.length)
      const dm = (dayMarket[m + '|' + d] ||= { cleans: 0, who: new Set() }); dm.cleans += day.length; dm.who.add(k)
      if (day[0].startMin != null) (firstStart[m] ||= []).push(day[0].startMin as number)
      for (const a of day) for (const b of day) if (a.turn && !b.turn && a.startMin != null && b.startMin != null) { pairs++; if ((a.startMin as number) < (b.startMin as number)) turnFirst++ }
      const seq = day.map(t => t.building)
      const distinct = Array.from(new Set(seq))
      if (distinct.length > 1) {
        multi++
        let sw = 0
        for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) sw++
        if (sw === distinct.length - 1) blocks++
        for (let i = 0; i < distinct.length; i++) for (let j = i + 1; j < distinct.length; j++) { const key = [distinct[i], distinct[j]].sort().join(' + '); pairN[key] = (pairN[key] || 0) + 1 }
      }
      for (let i = 1; i < day.length; i++) {
        const a = day[i - 1], b = day[i]
        if (a.endMin == null || b.startMin == null) continue
        const g = (b.startMin as number) - (a.endMin as number)
        if (g < -5 || g > 240) continue
        ;(a.building === b.building ? gapSame : gapMove).push(Math.max(0, g))
      }
      for (const t of day) {
        if (t.startMin != null && t.endMin != null) { const dur = (t.endMin as number) - (t.startMin as number); if (dur >= 10 && dur <= 480) ((mins[t.market] ||= {})[bedKey(t.bedrooms)] ||= []).push(dur) }
        if (t.turn && t.endMin != null) { const x = (turnsBy4[t.market] ||= { n: 0, ok: 0 }); x.n++; if ((t.endMin as number) <= 960) x.ok++ }
      }
    }
  }
  for (const key of Object.keys(dayMarket)) {
    const [m, d] = key.split('|'), i = dowOf(d)
    ;(demand[m] ||= [0, 0, 0, 0, 0, 0, 0])[i] += dayMarket[key].cleans
    ;(headcount[m] ||= [0, 0, 0, 0, 0, 0, 0])[i] += dayMarket[key].who.size
  }
  const perDow = (x: Record<string, number[]>) => { const o: Record<string, number[]> = {}; for (const m of Object.keys(x)) o[m] = x[m].map((n, i) => dowCount[i] ? r1(n / dowCount[i]) : 0); return o }
  const early = rows.filter(t => t.startMin != null && (t.startMin as number) < 660)
  const before11: Record<TaskKind, number> = { clean: 0, inspection: 0, maintenance: 0, other: 0 }
  for (const t of early) before11[t.kind]++
  for (const kk of Object.keys(before11) as TaskKind[]) before11[kk] = early.length ? Math.round((before11[kk] / early.length) * 100) / 100 : 0
  const minutesByBeds: Practice['minutesByBeds'] = {}
  for (const m of Object.keys(mins)) for (const b of Object.keys(mins[m])) { const a = mins[m][b]; if (a.length >= 8) (minutesByBeds[m] ||= {})[b] = { med: Math.round(median(a) as number), p75: Math.round(quantile(a, 0.75) as number), n: a.length } }
  const practice: Practice = {
    turnFirstPct: pairs >= 20 ? Math.round((turnFirst / pairs) * 100) : null,
    blockPct: multi >= 10 ? Math.round((blocks / multi) * 100) : null,
    gapSameMin: gapSame.length >= 10 ? Math.round(median(gapSame) as number) : null,
    gapMoveMin: gapMove.length >= 10 ? Math.round(median(gapMove) as number) : null,
    minutesByBeds,
    turnsBy4Pct: Object.fromEntries(Object.entries(turnsBy4).filter(([, v]) => v.n >= 10).map(([m, v]) => [m, Math.round((v.ok / v.n) * 100)])),
    firstCleanStart: Object.fromEntries(Object.entries(firstStart).filter(([, v]) => v.length >= 10).map(([m, v]) => [m, Math.round(median(v) as number)])),
    cleansPerPersonDay: Object.fromEntries(Object.entries(perDay).filter(([, v]) => v.length >= 10).map(([m, v]) => [m, { med: median(v) as number, p90: Math.round(quantile(v, 0.9) as number) }])),
    demandByDow: perDow(demand), peopleByDow: perDow(headcount),
    before11,
    pairs: Object.entries(pairN).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([key, n]) => { const [a, b] = key.split(' + '); return { a, b, n } }),
  }
  const study: ScheduleStudy = { asOf: opts.asOf || '', from, to, weeks: r1(span / 7), tasks: rows.length, people, practice, lines: [] }
  study.lines = studyLines(study)
  return study
}

/** The study in plain sentences — what Eve says when asked how the team schedules. */
export function studyLines(s: ScheduleStudy): string[] {
  const p = s.practice, out: string[] = []
  for (const m of IN_HOUSE) {
    const d = p.demandByDow[m], h = p.peopleByDow[m]
    if (!d) continue
    const busiest = d.map((n, i) => ({ n, i })).sort((a, b) => b.n - a.n)
    const per = p.cleansPerPersonDay[m]
    out.push(`${m}: ${busiest.slice(0, 2).map(x => `${DOW[x.i]} (${x.n} cleans, ${h?.[x.i] ?? '?'} people)`).join(' and ')} are the heavy days; ${busiest.slice(-2).map(x => `${DOW[x.i]} (${x.n})`).join(' and ')} the light ones.${per ? ` A cleaner does ${per.med} cleans on a usual day, ${per.p90} on a heavy one.` : ''}`)
  }
  if (p.blockPct != null) out.push(`One building at a time: on ${p.blockPct}% of the days a cleaner works two or more buildings, each building is finished before the next.`)
  if (p.turnFirstPct != null) out.push(`Same-day turns first: the unit with a guest arriving is started before the others ${p.turnFirstPct}% of the time.`)
  const by4 = IN_HOUSE.filter(m => p.turnsBy4Pct[m] != null).map(m => `${m} ${p.turnsBy4Pct[m]}%`)
  if (by4.length) out.push(`Same-day turns finished by 4:00 PM: ${by4.join(', ')}.`)
  if (p.gapSameMin != null && p.gapMoveMin != null) out.push(`Between cleans: about ${p.gapSameMin} minutes inside a building, ${p.gapMoveMin} when moving to another.`)
  for (const m of IN_HOUSE) {
    const b = p.minutesByBeds[m]
    if (!b) continue
    out.push(`${m} minutes a clean: ${['studio', '1', '2', '3+'].filter(k => b[k]).map(k => `${k === 'studio' ? 'studio' : k + 'BR'} ${b[k].med}`).join(', ')}.`)
  }
  const e = p.before11
  if (e.inspection + e.other + e.maintenance > 0) out.push(`Before 11:00 the day is ${Math.round((e.inspection + e.other) * 100)}% inspections, unit checks and common areas, ${Math.round(e.maintenance * 100)}% maintenance and ${Math.round(e.clean * 100)}% early cleans; departure cleans start once checkouts are confirmed at 11:00.`)
  if (p.pairs.length) out.push(`Buildings worked together on one day: ${p.pairs.slice(0, 5).map(x => `${x.a} with ${x.b}`).join('; ')}.`)
  return out
}

/** One person, in a sentence. */
export function personLine(p: PersonShape): string {
  const where = p.buildings.slice(0, 3).map(b => `${b.name} ${Math.round(b.share * 100)}%`).join(', ')
  const what = p.role === 'cleaner' ? `${p.cleansPerDay ?? '?'} cleans a day (most ${p.maxCleans})` : p.role === 'maintenance' ? `${p.tasksPerDay} maintenance jobs a day` : p.role === 'vendor' ? 'vendor crew' : `${p.tasksPerDay} inspections and checks a day`
  const days = p.usualDays.length ? p.usualDays.join(' ') : 'no fixed days'
  return `${p.name} (${p.role}${p.market ? ', ' + p.market : ''}): works ${days}${p.usualOff.length && p.usualOff.length <= 3 ? `, off ${p.usualOff.join(' ')}` : ''}; ${what}; ${where}${p.startsAt != null ? `; ${clock(p.startsAt)} to ${clock(p.endsAt)}` : ''}${p.active ? '' : ' — not seen in three weeks'}`
}

// ── a day, in the order the team runs one ───────────────────────────────────────────────────────
export type DraftClean = { key: string; unit: string; building: string; turn: boolean; minutes: number; due?: number | null }
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/**
 * One building at a time; the building holding the earliest arrival first; inside a building the
 * same-day turns first (earliest arrival first), then the rest in unit order.
 */
export function orderCleans<T extends DraftClean>(cleans: T[]): T[] {
  const by: Record<string, T[]> = {}
  for (const c of cleans) (by[c.building || 'Other'] ||= []).push(c)
  const rank = (list: T[]) => { const dues = list.filter(c => c.turn).map(c => c.due ?? 960); return dues.length ? Math.min(...dues) : Infinity }
  const buildings = Object.keys(by).sort((a, b) => rank(by[a]) - rank(by[b]) || by[b].length - by[a].length || natural(a, b))
  const out: T[] = []
  for (const b of buildings) out.push(...by[b].slice().sort((x, y) => Number(y.turn) - Number(x.turn) || ((x.due ?? 960) - (y.due ?? 960)) * (x.turn && y.turn ? 1 : 0) || natural(x.unit, y.unit)))
  return out
}

export type TimedClean<T> = T & { start: number; end: number; late: boolean }
/** Walk an ordered day: cleans never before `notBefore` (checkouts are confirmed at 11:00), with the learned gaps. */
export function dayTimeline<T extends DraftClean>(ordered: T[], opts: { startMin?: number | null; notBefore?: number; gapSame?: number | null; gapMove?: number | null } = {}): TimedClean<T>[] {
  const notBefore = opts.notBefore ?? 660
  const gapSame = opts.gapSame ?? 6, gapMove = opts.gapMove ?? 35
  let t = Math.max(notBefore, opts.startMin ?? notBefore)
  const out: TimedClean<T>[] = []
  ordered.forEach((c, i) => {
    if (i > 0) t += ordered[i - 1].building === c.building ? gapSame : gapMove
    const start = t, end = t + Math.max(20, Math.round(c.minutes || 90))
    out.push({ ...c, start, end, late: !!c.turn && end > (c.due ?? 960) })
    t = end
  })
  return out
}

// ── a week, from who usually works each weekday ─────────────────────────────────────────────────
export type WeekNeed = { date: string; market: string; need: number; cleans: number }
export type WeekDraft = {
  /** name → date → 'W' (drafted on) | 'W?' (on, but not a day they usually work) | 'OFF'. */
  grid: Record<string, Record<string, string>>
  rows: { name: string; role: Role; market: string | null; days: number; buildings: string[] }[]
  perDay: { date: string; dow: string; market: string; cleans: number; need: number; drafted: number; names: string[]; short: number }[]
  notes: string[]
}

/**
 * Cleaners are placed against the need, each on the weekdays they usually work and never more than
 * `maxDays`; a day still short takes whoever has days left, marked "W?" so the reader sees it is not
 * their usual day. With too few person-days for the week, the shortage is spread across the days. Supervisors and maintenance keep their usual weekdays —
 * they are not counted against the cleans. A name in `fixed[date]` is on, whatever the pattern.
 */
export function draftWeek(needs: WeekNeed[], people: PersonShape[], opts: { maxDays?: number; fixed?: Record<string, string[]>; off?: Record<string, string[]> } = {}): WeekDraft {
  const maxDays = opts.maxDays ?? 5
  const dates = Array.from(new Set(needs.map(n => n.date))).sort()
  const grid: Record<string, Record<string, string>> = {}
  const used: Record<string, number> = {}
  const notes: string[] = []
  const crew = people.filter(p => p.active && p.role !== 'vendor' && p.market && IN_HOUSE.includes(p.market))
  for (const p of crew) { grid[p.name] = {}; used[p.name] = 0; for (const d of dates) grid[p.name][d] = 'OFF' }
  // The roster keeps first names ("Dayrene"), the tasks full ones ("Dayrene Mayari"): same first name is the same person here.
  const isFixed = (name: string, d: string) => (opts.fixed?.[d] || []).some(f => whoKey(f) === whoKey(name) || whoKey(f).split(' ')[0] === whoKey(name).split(' ')[0])
  // A day somebody asked off (said in Slack) is never drafted, unless the roster already has them on.
  const askedOff = (name: string, d: string) => !isFixed(name, d) && (opts.off?.[d] || []).some(f => whoKey(f) === whoKey(name) || whoKey(f).split(' ')[0] === whoKey(name).split(' ')[0])
  const put = (name: string, d: string, mark: string) => { if (grid[name][d] === 'OFF') used[name]++; grid[name][d] = mark }
  // Supervisors and maintenance: their own usual weekdays.
  for (const p of crew) if (p.role !== 'cleaner') for (const d of dates) if ((p.weekdays[dowOf(d)] >= USUAL && !askedOff(p.name, d)) || isFixed(p.name, d)) put(p.name, d, 'W')
  const perDay: WeekDraft['perDay'] = []
  const result: Record<string, string[]> = {}
  for (const market of Array.from(new Set(needs.map(n => n.market)))) {
    const mine = needs.filter(n => n.market === market)
    const pool = crew.filter(p => p.role === 'cleaner' && p.market === market)
    const on: Record<string, string[]> = {}
    for (const n of mine) { on[n.date] = []; for (const p0 of pool) if (isFixed(p0.name, n.date)) { put(p0.name, n.date, 'W'); on[n.date].push(p0.name) } }
    // WHEN THERE ARE NOT ENOUGH PERSON-DAYS, EVERY DAY IS SHORT A LITTLE — NOT ONE DAY EMPTY. Filling the
    // heaviest day first to its full need left a Friday with nobody on it (the first live draft, Dec 6
    // week, Miami). Each day's first target is its share of the person-days there are; what is left
    // after that goes, one person at a time, to whichever day is furthest from its need.
    const supply = pool.length * maxDays
    const total = mine.reduce((a, n) => a + n.need, 0)
    const target: Record<string, number> = {}
    for (const n of mine) target[n.date] = total > supply && total > 0 ? Math.min(n.need, Math.max(n.need > 0 ? 1 : 0, Math.floor((n.need * supply) / total))) : n.need
    const pick = (n: WeekNeed, usualOnly: boolean): boolean => {
      const i = dowOf(n.date)
      const free = pool.filter(p => !on[n.date].includes(p.name) && used[p.name] < maxDays && !askedOff(p.name, n.date))
      const usual = free.filter(p => p.weekdays[i] >= 0.25).sort((a, b) => b.weekdays[i] - a.weekdays[i] || used[a.name] - used[b.name])
      if (usual.length) { put(usual[0].name, n.date, 'W'); on[n.date].push(usual[0].name); return true }
      if (usualOnly) return false
      const rest = free.sort((a, b) => used[a.name] - used[b.name] || b.daysPerWeek - a.daysPerWeek)
      if (!rest.length) return false
      put(rest[0].name, n.date, 'W?'); on[n.date].push(rest[0].name); return true
    }
    const heavyFirst = mine.slice().sort((a, b) => b.need - a.need || a.date.localeCompare(b.date))
    for (const usualOnly of [true, false]) for (const n of heavyFirst) while (on[n.date].length < target[n.date] && pick(n, usualOnly)) { /* one more */ }
    for (let guard = 0; guard < 200; guard++) {
      const open = mine.filter(n => on[n.date].length < n.need).sort((a, b) => (b.need - on[b.date].length) - (a.need - on[a.date].length) || a.date.localeCompare(b.date))
      if (!open.some(n => pick(n, false))) break
    }
    for (const n of mine) result[market + '|' + n.date] = on[n.date]
  }
  for (const n of needs.slice().sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market))) {
    const names = result[n.market + '|' + n.date] || []
    const short = Math.max(0, n.need - names.length)
    perDay.push({ date: n.date, dow: DOW[dowOf(n.date)], market: n.market, cleans: n.cleans, need: n.need, drafted: names.length, names, short })
    if (short) notes.push(`${DOW[dowOf(n.date)]} ${n.date.slice(5)} ${n.market}: ${short} short — ${n.need} needed for ${n.cleans} cleans and only ${names.length} have a day left.`)
  }
  const odd = crew.filter(p => Object.values(grid[p.name]).includes('W?')).map(p => `${p.name} (${dates.filter(d => grid[p.name][d] === 'W?').map(d => DOW[dowOf(d)]).join(', ')})`)
  if (odd.length) notes.push(`Not their usual day: ${odd.join('; ')}.`)
  const rows = crew.filter(p => used[p.name] > 0 || p.role === 'cleaner').sort((a, b) => String(a.market).localeCompare(String(b.market)) || a.role.localeCompare(b.role) || b.days - a.days)
    .map(p => ({ name: p.name, role: p.role, market: p.market, days: used[p.name], buildings: p.buildings.slice(0, 2).map(b => b.name) }))
  return { grid, rows, perDay, notes }
}

/** The week as a fixed-width table for chat and Slack. */
export function weekText(w: WeekDraft, market?: string | null): string {
  const dates = Array.from(new Set(w.perDay.map(d => d.date))).sort()
  const rows = w.rows.filter(r => !market || r.market === market)
  if (!rows.length || !dates.length) return ''
  const first = (n: string) => { const p = n.split(' '); return (p[0] + (p[1] ? ' ' + p[1][0] + '.' : '')).slice(0, 14) }
  const head = 'Name'.padEnd(15) + dates.map(d => (DOW[dowOf(d)] + ' ' + d.slice(8)).padEnd(7)).join('')
  const body = rows.map(r => first(r.name).padEnd(15) + dates.map(d => String(w.grid[r.name]?.[d] === 'OFF' ? '·' : w.grid[r.name]?.[d] || '·').padEnd(7)).join(''))
  return [head, ...body].join('\n')
}

// ── the other two sources: Homebase (the days actually clocked) and Slack (the days said off) ────
export type SlackLine = { who: string; text: string; date: string; channel: string }
export type DayOffMention = { person: string; date: string; dow: string; quote: string; channel: string; by: string }
const OFF_RE = /\b(days? off|d[ií]as? libres?|d[ií]a de descanso|pto|vacation|vacaciones|request(?:ed)? (?:the day |a day )?off|not working (?:today|tomorrow)|no trabajo)\b/i
const MINE_RE = /\b(my days? off|i ?(?:'| a)?m off\b|i (?:had )?requested|i ?(?:'| a)?m not working|mi d[ií]a libre|no trabajo)\b/i
const DAY_WORDS: [RegExp, number][] = [[/\b(sunday|domingo)\b/i, 0], [/\b(monday|lunes)\b/i, 1], [/\b(tuesday|martes)\b/i, 2], [/\b(wednesday|mi[eé]rcoles)\b/i, 3], [/\b(thursday|jueves)\b/i, 4], [/\b(friday|viernes)\b/i, 5], [/\b(saturday|s[aá]bado)\b/i, 6]]

/**
 * Who said (or was said to have) a day off, and which day. "Today is my day off" is the speaker,
 * today. "Oscar will support Monday in his day off" is Oscar, the coming Monday. A line that names
 * nobody on the team is left out: evidence for a person to read, never a guess.
 */
export function dayOffMentions(lines: SlackLine[], team: string[]): DayOffMention[] {
  const firsts = team.map(n => ({ name: n, first: whoKey(n).split(' ')[0] })).filter(t => t.first.length >= 3)
  const out: DayOffMention[] = [], seen = new Set<string>()
  for (const l of lines) {
    const text = String(l.text || '')
    const m = OFF_RE.exec(text)
    if (!m) continue
    const low = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    let person: string | null = null
    if (MINE_RE.test(text)) {
      const sp = whoKey(l.who).split(' ')[0]
      person = firsts.find(t => t.first === sp)?.name || null
    } else {
      // The team member named closest before the words (or, failing that, anywhere in the line).
      let best = -1
      for (const t of firsts) {
        const re = new RegExp('(^|[^a-z])' + t.first.replace(/[^a-z]/g, '') + '([^a-z]|$)', 'g')
        let x: RegExpExecArray | null
        while ((x = re.exec(low))) { const at = x.index; const score = at <= m.index ? at : -1 + at / 100000; if (score > best) { best = score; person = t.name } }
      }
    }
    if (!person) continue
    let date = l.date
    if (/\b(tomorrow|ma[nñ]ana)\b/i.test(text)) date = shiftYmd(l.date, 1)
    else if (!/\b(today|hoy)\b/i.test(text)) {
      const d = DAY_WORDS.find(([re]) => re.test(text))
      if (d) date = shiftYmd(l.date, (d[1] - dowOf(l.date) + 7) % 7)
    }
    const key = whoKey(person) + '|' + date
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ person, date, dow: DOW[dowOf(date)], quote: text.replace(/\s+/g, ' ').trim().slice(0, 220), channel: l.channel, by: l.who })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/** Share of the window's weeks each person CLOCKED IN on each weekday, from Homebase timecards. */
export function clockedPattern(cards: { name: string; date: string }[], from: string, to: string): Record<string, { name: string; weekdays: number[]; days: number }> {
  const span = Math.max(1, dayNum(to) - dayNum(from) + 1)
  const dowCount = [0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < span; i++) dowCount[dowOf(shiftYmd(from, i))]++
  const by: Record<string, { name: string; dates: Set<string> }> = {}
  for (const c of cards) {
    if (!c || !c.name || !c.date || c.date < from || c.date > to) continue
    const k = whoKey(c.name)
    ;(by[k] ||= { name: c.name, dates: new Set() }).dates.add(c.date)
  }
  const out: Record<string, { name: string; weekdays: number[]; days: number }> = {}
  for (const k of Object.keys(by)) {
    const wd = [0, 0, 0, 0, 0, 0, 0]
    by[k].dates.forEach(d => { wd[dowOf(d)]++ })
    out[k] = { name: by[k].name, weekdays: wd.map((n, i) => dowCount[i] ? Math.min(1, Math.round((n / dowCount[i]) * 100) / 100) : 0), days: by[k].dates.size }
  }
  return out
}

export type Evidence = { breezeway: number[]; homebase: number[] | null; slack: DayOffMention[] }
/**
 * One weekday pattern from the sources there are. Homebase is the payroll record of a day worked, so
 * where a person has timecards it carries more of the weight (60/40); Breezeway alone otherwise.
 * `same` decides whether two names are one person (the app's own matcher on the server).
 */
export function withSignals(people: PersonShape[], clocked: Record<string, { name: string; weekdays: number[]; days: number }>, slack: DayOffMention[], same: (a: string, b: string) => boolean = (a, b) => whoKey(a) === whoKey(b)): { people: PersonShape[]; evidence: Record<string, Evidence> } {
  const evidence: Record<string, Evidence> = {}
  const hbList = Object.values(clocked)
  const out = people.map(p => {
    const hb = hbList.find(h => same(h.name, p.name)) || null
    const sl = slack.filter(s => same(s.person, p.name) || whoKey(s.person).split(' ')[0] === whoKey(p.name).split(' ')[0])
    evidence[p.name] = { breezeway: p.weekdays, homebase: hb && hb.days >= 3 ? hb.weekdays : null, slack: sl }
    if (!hb || hb.days < 3) return p
    const weekdays = p.weekdays.map((b, i) => Math.round((0.6 * hb.weekdays[i] + 0.4 * b) * 100) / 100)
    return { ...p, weekdays, usualDays: DOW.filter((_, i) => weekdays[i] >= USUAL), usualOff: DOW.filter((_, i) => weekdays[i] < 0.2) }
  })
  return { people: out, evidence }
}

/** The evidence for one person on one weekday, in a few words. */
export function evidenceLine(e: Evidence | undefined, dow: number, weeks: number): string {
  if (!e) return ''
  const n = (share: number) => `${Math.round(share * weeks)} of ${Math.round(weeks)}`
  const parts = [`Breezeway: finished work on ${n(e.breezeway[dow] || 0)} ${DOW[dow]}s`]
  if (e.homebase) parts.push(`Homebase: clocked in ${Math.round((e.homebase[dow] || 0) * 100)}% of ${DOW[dow]}s`)
  const off = e.slack.filter(s => dowOf(s.date) === dow)
  if (off.length) parts.push(`Slack: day off said ${off.slice(0, 2).map(s => s.date.slice(5)).join(', ')}`)
  return parts.join(' · ')
}
