// OPS DESK DASHBOARD (Jon, 2026-12-18 10:39 AM ET: "they should have a dashboard ... KPIs, inspections completed,
// their team performance ... new properties in the onboarding process"). Pure, so tests run it. Input = the market's
// Breezeway tasks over a date range (the mirror) plus same-day arrivals; output = the tiles and the team table.
// KPI minutes per departure clean = lib/clean-rates priceClean (P&L labor $ / $20 an hour), the same as Today.
// Actual minutes need Breezeway start/finish stamps, which only show where kpiVisible (owner/admin, or kpiToTeam).

// KPI WEEK (Jon 2026-12-19 23:22 ET: "the KPI week, which is Sunday to Saturday"). "week" is the KPI week so far (Sunday
// through today) and "lastweek" the last full one, Sunday to Saturday. Before this, "This week" started on Monday.
export type DashPreset = 'today' | 'yesterday' | 'week' | 'lastweek' | 'last7' | 'last30' | 'custom'
export const DASH_PRESETS: { key: DashPreset; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }, { key: 'week', label: 'KPI week' }, { key: 'lastweek', label: 'Last KPI week' },
  { key: 'last7', label: 'Last 7 days' }, { key: 'last30', label: 'Last 30 days' }, { key: 'custom', label: 'Pick dates' },
]
export const DASH_PRESET_KEYS: string[] = DASH_PRESETS.map(p => p.key)
export const DASH_MAX_DAYS = 92

const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const YMD = /^\d{4}-\d{2}-\d{2}$/

/** The KPI week (Sunday to Saturday) that holds `day`. */
export function kpiWeek(day: string): { from: string; to: string } {
  const sun = addDays(day, -new Date(day + 'T12:00:00Z').getUTCDay())
  return { from: sun, to: addDays(sun, 6) }
}
/** The window for a preset. "week" is the KPI week so far (Sunday to today); "lastweek" the last full Sunday to Saturday.
 *  Custom is clamped to DASH_MAX_DAYS and never after today. */
export function dashRange(preset: DashPreset, today: string, from?: string, to?: string): { from: string; to: string } {
  if (preset === 'yesterday') return { from: addDays(today, -1), to: addDays(today, -1) }
  if (preset === 'week') return { from: kpiWeek(today).from, to: today }
  if (preset === 'lastweek') return kpiWeek(addDays(kpiWeek(today).from, -1))
  if (preset === 'last7') return { from: addDays(today, -6), to: today }
  if (preset === 'last30') return { from: addDays(today, -29), to: today }
  if (preset === 'custom' && from && YMD.test(from)) {
    let t = to && YMD.test(to) ? to : from
    if (t > today) t = today
    let f = from > t ? t : from
    if (addDays(f, DASH_MAX_DAYS - 1) < t) f = addDays(t, -(DASH_MAX_DAYS - 1))
    return { from: f, to: t }
  }
  return { from: today, to: today }
}

export type DashTask = {
  kind: string; name: string; date: string; listingId: string | null; done: boolean
  startedAt: string | null; finishedAt: string | null; kpiMin: number | null; assignees: string[]
  /** In progress now (Breezeway status, or a start stamp), not done. Shown to everyone: it says nothing about speed. */
  started?: boolean
}
export type DashTile = { key: string; label: string; value: string; sub?: string; tab?: string; draft?: boolean; /** Red: something to act on now (Mia 12-18). */ alert?: boolean
  /** MID-DAY AUDIT (Jon 2026-12-21 "This does not make sense"): one plain line saying what the tile counts. */
  what?: string
  /** Done / in progress / left, for a progress bar. */
  bar?: { done: number; doing: number; total: number }
  /** Navy bold sub line (over budget). Never red. */
  strong?: boolean }
export type TeamRow = { name: string; cleans: number; hours: number | null; kpiHours: number | null; withinPct: number | null; inspections: number; other: number
  /** KPI DAY (Jon 12-18 22:27Z): Homebase total clocked hours vs KPI hours earned (done cleans) over the range. kpiView only. */
  clockedH?: number | null; earnedH?: number | null; gap?: { text: string; over: boolean } | null
  /** MID-DAY (Jon 12-21): departure cleans in progress now, and assigned but not started. */
  cleaning?: number; toClean?: number
  /** KPI BUDGET (Jon 12-21): KPI hours of the departure cleans assigned to them in range (split when shared). */
  budgetH?: number | null
  /** Some of their cleans were paired, so KPI hours are split between the cleaners ("shared"). */
  shared?: boolean }

