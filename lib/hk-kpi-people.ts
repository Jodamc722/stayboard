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

export type Why = { kind: 'long' | 'other' | 'idle' | 'travel'; minutes: number; en: string; es: string }
/** The biggest reason, with its number. null when nothing explains it (no minutes anywhere). */
export function whyOf(p: PersonDay): Why | null {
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
  const taskMin = p.tasks.reduce((a, t) => a + (Number(t.minutes) > 0 ? Number(t.minutes) : 0), 0)
  const idle = p.clockedH * 60 - taskMin - Math.max(0, p.travelMin)
  if (idle > 0) c.push({ kind: 'idle', minutes: Math.round(idle), en: `${Math.round(idle)} min clocked on no task`, es: `${Math.round(idle)} min marcados sin tarea` })
  // (d) travel between buildings
  if (p.travelMin > 0) c.push({ kind: 'travel', minutes: Math.round(p.travelMin), en: `${Math.round(p.travelMin)} min travel between buildings`, es: `${Math.round(p.travelMin)} min de traslado entre edificios` })
  if (!c.length) return null
  return c.sort((a, b) => b.minutes - a.minutes)[0]
}

const dot = (delta: number, t: PersonThresholds) => (delta > t.personRedH ? '🔴' : delta >= t.personAmberH ? '🟠' : '🟢')
const nCleans = (n: number) => `${n} clean${n === 1 ? '' : 's'}`
const nLimp = (n: number) => `${n} limpieza${n === 1 ? '' : 's'}`

/** End of day: every cleaner with cleans or hours, worst first. Why only when over the KPI. */
export function endOfDay(day: string, people: PersonDay[], t0?: Partial<PersonThresholds>): PersonItem[] {
  const t = { ...PERSON_DEFAULTS, ...(t0 || {}) }
  const rows = people.filter(p => p.clockedH > 0 || p.cleans > 0)
  const names = displayNames(rows.map(p => p.name))
  return rows.map(p => {
    const delta = r1(p.clockedH) - r1(p.kpiH)
    const w = delta > 0 ? whyOf(p) : null
    const nm = esc(names[p.name])
    const body = `${h1(p.clockedH)} h clocked vs ${h1(p.kpiH)} h KPI (${nCleans(p.cleans)}), ${signed(delta)} h${w ? `. Why: ${w.en}` : ''}`
    return { key: `pp:eod:${nameKey(p.name)}:${day}`, trigger: 'person' as const, level: 1, urgent: false as const, delta,
      en: `${dot(delta, t)} ${nm}: ${body}`,
      es: `${h1(p.clockedH)} h marcadas vs ${h1(p.kpiH)} h KPI (${nLimp(p.cleans)}), ${signed(delta)} h${w ? `. Por qué: ${w.es}` : ''}`,
      log: `${dot(delta, t)} ${body}` }
  }).sort((a, b) => b.delta - a.delta)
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
    const w = whyOf(p)
    const nm = esc(names[p.name]), done = Math.max(0, Number(p.cleansDone) || 0)
    const body = `on pace for ${h1(projected)} h vs ${h1(p.kpiH)} h KPI (${done} of ${nCleans(p.cleans)} done, ${h1(p.clockedH)} h clocked so far), ${signed(delta)} h${w ? `. Why: ${w.en}` : ''}`
    out.push({ key: `pp:pace:${nameKey(p.name)}:${day}`, trigger: 'pace', level: 1, urgent: false, delta,
      en: `${dot(delta, t)} ${nm}: ${body}`,
      es: `va para ${h1(projected)} h vs ${h1(p.kpiH)} h KPI (${done} de ${nLimp(p.cleans)} hechas), ${signed(delta)} h${w ? `. Por qué: ${w.es}` : ''}`,
      log: `${dot(delta, t)} ${body}` })
  }
  return out.sort((a, b) => b.delta - a.delta)
}

/** Is now (ET minutes) one of the intraday person checks? Slots are 30 min wide (the cron runs at :03 and :33). */
export const inPersonCheck = (nowMin: number, t0?: Partial<PersonThresholds>) =>
  ({ ...PERSON_DEFAULTS, ...(t0 || {}) }).personChecks.some(m => nowMin >= m && nowMin < m + 30)

