// OPS DESK ROUND 2 (Jon 2026-12-21 15:26Z: "still needs a radical revamp, it's really really bad"). Owner preview /ops only.
// Build list ops-desk-audit/2026-12-21/build-list-round2.md, mock board 4 "Round 2". Pure rules, no I/O (tests in node).
//
// Today = schedule each cleaner to their KPI hours: suggested moves first, then one row per cleaner (their day as chips,
// "X of 8" KPI hours + other work), with a field-brief rail. KPI hours come only from DEPARTURE cleans: strips, deep cleans,
// inspections and the rest are "other" (a strip is not a departure, so nothing counts twice).
import { atRisk, layLane, durOf, isInspection, toMin, clock, type V3Task, type V3Stay } from './ops-v3-rules'

export const isKpiClean = (k: string) => k === 'departures'
const first = (n: string) => n.split(/\s+/)[0]
const h1 = (min: number) => Math.round(min / 6) / 10

/** Chip look (Mia, build list): To clean = dashed slate; Clean = navy outline; Inspected = solid navy ✓; Guest at risk = red
 *  outline (only when it can't finish before check-in or nobody holds it); other task = grey fill; started = sand. */
export type ChipLook = 'toClean' | 'started' | 'clean' | 'inspected' | 'atRisk' | 'other'
export type R2Chip = { taskId: string; label: string; look: ChipLook; kpi: boolean; hours: number | null; guestIn: number | null; done: boolean; title: string }
export type R2Row = { person: string; building: string; chips: R2Chip[]; kpiMin: number; otherMin: number; room: number }

/** The look of one task's chip. A departure is Inspected once that unit's inspection is done. */
export function chipLook(t: V3Task, unitTasks: V3Task[], s: V3Stay | undefined, nowMin: number): ChipLook {
  if (!isKpiClean(t.kind)) return 'other'
  if (t.done) { const insp = unitTasks.filter(x => isInspection(x.kind)); return insp.length && insp.every(x => x.done) ? 'inspected' : 'clean' }
  if (t.started) return 'started'
  return isKpiClean(t.kind) && atRisk([t], s, nowMin) ? 'atRisk' : 'toClean'
}

/** What a chip says: a departure its unit ("17 West 405"); a strip or deep clean "Strip 405"-style with the unit; anything
 *  else the task's own short name ("Garage water check"), since the unit alone doesn't say what the job is. */
export function chipLabel(t: V3Task & { guestReported?: boolean }, label: (t: V3Task) => string): string {
  if (isKpiClean(t.kind)) return label(t)
  const lab = (x: V3Task) => label(x).replace(/[\s:;,\-–]+$/, '')
  if (t.kind === 'strips') return 'Strip · ' + lab(t)
  if (t.kind === 'deep') return 'Deep · ' + lab(t)
  // Mia 12-21: short task type + unit; the full text is for the edit sheet (title on hover).
  if (isInspection(t.kind)) return 'Inspect · ' + lab(t)
  if (t.kind === 'maintenance' || t.guestReported || /^(guest|field)\s+reported/i.test(t.name)) return 'Fix · ' + lab(t)
  const n = shortTask(t.name)
  return cutWord(n, 26)
}
const shortTask = (name: string) => String(name || '').replace(/^(guest|field)\s+reported\s*(\/\s*glitch)?\s*(priority)?\s*[-–:/]?\s*/i, '').replace(/\s*checklist$/i, '').replace(/[:\s]+$/, '').trim() || 'Task'

/** Field brief names (Mia 12-21): plain words, not Breezeway titles. "Inspección de Llegada de HK || Arrival Inspection HK"
 *  → "Arrival inspection"; "DBPR State Inspection - meet inspector 9 AM - Elser 4708" → "DBPR state inspection · 9 AM";
 *  a guest request loses its "Guest Reported / Glitch -" prefix. The unit is shown next to it by the caller. */