/** Minutes after midnight, Eastern, of an ISO stamp. */
export function etMinutes(iso: string): number | null {
  const ms = Date.parse(iso); if (!Number.isFinite(ms)) return null
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms))
  const g = (k: string) => Number(p.find(x => x.type === k)?.value || 0)
  return g('hour') * 60 + g('minute')
}
export function etDay(iso: string): string { const ms = Date.parse(iso); return Number.isFinite(ms) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms)) : '' }
/** Actual minutes of a finished task, when both stamps exist and make sense (5 min to 12 h). */
export function actualMinutes(t: Pick<DashTask, 'startedAt' | 'finishedAt'>): number | null {
  if (!t.startedAt || !t.finishedAt) return null
  const m = Math.round((Date.parse(t.finishedAt) - Date.parse(t.startedAt)) / 60000)
  return Number.isFinite(m) && m >= 5 && m <= 720 ? m : null
}
const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || ''
const h1 = (m: number) => Math.round(m / 6) / 10
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : null)
export const PM_NAME = /\b(pm|preventive|preventative|filter|coil)\b/i
export const DEEP_NAME = /\bdeep\b/i

/** "All 3 open cleans have someone" · "3 still open, 1 with nobody" · "all 5 done" · "No departures". */
export function assignSub(dep: Pick<DashTask, 'done' | 'assignees'>[]): string {
  if (!dep.length) return 'No departures in range'
  const open = dep.filter(t => !t.done), nobody = open.filter(t => !t.assignees.length).length
  if (!open.length) return `All ${dep.length} done`
  return nobody ? `${open.length} still open, ${nobody} with nobody` : `All ${open.length} open ${open.length === 1 ? 'clean has' : 'cleans have'} someone`
}

/**
 * Tiles and team table. `arrivals` = "listingId|YYYY-MM-DD" → check-in minutes (ET) for a stay starting that day.
 * A turn is a departure clean on a day its unit has an arrival; it is ready when it finished before check-in.
 */
