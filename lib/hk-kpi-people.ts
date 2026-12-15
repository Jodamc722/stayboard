// PER-CLEANER HOUSEKEEPING KPI — the rules (Jon 2026-12-13, on the 5 PM market-total post: "not helpful at all";
// he wants each cleaner against the KPI budget of their own cleans, during the day, with the reason. "Go ahead and
// track it and audit it a few times… use the same for Miami."). Pure and import-free so
// lib/__tests__/hk-kpi-people.test.mjs runs it; the loader and the Slack hand-off are in lib/hk-kpi.ts.
//
//   End of day (the 5 PM slot): one line per housekeeping cleaner with cleans or hours, worst first:
//     "🔴 Ana: 6.0 h clocked vs 1.8 h KPI (1 clean), +4.2 h. Why: 200 min clocked on no task"
//     🔴 more than 1 h over, 🟠 0.5–1 h over, 🟢 otherwise. No market totals, no "not counted" tails.
//   Intraday (11 AM, 1 PM, 3 PM ET): projected = clocked so far + KPI hours of assigned cleans not finished yet.
//     Flagged when projected > that cleaner's KPI budget for the day + 0.5 h, once per cleaner per day.
//   Why = the largest of: (a) a clean whose timer is past its KPI time, (b) minutes on non-clean tasks,
//     (c) clocked time on no task (clocked − task minutes − travel), (d) travel between buildings.
// FIRST NAMES ONLY in the text (a last initial when two share a first name). The log keeps a hashed key and the
// line without the name. Recipients are unchanged: calibration = Jon only (lib/hk-kpi-rules recipientFor).

export type PersonTask = { unit: string; kind: 'clean' | 'inspection' | 'maintenance' | 'other'; minutes: number | null; kpiMin?: number; running?: boolean }
export type PersonDay = {
  name: string           // full name (never printed; first name is)
  clockedH: number       // Homebase hours today (so far, intraday)
  kpiH: number           // KPI hours of their departure cleans (end of day) / of every clean assigned today (intraday)
  cleans: number         // departure cleans (end of day) / assigned rev cleans (intraday)
  cleansDone?: number    // intraday: finished
  kpiLeftH?: number      // intraday: KPI hours of assigned cleans not finished yet
  tasks: PersonTask[]    // today's Breezeway tasks with their minutes
  travelMin: number
  earlyMin?: number      // clean-only day: minutes clocked before cleans could start (11 AM); a scheduling issue, not idle
}
export type PersonThresholds = { personAmberH: number; personRedH: number; personChecks: number[] }
export const PERSON_DEFAULTS: PersonThresholds = { personAmberH: 0.5, personRedH: 1, personChecks: [660, 780, 900] }
export type PersonItem = { key: string; trigger: 'person' | 'pace'; level: number; en: string; es: string; urgent: false; log: string; delta: number }

const r1 = (n: number) => Math.round(n * 10) / 10
const esc = (s: string): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const h1 = (n: number) => r1(n).toFixed(1)
const signed = (n: number) => (n >= 0 ? '+' : '−') + h1(Math.abs(n))