export function briefName(name: string): string {
  const n = String(name || '')
  const at = /\b(\d{1,2}(?::\d{2})?\s?(?:AM|PM))\b/i.exec(n)?.[1]?.toUpperCase().replace(/\s?(AM|PM)/, ' $1')
  const kind = /dbpr|state inspection/i.test(n) ? 'DBPR state inspection' : /pre-?arrival/i.test(n) ? 'Pre-arrival inspection' : /arrival inspection|inspecci[oó]n de llegada/i.test(n) ? 'Arrival inspection'
    : /quality inspection/i.test(n) ? 'Quality inspection' : /audit/i.test(n) ? 'HK audit' : /unit check/i.test(n) ? 'Unit check' : /inspection/i.test(n) ? 'Inspection' : null
  if (kind) return kind + (at ? ' · ' + at : '')
  const s = shortTask(n.replace(/^\[moved[^\]]*\]\s*/i, ''))
  return s.length > 60 ? s.slice(0, 59).trimEnd() + '…' : s
}

/** Cut at a word boundary, no dangling colon or dash (Mia 12-21: "Water Check:", "put fresh t…"). */
export function cutWord(n: string, max: number): string {
  const clean = (x: string) => x.replace(/[\s:;,\-–·]+$/, '')
  const t = clean(String(n || '').trim())
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1), sp = cut.lastIndexOf(' ')
  return clean(sp > max * 0.5 ? cut.slice(0, sp) : cut) + '…'
}