/** "4 PM", "3:30 PM". */
export function clockWord(min: number): string {
  const h = Math.floor(min / 60), m = min % 60, ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 || 12
  return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`
}

/** live = the window includes today: { today, nowMin } (ET minutes). Mid-day, nothing reads as failure only because it
 *  is not finished yet (Jon 2026-12-21 11:20 AM: "This does not make sense"). */
export function dashRoll(tasks: DashTask[], arrivals: Record<string, number>, kpiOk: boolean, live?: { today: string; nowMin: number }): { tiles: DashTile[]; team: TeamRow[] } {
  const dep = tasks.filter(t => t.kind === 'departures')
  const done = dep.filter(t => t.done)
  const doing = dep.filter(t => !t.done && t.started)
  const timed = kpiOk ? done.map(t => ({ t, a: actualMinutes(t), k: t.kpiMin || 0 })).filter(x => x.a != null && x.k > 0) as { t: DashTask; a: number; k: number }[] : []
  const turns = dep.filter(t => t.listingId && arrivals[t.listingId + '|' + t.date] != null)
  const ready = turns.filter(t => {
    if (!t.done || !t.finishedAt) return false
    const ci = arrivals[t.listingId + '|' + t.date], fd = etDay(t.finishedAt), fm = etMinutes(t.finishedAt)
    return fd < t.date || (fd === t.date && fm != null && fm <= ci)
  })
  // A turn whose check-in has not come yet is not a miss. Today, before every check-in: "0 of 3 ready so far".
  const pending = live ? turns.filter(t => t.date === live.today && !ready.includes(t) && arrivals[t.listingId + '|' + t.date] > live.nowMin) : []
  const firstCi = pending.length ? Math.min(...pending.map(t => arrivals[t.listingId + '|' + t.date])) : null
  const insp = tasks.filter(t => t.kind === 'inspections')
  const sumA = timed.reduce((s, x) => s + x.a, 0), sumK = timed.reduce((s, x) => s + x.k, 0)
  // NEVER A BARE DASH (Jon 12-21 "some of the stats aren't showing"): before the first timed clean, say when one is due.
  const dueAt = kpiOk ? dep.filter(t => !t.done && t.startedAt && (t.kpiMin || 0) > 0).map(t => { const m = etMinutes(t.startedAt!); return m == null ? null : m + t.kpiMin! }).filter((x): x is number => x != null) : []
  // Never a time already past (Ops thread 12-21): only due times still ahead count; after that, how many are cleaning.
  const ahead = live ? dueAt.filter(m => m > live.nowMin) : dueAt
  const firstDue = ahead.length ? Math.min(...ahead) : null
  const notYet = firstDue != null ? `First clean due to finish ~${clockWord(firstDue)}` : doing.length ? `${doing.length} cleaning now` : dep.length ? 'No clean started yet' : 'No departures in range'
  const left = dep.length - done.length - doing.length
  const tiles: DashTile[] = [
    { key: 'hours', label: 'Hours per turn', tab: 'team', value: timed.length ? h1(sumA / timed.length) + ' h' : kpiOk ? 'Not yet' : '—',
      sub: timed.length ? 'KPI ' + h1(sumK / timed.length) + ' h' : kpiOk ? notYet : 'Shows once KPIs go to the team',
      what: 'Average time of finished departure cleans' },
    { key: 'within', label: 'Cleans within KPI', tab: 'team', value: timed.length ? pct(timed.filter(x => x.a <= x.k).length, timed.length) + '%' : kpiOk ? 'Not yet' : '—', sub: timed.length ? `${timed.length} timed` : kpiOk ? notYet : 'Shows once KPIs go to the team',
      what: 'Finished cleans at or under their KPI time' },
    { key: 'cleans', label: 'Departure cleans', tab: 'schedule', value: `${done.length} / ${dep.length}`,
      sub: dep.length ? `${done.length} done · ${doing.length} cleaning · ${left} to clean` : 'No departures in range',
      what: 'Done of all departure cleans in range', bar: { done: done.length, doing: doing.length, total: dep.length } },
    pending.length && firstCi != null
      ? { key: 'ready', label: 'Turns ready by check-in', tab: 'today', value: `${ready.length} of ${turns.length}`, sub: `Check-ins from ${clockWord(firstCi)} · ready so far`,
          what: 'Same-day arrivals cleaned before check-in' }
      : { key: 'ready', label: 'Turns ready by check-in', tab: 'today', value: turns.length ? pct(ready.length, turns.length) + '%' : '—', sub: turns.length ? `${ready.length} of ${turns.length}` : 'No same-day turns',
          what: 'Same-day arrivals cleaned before check-in' },
    { key: 'insp', label: 'Inspections done', tab: 'inspections', value: `${insp.filter(t => t.done).length} / ${insp.length}`, what: 'Finished of all inspections in range' },
    // SAYS WHAT IS LEFT (today audit, Jon 2026-12-19: "how does this make any sense"): "0 to assign · 5 in range" beside
    // "2 / 5 cleans done" read as a contradiction. The 3 not done were assigned; the line now says so.
  ]
  // DATA CHECK 12-21 (Dana): "0 departures to assign" over "16 still open, all assigned" read as a contradiction. The tile now
  // shows only when a departure clean has nobody; otherwise the cleans tile says "All 16 open cleans have someone".
  const unassigned = dep.filter(t => !t.done && !t.assignees.length).length
  if (unassigned) tiles.push({ key: 'assign', label: 'Departures to assign', tab: 'schedule', value: String(unassigned), sub: assignSub(dep), alert: turns.some(t => !t.done && !t.assignees.length),
    what: 'Departure cleans with nobody on them' })
  else { const c = tiles.find(t => t.key === 'cleans'); if (c && dep.some(t => !t.done)) { c.sub = (c.sub ? c.sub + ' · ' : '') + 'all have someone'; c.what = (c.what || '') + ' · ' + assignSub(dep) } }
  // EVERYONE WITH WORK (Jon 12-21): the table listed only people who had FINISHED something, so mid-morning Miami showed
  // one name. Now every assignee in range is listed, with cleans done, cleaning now and still to clean.
  const by = new Map<string, { cleans: number; cleaning: number; toClean: number; shared: boolean; a: number; k: number; n: number; within: number; inspections: number; other: number }>()
  const row = (n: string) => { const k = first(n); if (!by.has(k)) by.set(k, { cleans: 0, cleaning: 0, toClean: 0, shared: false, a: 0, k: 0, n: 0, within: 0, inspections: 0, other: 0 }); return by.get(k)! }
  for (const t of tasks) {
    for (const p of t.assignees) {
      if (!first(p)) continue
      const r = row(p)
      if (t.kind === 'departures') {
        if (t.assignees.length > 1) r.shared = true
        if (!t.done) { if (t.started) r.cleaning++; else r.toClean++; continue }
        r.cleans++
        const a = kpiOk ? actualMinutes(t) : null
        if (a != null && (t.kpiMin || 0) > 0) { r.n++; r.a += a; r.k += t.kpiMin!; if (a <= t.kpiMin!) r.within++ }
      } else if (!t.done) continue
      else if (t.kind === 'inspections') r.inspections++
      else r.other++
    }
  }
  const team: TeamRow[] = Array.from(by.entries()).map(([name, r]) => ({ name, cleans: r.cleans, cleaning: r.cleaning, toClean: r.toClean, shared: r.shared, inspections: r.inspections, other: r.other,
    hours: r.n ? h1(r.a / r.n) : null, kpiHours: r.n ? h1(r.k / r.n) : null, withinPct: r.n ? pct(r.within, r.n) : null }))
    .sort((a, b) => b.cleans + b.cleaning - (a.cleans + a.cleaning) || b.toClean - a.toClean || b.inspections - a.inspections || a.name.localeCompare(b.name))
  return { tiles, team }
}