/** Which post a person belongs in: Miami, or Broward (North and Palm Beach ride with Broward). Unknown → null. */
export function personMarket(area: string, taskMarkets: string[] = []): 'Miami' | 'Broward' | null {
  const a = String(area || '').toLowerCase()
  if (/miami/.test(a)) return 'Miami'
  if (/broward|north|palm|lauderdale|pompano|hollywood/.test(a)) return 'Broward'
  const n: Record<string, number> = {}
  for (const m of taskMarkets) { const k = /miami/i.test(m) ? 'Miami' : /broward|north|palm/i.test(m) ? 'Broward' : ''; if (k) n[k] = (n[k] || 0) + 1 }
  const best = Object.keys(n).sort((x, y) => n[y] - n[x])[0]
  return (best as any) || null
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
export function otherStaff(day: string, staff: StaffDay[]): PersonItem[] {
  const rows = staff.filter(s => s.clockedH > 0 || s.tasks.length > 0)
  if (!rows.length) return []
  const names = displayNames(rows.map(s => s.name))
  const item = (key: string, en: string, es: string, log: string): PersonItem => ({ key, trigger: 'person', level: 1, urgent: false, delta: 0, en, es, log })
  const out: PersonItem[] = [item(`pp:staffhead:${day}`, '*Other staff (no KPI)*', '', 'Other staff (no KPI)')]
  const groupOf = (d: string) => STAFF_GROUPS.findIndex(g => g.match.test(String(d || '').toLowerCase()))
  const calc = rows.map(s => {
    const taskMin = s.tasks.reduce((a, x) => a + (Number(x.minutes) > 0 ? Number(x.minutes) : 0), 0)
    const idle = Math.max(0, s.clockedH * 60 - taskMin - Math.max(0, s.travelMin))
    const g = groupOf(s.dept)
    return { s, g, taskMin, idle: g === 0 || s.outside ? -1 : idle }
  }).sort((a, b) => a.g - b.g || b.idle - a.idle || b.s.clockedH - a.s.clockedH)
  let maintSeen = false
  for (const { s, g, taskMin, idle } of calc) {
    const grp = STAFF_GROUPS[g]
    const n = s.tasks.length, ts = `${n} task${n === 1 ? '' : 's'}`, tsEs = `${n} tarea${n === 1 ? '' : 's'}`
    let body: string, bodyEs: string
    if (g === 0) {
      maintSeen = true
      const by: Record<string, number> = {}
      for (const x of s.tasks) { const k = maintType(x.title || ''); by[k] = (by[k] || 0) + 1 }
      const mix = ['S', 'G', 'R', 'C', 'planned', 'other'].filter(k => by[k]).map(k => `${k} ${by[k]}`).join(' · ')
      body = `${h1(s.clockedH)} h clocked · ${ts}${mix ? ` (${mix})` : ''}`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs}${mix ? ` (${mix})` : ''}`
    } else if (s.outside) {
      body = `${h1(s.clockedH)} h clocked · ${ts} (${h1(taskMin / 60)} h on tasks) · works mostly outside Breezeway`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs} (${h1(taskMin / 60)} h en tareas) · trabaja mayormente fuera de Breezeway`
    } else {
      body = `${h1(s.clockedH)} h clocked · ${ts} (${h1(taskMin / 60)} h on tasks) · ${h1(idle / 60)} h on no task · travel ${Math.round(Math.max(0, s.travelMin))} min`
      bodyEs = `${h1(s.clockedH)} h marcadas · ${tsEs} (${h1(taskMin / 60)} h en tareas) · ${h1(idle / 60)} h sin tarea · traslado ${Math.round(Math.max(0, s.travelMin))} min`
    }
    out.push(item(`pp:staff:${nameKey(s.name)}:${day}`, `${esc(names[s.name])} (${grp.label}): ${body}`, `${bodyEs} (${grp.es})`, `(${grp.label}): ${body}`))
    const next = calc[calc.indexOf(calc.find(c => c.s === s)!) + 1]
    if (g === 0 && maintSeen && (!next || next.g !== 0)) out.push(item(`pp:maintnote:${day}`, '_Breezeway time is under-logged for maintenance_', '_El tiempo en Breezeway de mantenimiento está sub-registrado_', 'maintenance note'))
  }
  return out
}