/** A short, stable, non-reversible key for a name (FNV-1a), so the log never stores the name itself. */
export function nameKey(name: string): string {
  let h = 0x811c9dc5
  for (const c of String(name).trim().toLowerCase()) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** First names; a last initial where two people in the list share a first name. */
export function displayNames(names: string[]): Record<string, string> {
  const first = (n: string) => String(n).trim().split(/\s+/)[0] || String(n).trim()
  const count: Record<string, number> = {}
  for (const n of names) { const f = first(n).toLowerCase(); count[f] = (count[f] || 0) + 1 }
  const out: Record<string, string> = {}
  for (const n of names) {
    const parts = String(n).trim().split(/\s+/), f = first(n)
    out[n] = count[f.toLowerCase()] > 1 && parts.length > 1 ? `${f} ${parts[parts.length - 1][0].toUpperCase()}.` : f
  }
  return out
}

/** A TIMER LEFT RUNNING (Hazel 12-13: one 2023/5 task carried ~11 h on a 6 h day). A non-clean task over 4 h, or
 *  longer than the person's whole clocked day, is not counted as work anywhere; the Why names it instead. */
export const RUNAWAY_MIN = 240
export function isRunaway(t: PersonTask, clockedH: number): boolean {
  const m = Number(t.minutes)
  return t.kind !== 'clean' && !t.running && m > 0 && (m > RUNAWAY_MIN || (clockedH > 0 && m > clockedH * 60))
}
/** Minutes that count as work: every timed task except a runaway timer. */
export const workedMin = (tasks: PersonTask[], clockedH: number) =>
  tasks.reduce((a, t) => a + (Number(t.minutes) > 0 && !isRunaway(t, clockedH) ? Number(t.minutes) : 0), 0)

export type Why = { kind: 'long' | 'other' | 'idle' | 'travel' | 'runaway' | 'early'; minutes: number; en: string; es: string }
/** The biggest reason, with its number. null when nothing explains it (no minutes anywhere). A runaway timer wins:
 *  the numbers can't be read until it is fixed. */
export function whyOf(p: PersonDay): Why | null {
  const run = p.tasks.filter(t => isRunaway(t, p.clockedH)).sort((a, b) => Number(b.minutes) - Number(a.minutes))[0]
  if (run) return { kind: 'runaway', minutes: Math.round(Number(run.minutes)),
    en: `a task timer at ${esc(run.unit)} ran ${h1(Number(run.minutes) / 60)} h, likely left running`,
    es: `un cronómetro de tarea en ${esc(run.unit)} marcó ${h1(Number(run.minutes) / 60)} h, probablemente quedó encendido` }
  const c: Why[] = []
  // (a) the clean furthest past its KPI time
  let worst: PersonTask | null = null, worstOver = 0
  for (const t of p.tasks) {
    if (t.kind !== 'clean' || !(Number(t.kpiMin) > 0) || t.minutes == null) continue
    const over = t.minutes - Number(t.kpiMin)
    if (over > worstOver) { worstOver = over; worst = t }
  }
  if (worst) c.push({ kind: 'long', minutes: Math.round(worstOver),
    en: `${esc(worst.unit)} clean ${worst.running ? 'running' : 'took'} ${Math.round(Number(worst.minutes))} min vs ${Math.round(Number(worst.kpiMin))} KPI`,
    es: `limpieza de ${esc(worst.unit)}: ${Math.round(Number(worst.minutes))} min vs ${Math.round(Number(worst.kpiMin))} KPI` })
  // (b) non-clean tasks, with the unit that took the most
  const other = p.tasks.filter(t => t.kind !== 'clean' && Number(t.minutes) > 0)
  const otherMin = other.reduce((a, t) => a + Number(t.minutes), 0)
  if (otherMin > 0) {
    const byUnit: Record<string, number> = {}
    for (const t of other) byUnit[t.unit] = (byUnit[t.unit] || 0) + Number(t.minutes)
    const top = Object.keys(byUnit).sort((a, b) => byUnit[b] - byUnit[a])[0]
    const kinds = Array.from(new Set(other.map(t => t.kind)))
    const label = kinds.length === 1 ? (kinds[0] === 'inspection' ? 'inspections' : kinds[0] === 'maintenance' ? 'maintenance' : 'other tasks') : 'non-clean tasks'
    c.push({ kind: 'other', minutes: Math.round(otherMin),
      en: `${Math.round(otherMin)} min on ${label} (${other.length}; most at ${esc(top)}, ${Math.round(byUnit[top])} min)`,
      es: `${Math.round(otherMin)} min en otras tareas (${other.length}; más en ${esc(top)}, ${Math.round(byUnit[top])} min)` })
  }
  // (c) clocked with no task on the clock
  const taskMin = workedMin(p.tasks, p.clockedH)
  // CLEAN-ONLY DAY (Hazel 12-14, same rule as the saver check-ins): time clocked before 11 AM, when cleans can start,
  // is a scheduling call for the supervisor, not idle time. It gets its own reason and leaves the idle figure.
  const early = Math.max(0, Math.min(Number(p.earlyMin) || 0, p.clockedH * 60))
  if (early > 0) c.push({ kind: 'early', minutes: Math.round(early),
    en: `clocked in ${h1(early / 60)} h before cleans could start (11 AM)`,
    es: `marcó entrada ${h1(early / 60)} h antes de que pudieran empezar las limpiezas (11 AM)` })
  const idle = p.clockedH * 60 - early - taskMin - Math.max(0, p.travelMin)
  if (idle > 0) c.push({ kind: 'idle', minutes: Math.round(idle), en: `${Math.round(idle)} min clocked on no task`, es: `${Math.round(idle)} min marcados sin tarea` })
  // (d) travel between buildings
  if (p.travelMin > 0) c.push({ kind: 'travel', minutes: Math.round(p.travelMin), en: `${Math.round(p.travelMin)} min travel between buildings`, es: `${Math.round(p.travelMin)} min de traslado entre edificios` })
  if (!c.length) return null
  return c.sort((a, b) => b.minutes - a.minutes)[0]
}

const dot = (delta: number, t: PersonThresholds) => (delta > t.personRedH ? '🔴' : delta >= t.personAmberH ? '🟠' : '🟢')

/** TIMERS NOT STARTED (Hazel's audit 12-13): a cleaner whose clean timers add up to under half of those cleans' KPI
 *  minutes did not run the timers, so "clocked on no task" is really unstarted timers and the real over is unknown.
 *  kpiRefMin: the KPI minutes the timers should be compared with (end of day: the person's KPI hours; intraday: the
 *  KPI of the cleans finished so far). Returns the gap, or null when the timers are believable. */
export function timerGap(p: PersonDay, kpiRefMin: number): { timedMin: number; kpiMin: number } | null {
  if (!(kpiRefMin > 0)) return null
  const timedMin = p.tasks.filter(t => t.kind === 'clean' && !t.running).reduce((a, t) => a + (Number(t.minutes) > 0 ? Number(t.minutes) : 0), 0)
  return timedMin < 0.5 * kpiRefMin ? { timedMin, kpiMin: kpiRefMin } : null
}
const timedCleanMin = (p: PersonDay) => p.tasks.filter(t => t.kind === 'clean' && !t.running).reduce((a, t) => a + (Number(t.minutes) > 0 ? Number(t.minutes) : 0), 0)
const gapWhy = (g: { timedMin: number; kpiMin: number }) => ({
  en: `clean timers show ${h1(g.timedMin / 60)} h of ${h1(g.kpiMin / 60)} h KPI, so timers likely not started; real over is unknown`,
  es: `los cronómetros de limpieza muestran ${h1(g.timedMin / 60)} h de ${h1(g.kpiMin / 60)} h KPI, probablemente no se iniciaron; el exceso real no se sabe`,
})
/** A trusted-timer dot, or 🟠 at most when the timers can't be believed (never 🔴 on a number we can't trust). */
const dotFor = (delta: number, t: PersonThresholds, gap: boolean) => { const d = dot(delta, t); return gap && d === '🔴' ? '🟠' : d }
const nCleans = (n: number) => `${n} clean${n === 1 ? '' : 's'}`
const nLimp = (n: number) => `${n} limpieza${n === 1 ? '' : 's'}`

/** End of day: every cleaner WITH CLEANS, worst first. Why only when over the KPI. A cleaner with hours and no cleans
 *  is not ranked against a KPI of zero (Hazel 12-13); noCleans() lists them. */
export function endOfDay(day: string, people: PersonDay[], t0?: Partial<PersonThresholds>): PersonItem[] {
  const t = { ...PERSON_DEFAULTS, ...(t0 || {}) }
  const rows = people.filter(p => p.cleans > 0)
  const names = displayNames(rows.map(p => p.name))
  return rows.map(p => {
    // CLEANS DONE, ALMOST NO HOURS (Hazel 12-14): clocked under half the timed clean minutes = a missed clock-in or a
    // Homebase name that didn't match, not "under KPI". ⚪, never counted green.
    const timed = timedCleanMin(p)
    if (timed > 0 && p.clockedH * 60 < 0.5 * timed) {
      const body = `check Homebase: clocked ${h1(p.clockedH)} h but ${nCleans(p.cleans)} done`
      return { key: `pp:eod:${nameKey(p.name)}:${day}`, trigger: 'person' as const, level: 1, urgent: false as const, delta: -1000,
        en: `⚪ ${esc(names[p.name])}: ${body}`,
        es: `revisar Homebase: ${h1(p.clockedH)} h marcadas pero ${nLimp(p.cleans)} hechas`,
        log: `⚪ ${body}` }
    }
    const delta = r1(p.clockedH) - r1(p.kpiH)
    const gap = delta > 0 ? timerGap(p, p.kpiH * 60) : null
    const w = gap ? gapWhy(gap) : delta > 0 ? whyOf(p) : null
    const nm = esc(names[p.name]), d = dotFor(delta, t, !!gap)
    const body = `${h1(p.clockedH)} h clocked vs ${h1(p.kpiH)} h KPI (${nCleans(p.cleans)}), ${signed(delta)} h${w ? `. Why: ${w.en}` : ''}`
    return { key: `pp:eod:${nameKey(p.name)}:${day}`, trigger: 'person' as const, level: 1, urgent: false as const, delta: gap ? Math.min(delta, t.personRedH) : delta,
      en: `${d} ${nm}: ${body}`,
      es: `${h1(p.clockedH)} h marcadas vs ${h1(p.kpiH)} h KPI (${nLimp(p.cleans)}), ${signed(delta)} h${w ? `. Por qué: ${w.es}` : ''}`,
      log: `${d} ${body}` }
  }).sort((a, b) => b.delta - a.delta)
}

/** Housekeeping staff with hours but no cleans today: one line each, after the ranked cleaners, never ranked. */
export function noCleans(day: string, people: PersonDay[]): PersonItem[] {
  const rows = people.filter(p => !(p.cleans > 0) && p.clockedH > 0)
  if (!rows.length) return []
  const names = displayNames(rows.map(p => p.name))
  return rows.sort((a, b) => b.clockedH - a.clockedH).map(p => {
    const n = p.tasks.length
    const body = `${h1(p.clockedH)} h clocked, no cleans${n ? ` (${n} other task${n === 1 ? '' : 's'})` : ', no Breezeway tasks'}`
    return { key: `pp:noclean:${nameKey(p.name)}:${day}`, trigger: 'person' as const, level: 1, urgent: false as const, delta: 0,
      en: `⚪ ${esc(names[p.name])}: ${body}`,
      es: `${h1(p.clockedH)} h marcadas, sin limpiezas${n ? ` (${n} otra${n === 1 ? '' : 's'} tarea${n === 1 ? '' : 's'})` : ', sin tareas en Breezeway'}`,
      log: `⚪ ${body}` }
  })
}

/** Intraday: only cleaners projected past their budget + the amber margin. Said once per cleaner per day (the key). */
export function paceCheck(day: string, people: PersonDay[], t0?: Partial<PersonThresholds>): PersonItem[] {
  const t = { ...PERSON_DEFAULTS, ...(t0 || {}) }
  const rows = people.filter(p => p.cleans > 0)
  const names = displayNames(rows.map(p => p.name))
  const out: PersonItem[] = []
  for (const p of rows) {
    const projected = p.clockedH + Math.max(0, Number(p.kpiLeftH) || 0)
    const delta = r1(projected) - r1(p.kpiH)
    if (!(delta > t.personAmberH)) continue
    // The timers of the cleans finished so far vs those cleans' KPI (the same rule as end of day, Hazel 12-13).
    const doneKpiMin = Math.max(0, (p.kpiH - Math.max(0, Number(p.kpiLeftH) || 0)) * 60)
    const gap = timerGap(p, doneKpiMin)
    const w = gap ? gapWhy(gap) : whyOf(p)
    const nm = esc(names[p.name]), done = Math.max(0, Number(p.cleansDone) || 0)
    // No "move cleans" note (Jon 12-15: "No move clean notes"): a long day reads as pace like any other.
    const body = `on pace for ${h1(projected)} h vs ${h1(p.kpiH)} h KPI (${done} of ${nCleans(p.cleans)} done, ${h1(p.clockedH)} h clocked so far), ${signed(delta)} h${w ? `. Why: ${w.en}` : ''}`
    out.push({ key: `pp:pace:${nameKey(p.name)}:${day}`, trigger: 'pace', level: 1, urgent: false, delta,
      en: `${dotFor(delta, t, !!gap)} ${nm}: ${body}`,
      es: `va para ${h1(projected)} h vs ${h1(p.kpiH)} h KPI (${done} de ${nLimp(p.cleans)} hechas), ${signed(delta)} h${w ? `. Por qué: ${w.es}` : ''}`,
      log: `${dotFor(delta, t, !!gap)} ${body}` })
  }
  return out.sort((a, b) => b.delta - a.delta)
}

/** Is now (ET minutes) one of the intraday person checks? Slots are 30 min wide (the cron runs at :03 and :33). */
export const inPersonCheck = (nowMin: number, t0?: Partial<PersonThresholds>) =>
  ({ ...PERSON_DEFAULTS, ...(t0 || {}) }).personChecks.some(m => nowMin >= m && nowMin < m + 30)

/** Which post a person belongs in: Miami, or Broward (North and Palm Beach ride with Broward). Unknown → null. */
/** PEOPLE FLOAT (Hazel 12-13: a Broward cleaner cleaned a Miami unit): the market of the units they worked that
 *  day wins (most tasks; a tie goes to the roster area), then the roster area. */
export function personMarket(area: string, taskMarkets: string[] = []): 'Miami' | 'Broward' | null {
  const a = String(area || '').toLowerCase()
  const roster: 'Miami' | 'Broward' | null = /miami/.test(a) ? 'Miami' : /broward|north|palm|lauderdale|pompano|hollywood/.test(a) ? 'Broward' : null
  const n: Record<string, number> = { Miami: 0, Broward: 0 }
  for (const m of taskMarkets) { const k = /miami/i.test(m) ? 'Miami' : /broward|north|palm/i.test(m) ? 'Broward' : ''; if (k) n[k]++ }
  if (n.Miami !== n.Broward) return n.Miami > n.Broward ? 'Miami' : 'Broward'
  return roster || (n.Miami ? 'Miami' : null)
}

/** OTHER STAFF, NO KPI (Jon 12-13: "Also show me maintenance and any other staff as well. It's important even though
 *  it doesn't track versus KPI's."). End of day only, after the cleaner lines, one line each, grouped by department
 *  and sorted by the most time on no task:
 *    "Luis (inspection/supervisors): 8.0 h clocked · 5 tasks (5.5 h on tasks) · 2.0 h on no task · travel 30 min"
 *  MAINTENANCE (Gus 12-13): no time standard and no "on no task" figure yet. Techs tap start at the door and finish on
 *  the spot (90-day median 2-3 min per task), so the logged minutes would make every tech look idle. Their line is
 *  tasks by type and hours clocked, with one note under the group:
 *    "Luis (maintenance): 8.0 h clocked · 6 tasks (S 1 · G 2 · R 2 · planned 1)"
 *  OUTSIDE BREEZEWAY (settings outsideBreezeway, names kept in the database, not here): people whose work is mostly
 *  off Breezeway (supervising, walk-throughs, supply and parts runs), so no-task time is expected and not shown. */
export type StaffDay = { name: string; dept: string; clockedH: number; tasks: (PersonTask & { title?: string })[]; travelMin: number; outside?: boolean }
const STAFF_GROUPS: { label: string; es: string; match: RegExp }[] = [
  { label: 'maintenance', es: 'mantenimiento', match: /maint/ },
  { label: 'inspection/supervisors', es: 'inspección/supervisores', match: /inspect|supervis/ },
  { label: 'laundry/runner', es: 'lavandería/runner', match: /laundry|runner/ },
  { label: 'other', es: 'otros', match: /.*/ },
]
/** A maintenance task's type from its Breezeway title: S(afety), G(uest), R(epair), C(lean-up), planned, other. */
export function maintType(title: string): 'S' | 'G' | 'R' | 'C' | 'planned' | 'other' {
  const s = String(title || '').toLowerCase()
  if (/safety|urgent|emergenc/.test(s)) return 'S'
  if (/guest/.test(s)) return 'G'
  if (/plan|prevent|\bpm\b|routine|recurring|monthly|quarterly|filter/.test(s)) return 'planned'
  if (/clean ?-?up|cleanup/.test(s)) return 'C'
  if (/repair|fix|replace|broken|leak/.test(s)) return 'R'
  return 'other'
}
const MAINT_ORDER = ['S', 'G', 'R', 'C', 'planned', 'other'] as const
const MAINT_WORDS: Record<string, [string, string]> = { S: ['safety', 'safety'], G: ['guest glitch', 'guest glitches'], R: ['repair', 'repairs'], C: ['clean-up', 'clean-ups'], planned: ['planned', 'planned'], other: ['other', 'other'] }
/** "1 guest glitch", "2 repairs" (Hazel 12-13: spell the type out, no letters). */
export const maintLabel = (k: string, n: number) => `${n} ${(MAINT_WORDS[k] || [k, k])[n === 1 ? 0 : 1]}`
export function otherStaff(day: string, staff: StaffDay[]): PersonItem[] {
  const rows = staff.filter(s => s.clockedH > 0 || s.tasks.length > 0)
  if (!rows.length) return []
  const names = displayNames(rows.map(s => s.name))
  const item = (key: string, en: string, es: string, log: string): PersonItem => ({ key, trigger: 'person', level: 1, urgent: false, delta: 0, en, es, log })
  const out: PersonItem[] = [item(`pp:staffhead:${day}`, '*Other staff (no KPI)*', '', 'Other staff (no KPI)')]
  const groupOf = (d: string) => STAFF_GROUPS.findIndex(g => g.match.test(String(d || '').toLowerCase()))
  const calc = rows.map(s => {
    const taskMin = workedMin(s.tasks, s.clockedH)
    const idle = Math.max(0, s.clockedH * 60 - taskMin - Math.max(0, s.travelMin))
    // NO TASKS (Hazel 12-14): hours but no Breezeway task go last, in their own group, whatever the department.
    const g = s.clockedH > 0 && !s.tasks.length ? STAFF_GROUPS.length : groupOf(s.dept)
    return { s, g, taskMin, idle: g === 0 || s.outside ? -1 : idle }
  }).sort((a, b) => a.g - b.g || b.idle - a.idle || b.s.clockedH - a.s.clockedH)
  let maintSeen = false
  for (const { s, g, taskMin, idle } of calc) {
    const grp = STAFF_GROUPS[g] || STAFF_GROUPS[groupOf(s.dept)]
    const n = s.tasks.length, ts = `${n} task${n === 1 ? '' : 's'}`, tsEs = `${n} tarea${n === 1 ? '' : 's'}`
    let body: string, bodyEs: string, mixNote = ''
    if (g === STAFF_GROUPS.length) {
      body = `${h1(s.clockedH)} h clocked · no Breezeway tasks`
      bodyEs = `${h1(s.clockedH)} h marcadas · sin tareas en Breezeway`
    } else if (g === 0) {
      maintSeen = true
      const by: Record<string, number> = {}
      for (const x of s.tasks) { const k = maintType(x.title || ''); by[k] = (by[k] || 0) + 1 }
      const mix = MAINT_ORDER.filter(k => by[k]).map(k => maintLabel(k, by[k])).join(' · ')
      mixNote = mix ? ` (${mix})` : ''
      body = `${h1(s.clockedH)} h clocked · ${ts}${mix ? ` (${mix})` : ''}`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs}${mix ? ` (${mix})` : ''}`
    } else if (s.outside) {
      body = `${h1(s.clockedH)} h clocked · ${ts} (${h1(taskMin / 60)} h on tasks) · works mostly outside Breezeway`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs} (${h1(taskMin / 60)} h en tareas) · trabaja mayormente fuera de Breezeway`
    } else {
      body = `${h1(s.clockedH)} h clocked · ${ts} (${h1(taskMin / 60)} h on tasks) · ${h1(idle / 60)} h on no task · travel ${Math.round(Math.max(0, s.travelMin))} min`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs} (${h1(taskMin / 60)} h en tareas) · ${h1(idle / 60)} h sin tarea · traslado ${Math.round(Math.max(0, s.travelMin))} min`
    }
    const run = s.tasks.filter(x => isRunaway(x, s.clockedH)).sort((a, b) => Number(b.minutes) - Number(a.minutes))[0]
    if (run) { body += ` · a task timer at ${esc(run.unit)} ran ${h1(Number(run.minutes) / 60)} h, likely left running (not counted)`; bodyEs += ` · un cronómetro en ${esc(run.unit)} marcó ${h1(Number(run.minutes) / 60)} h (no contado)` }
    // Tasks but no Homebase hours (Hazel 12-13): a day off with a task left on them, or a different name in Homebase.
    if (!(s.clockedH > 0) && n > 0) { body = `no Homebase hours today · ${ts}${mixNote}`; bodyEs = `sin horas en Homebase hoy · ${tsEs}${mixNote}` }
    out.push(item(`pp:staff:${nameKey(s.name)}:${day}`, `${esc(names[s.name])} (${grp.label}): ${body}`, `${bodyEs} (${grp.es})`, `(${grp.label}): ${body}`))
    const next = calc[calc.indexOf(calc.find(c => c.s === s)!) + 1]
    if (g === 0 && maintSeen && (!next || next.g !== 0)) out.push(item(`pp:maintnote:${day}`, '_Breezeway time is under-logged for maintenance_', '_El tiempo en Breezeway de mantenimiento está sub-registrado_', 'Breezeway time is under-logged for maintenance'))
  }
  return out
}

// SAME-DAY SHIFT ALERTS on the KPI check-ins (Jon 2026-12-15: "if they start early it flags us and if they work over
// there a lot of time it flagged us before this card comes out so that we can keep track on the KPI's").
//
// Two kinds, once per person per day each (the hk-kpi log key):
//   early_in   — first clock-in 15 min or more before the Homebase shift start. A shift that is only the punch, or no
//                shift at all, is never "early" by the schedule; then only Hazel's 11 AM rule counts (clean-only day,
//                clocked before cleans could start, lib/hk-kpi-people earlyMin), and only from 15 min.
//   shift_long — still on the clock 30 min or more past the scheduled end. (Projected over KPI hours is the pace check.)
// Both are said in ONE line each, with the 11 AM reason folded into the early line. No "move cleans" wording (Jon).
// Pure (lib/__tests__/hk-kpi-shift.test.mjs). The pass that reads Homebase is lib/hk-kpi.ts.

export type ShiftPerson = {
  name: string
  firstIn: string | null      // ISO, the day's first clock-in
  open: boolean               // still on the clock
  shiftStart: string | null   // ISO, Homebase shift (null = none)
  shiftEnd: string | null
  fromPunch?: boolean         // the "shift" is the punch itself (lib/timecard-review-rules shiftFromPunch)
  earlyMin?: number           // minutes clocked before 11 AM on a clean-only day (Hazel's rule)
}
export const SHIFT_LIMITS = { earlyMin: 15, longMin: 30 }
export type ShiftItem = { key: string; trigger: 'early_in' | 'shift_long'; level: number; en: string; es: string; urgent: false; log: string } & { kind: 'early_in' | 'shift_long'; person: string; line: string }

const SHIFT_TZ = 'America/New_York'
const t12 = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: SHIFT_TZ })
const mins = (n: number) => (n >= 90 ? `${(Math.round(n / 6) / 10).toFixed(1)} h` : `${Math.round(n)} min`)

export function shiftAlerts(nowMs: number, people: ShiftPerson[]): ShiftItem[] {
  const names = displayNames(people.map(p => p.name))
  const out: ShiftItem[] = []
  for (const p of people) {
    const who = esc(names[p.name] || p.name)
    const realShift = !!p.shiftStart && !!p.shiftEnd && !p.fromPunch
    const inMs = Date.parse(String(p.firstIn))
    // early
    if (Number.isFinite(inMs)) {
      const before = realShift ? (Date.parse(String(p.shiftStart)) - inMs) / 60000 : 0
      const at11 = Math.max(0, Number(p.earlyMin) || 0)
      const bySched = before >= SHIFT_LIMITS.earlyMin
      const by11 = at11 >= SHIFT_LIMITS.earlyMin
      if (bySched || by11) {
        const parts = [`clocked in ${t12(p.firstIn as string)}`]
        const partsEs = [`marcó entrada ${t12(p.firstIn as string)}`]
        if (bySched) { parts.push(`${mins(before)} before shift`); partsEs.push(`${mins(before)} antes del turno`) }
        if (by11) { parts.push(`${mins(at11)} before cleans could start (11 AM)`); partsEs.push(`${mins(at11)} antes de que pudieran empezar las limpiezas (11 AM)`) }
        const line = parts.join(', ')
        out.push({ key: 'early_in:' + nameKey(p.name), trigger: 'early_in', level: 1, urgent: false, kind: 'early_in', person: p.name, line,
          en: `⏰ ${who}: ${esc(line)}`, es: esc(partsEs.join(', ')), log: `⏰ ${esc(line)}` })
      }
    }
    // running long
    if (p.open && realShift) {
      const past = (nowMs - Date.parse(String(p.shiftEnd))) / 60000
      if (past >= SHIFT_LIMITS.longMin) {
        const line = `still on the clock ${mins(past)} past shift end (${t12(p.shiftEnd as string)})`
        out.push({ key: 'shift_long:' + nameKey(p.name), trigger: 'shift_long', level: 1, urgent: false, kind: 'shift_long', person: p.name, line,
          en: `🕔 ${who}: ${esc(line)}`, es: esc(`sigue marcado ${mins(past)} después del fin del turno (${t12(p.shiftEnd as string)})`), log: `🕔 ${esc(line)}` })
      }
    }
  }
  return out
}