/** Guest request line (Mia 12-21): sentence case unless the text is shouting an acronym, no trailing period. */
export function sentence(t: string): string {
  let s = String(t || '').trim().replace(/[.\s]+$/, '')
  const words = s.split(/\s+/)
  const caps = words.filter(w => /^[A-Z][a-z]/.test(w)).length
  if (words.length > 2 && caps >= Math.ceil(words.length * 0.6)) s = words.map((w, i) => (i && /^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w)).join(' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const letters = (x: string) => x.toLowerCase().replace(/&|\band\b/g, '').replace(/[^a-z0-9]/g, '')
/** "Trash & Common Area · Trash Common Area" says the same thing twice: show it once. */
export function requestLine(name: string, unit: string): string {
  const n = sentence(name)
  return letters(n) && letters(n) === letters(unit) ? unit : n + ' · ' + unit
}

/** Most of a person's tasks are in this building (one building per cleaner). */
export function homeBuilding(tasks: V3Task[]): string {
  const n = new Map<string, number>(); for (const t of tasks) n.set(t.building, (n.get(t.building) || 0) + 1)
  return Array.from(n.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || ''
}

/** One row per person on shift: their day in time order (layLane), KPI minutes (departures they lead; a shared clean is split),
 *  other minutes, and the room left in the shift. Rows sort by building, then name. */
export function cleanerRows(tasks: (V3Task & { guestReported?: boolean })[], stays: Record<string, V3Stay>, people: string[], nowMin: number, shiftMin: number, label: (t: V3Task) => string): R2Row[] {
  const byUnit = new Map<string, V3Task[]>(); for (const t of tasks) { const k = t.listingId || t.unit; byUnit.set(k, [...(byUnit.get(k) || []), t]) }
  return people.map(p => {
    const mine = tasks.filter(t => t.assignees.includes(p))
    const share = (t: V3Task) => durOf(t) / Math.max(1, t.assignees.length)
    const kpiMin = Math.round(mine.filter(t => isKpiClean(t.kind)).reduce((a, t) => a + share(t), 0))
    const otherMin = Math.round(mine.filter(t => !isKpiClean(t.kind)).reduce((a, t) => a + share(t), 0))
    const chips = layLane(mine, stays, nowMin).map(b => {
      const t = b.task as V3Task & { guestReported?: boolean }, s = t.listingId ? stays[t.listingId] : undefined
      return { taskId: t.id, label: chipLabel(t, label), look: chipLook(t, byUnit.get(t.listingId || t.unit) || [], s, nowMin), kpi: isKpiClean(t.kind),
        hours: isKpiClean(t.kind) || t.kind === 'deep' ? h1(durOf(t)) : null, guestIn: isKpiClean(t.kind) ? toMin(s?.in) : null, done: t.done, title: `${t.name} · ${label(t)}` }
    })
    return { person: p, building: homeBuilding(mine), chips, kpiMin, otherMin, room: Math.max(0, shiftMin - kpiMin - otherMin) }
  }).sort((a, b) => (a.building || '~').localeCompare(b.building || '~', undefined, { numeric: true }) || a.person.localeCompare(b.person))
}

/** SUGGESTED MOVES (the focal point). 1) Departures nobody holds, same-day turns first in check-in order: give each to someone
 *  in the same building with room, else the person with the most room. 2) A cleaner booked past their shift: move their last
 *  departure not started to someone in the same building with room. At most `max`; a task already staged is skipped. */
export type R2Move = { taskId: string; unit: string; hours: number; to: string; from: string | null; why: string; turn: boolean }
export function suggestMoves(tasks: V3Task[], stays: Record<string, V3Stay>, rows: R2Row[], shiftMin: number, label: (t: V3Task) => string, skip: Set<string> = new Set(), max = 4): R2Move[] {
  const room = new Map(rows.map(r => [r.person, r.room]))
  const bld = new Map(rows.map(r => [r.person, r.building]))
  const out: R2Move[] = []
  const arrive = (t: V3Task) => toMin(t.listingId ? stays[t.listingId]?.in : null)
  const pick = (t: V3Task, not: string | null) => {
    const need = durOf(t)
    const c = rows.map(r => r.person).filter(p => p !== not && !t.assignees.includes(p) && (room.get(p) || 0) >= need)
    c.sort((a, b) => Number(bld.get(b) === t.building) - Number(bld.get(a) === t.building) || (room.get(b) || 0) - (room.get(a) || 0) || a.localeCompare(b))
    return c[0] || null
  }
  const take = (t: V3Task, to: string, from: string | null, why: string) => {
    room.set(to, (room.get(to) || 0) - durOf(t)); if (from) room.set(from, (room.get(from) || 0) + durOf(t))
    out.push({ taskId: t.id, unit: label(t), hours: h1(durOf(t)), to, from, why, turn: arrive(t) != null })
  }
  const open = tasks.filter(t => isKpiClean(t.kind) && !t.done && !t.started && !t.assignees.length && !skip.has(t.id))
    .sort((a, b) => (arrive(a) ?? 9999) - (arrive(b) ?? 9999) || a.unit.localeCompare(b.unit, undefined, { numeric: true }))
  for (const t of open) {
    if (out.length >= max) break
    const to = pick(t, null); if (!to) continue
    const a = arrive(t), same = bld.get(to) === t.building
    take(t, to, null, `Nobody has it${a != null ? `; guest in ${clock(a)}` : ''}. ${first(to)} ${same ? `is in ${t.building}` : 'has the most room'} with ${h1(room.get(to)! + durOf(t))} h open.`)
  }
  for (const r of rows) {
    if (out.length >= max) break
    if (r.kpiMin + r.otherMin <= shiftMin) continue
    const last = tasks.filter(t => isKpiClean(t.kind) && t.assignees[0] === r.person && !t.done && !t.started && !skip.has(t.id) && !out.some(m => m.taskId === t.id))
      .sort((a, b) => (arrive(b) ?? 9999) - (arrive(a) ?? 9999))[0]
    if (!last) continue
    const to = pick(last, r.person); if (!to || bld.get(to) !== last.building) continue
    take(last, to, r.person, `${first(r.person)} is booked ${h1(r.kpiMin + r.otherMin)} h of ${h1(shiftMin)}. ${first(to)} is in ${last.building} with ${h1(room.get(to)! + durOf(last))} h open.`)
  }
  return out
}

/** KPI strip. Booked = KPI minutes of everyone on shift, other = their other work, capacity = people × shift. */
export type R2Strip = { kpiMin: number; otherMin: number; capMin: number; pctOnKpi: number | null; turns: number; turnsHeld: number; withRoom: { person: string; h: number }[] }
export function kpiStrip(rows: R2Row[], tasks: V3Task[], stays: Record<string, V3Stay>, shiftMin: number): R2Strip {
  const kpiMin = rows.reduce((a, r) => a + r.kpiMin, 0), otherMin = rows.reduce((a, r) => a + r.otherMin, 0), capMin = rows.length * shiftMin
  const turns = tasks.filter(t => isKpiClean(t.kind) && t.listingId && stays[t.listingId]?.in)
  return { kpiMin, otherMin, capMin, pctOnKpi: capMin ? Math.round((100 * kpiMin) / capMin) : null, turns: turns.length, turnsHeld: turns.filter(t => t.assignees.length).length,
    withRoom: rows.filter(r => r.room >= 60).map(r => ({ person: r.person, h: h1(r.room) })).sort((a, b) => b.h - a.h) }
}

/** FIELD BRIEF · Today. Check-ins (units in scope with a guest arriving), same-day turns, the first guest; inspections (each with
 *  the unit's check-in, nobody-holds first); guest requests (Customer Care made the task, still open). */
export type R2Insp = { taskId: string; unit: string; name: string; who: string[]; guestIn: number | null; done: boolean }
export type R2Brief = { checkIns: number; turns: number; firstIn: number | null; insp: R2Insp[]; requests: { taskId: string; unit: string; name: string; line: string; who: string[]; started: boolean }[] }
export function briefToday(tasks: (V3Task & { guestReported?: boolean })[], stays: Record<string, V3Stay>, label: (t: V3Task) => string): R2Brief {
  const ins = Object.values(stays).map(s => toMin(s.in)).filter((x): x is number => x != null)
  const turns = new Set(tasks.filter(t => isKpiClean(t.kind) && t.listingId && stays[t.listingId]?.in).map(t => t.listingId))
  const insp = tasks.filter(t => isInspection(t.kind)).map(t => ({ taskId: t.id, unit: label(t), name: briefName(t.name), who: t.assignees, guestIn: toMin(t.listingId ? stays[t.listingId]?.in : null), done: t.done }))
    .sort((a, b) => Number(a.done) - Number(b.done) || Number(a.who.length > 0) - Number(b.who.length > 0) || (a.guestIn ?? 9999) - (b.guestIn ?? 9999))
  const requests = tasks.filter(t => t.guestReported && !t.done).map(t => ({ taskId: t.id, unit: label(t), name: briefName(t.name), line: requestLine(briefName(t.name), label(t)), who: t.assignees, started: t.started }))
    .sort((a, b) => Number(a.started) - Number(b.started))
  return { checkIns: ins.length, turns: turns.size, firstIn: ins.length ? Math.min(...ins) : null, insp, requests }
}

/** Who should take an inspection nobody holds: the person already holding the most inspections that day (the inspector), ties
 *  by name; null when nobody inspects that day. */
export function inspectorFor(tasks: V3Task[]): string | null {
  const n = new Map<string, number>()
  for (const t of tasks) if (isInspection(t.kind)) for (const p of t.assignees) n.set(p, (n.get(p) || 0) + 1)
  return Array.from(n.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null
}

/** "Labor vs KPI · this week" from the desk dashboard's "Clocked vs KPI hours" tile ("84 h / 81 h") → 104 (%). Null when the
 *  tile is missing or has no KPI hours. Shown navy bold, never red (build list). */
export function laborPct(value: string | null | undefined): number | null {
  const m = /([\d.]+)\s*h\s*\/\s*([\d.]+)\s*h/.exec(String(value || ''))
  if (!m) return null
  const c = Number(m[1]), e = Number(m[2])
  return e > 0 && Number.isFinite(c) ? Math.round((100 * c) / e) : null
}

const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Owner arrival prep (build list 3): the unit check + inspection go the day before the owner arrives, never before today. */
export function ownerPrepDay(checkIn: string, today: string): string { const d = addDays(checkIn, -1); return d < today ? today : d }
/** A new unit's onboarding clean: two days before its live date (never before today); no date = tomorrow. */
export function onboardCleanDay(liveDate: string | null, today: string): string { if (!liveDate) return addDays(today, 1); const d = addDays(liveDate, -2); return d < today ? today : d }
/** "Sat", "Dec 27" (more than six days out). */
export function dayWord(ymd: string, today: string): string {
  const d = new Date(ymd + 'T12:00:00Z'), diff = Math.round((d.getTime() - new Date(today + 'T12:00:00Z').getTime()) / 86400000)
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  return d.toLocaleDateString('en-US', diff > 0 && diff < 7 ? { weekday: 'short', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// ---- Routines this week (round 2, piece C) ----
/** Monday-to-Sunday week holding the day. */
export function weekOf(ymd: string): string[] {
  const d = new Date(ymd + 'T12:00:00Z'), dow = (d.getUTCDay() + 6) % 7
  const mon = addDays(ymd, -dow)
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i))
}
/** The Upkeep row fields the grid reads (/api/upkeep programs[].rows). */
export type RoutineIn = { id: string; listingId: string; unit: string; building: string; state: string; dueOn: string; daysOver: number; dept: string; label: string; minutes: number
  task: { id: string; date: string } | null; plan?: { date: string; person: string } | null }
export type Routine = { key: string; label: string; unit: string; building: string; listingId: string; dept: string; dueOn: string; daysLate: number
  person: string | null; booked: string | null; suggest: string | null }
/** One grid row per routine due by the end of the week (late first, then by due day). Booked ones sit on their task's day
 *  ("Locked · in Breezeway"). The rest get a suggested day: Upkeep's own smart pick (someone of the trade is already there)
 *  when it falls this week from today on, else the LIGHTEST day this week (fewest routines already placed), earliest on a tie,
 *  never before today. At most `max` rows. */
export function routinePlan(rows: RoutineIn[], week: string[], today: string, max = 30): { list: Routine[]; more: number } {
  const end = week[6], open = week.filter(d => d >= today)
  const due = rows.filter(r => r.listingId && (r.state === 'late' || r.state === 'soon' || r.state === 'booked') && r.dueOn <= end && (r.state !== 'booked' || (r.task && week.includes(r.task.date))))
    .sort((a, b) => b.daysOver - a.daysOver || a.dueOn.localeCompare(b.dueOn) || a.unit.localeCompare(b.unit, undefined, { numeric: true }))
  const load = new Map<string, number>(week.map(d => [d, 0]))
  const out: Routine[] = []
  for (const r of due.slice(0, max)) {
    const booked = r.state === 'booked' && r.task ? r.task.date : null
    let suggest: string | null = null
    if (!booked && open.length) {
      const smart = r.plan?.date && open.includes(r.plan.date) ? r.plan.date : null
      suggest = smart || open.slice().sort((a, b) => (load.get(a) || 0) - (load.get(b) || 0) || a.localeCompare(b))[0]
    }
    const day = booked || suggest; if (day) load.set(day, (load.get(day) || 0) + 1)
    out.push({ key: r.id, label: r.label, unit: r.unit, building: r.building, listingId: r.listingId, dept: r.dept, dueOn: r.dueOn, daysLate: Math.max(0, r.daysOver),
      person: r.plan?.person || null, booked, suggest })
  }
  return { list: out, more: Math.max(0, due.length - max) }
}
/** Breezeway department for a routine's create (/api/ops-v3/add takes housekeeping | inspection | maintenance). */
export const routineDept = (d: string) => (/housekeep|clean/i.test(d) ? 'housekeeping' : /inspect/i.test(d) ? 'inspection' : 'maintenance')
