// ONE-PAGE DESK, PIECE 3: drag a task on the Board (to a person) or on the Schedule week (to a person AND a day).
// Pure rules, no I/O, so they are unit-tested (lib/__tests__/one-page-move.test.mjs). The route is
// app/api/one-page/move; it reads the task from the Breezeway mirror, runs these, then the task guard
// (lib/task-guard) on the day the task would land on, then writes Breezeway.
//
// Jon 12-17: "drag cards on Board AND Schedule tabs (cleaner + day)" and "make it smart": a move may not put a task
// on a day where the guard says it doesn't fit. A departure clean is tied to its checkout, so it never changes day.

export const MOVE_DAYS_AHEAD = 13

export type MoveTask = { id: string; name: string; kind: string; date: string; time?: string | null; done: boolean; started: boolean; listingId: string | null; assigneeIds: number[] }
export type MoveAsk = { date?: string | null; assigneeIds?: number[] | null; time?: string | null }
export type MovePlan =
  | { ok: true; patch: { scheduled_date?: string; assignments?: number[]; scheduled_time?: string }; dateChanged: boolean; peopleChanged: boolean; timeChanged: boolean; undo: { taskId: string; date: string; assigneeIds: number[]; time?: string } }
  | { ok: false; reason: string; es: string }

const YMD = /^\d{4}-\d{2}-\d{2}$/
/** "9:05", "09:05" or "09:05:00" → "09:05"; anything else → '' (no time). */
export function hhmm(v: unknown): string {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(v ?? '').trim())
  if (!m) return ''
  const h = Number(m[1]), mi = Number(m[2])
  return h < 24 && mi < 60 ? String(h).padStart(2, '0') + ':' + m[2] : ''
}
export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x))
const cleanIds = (v: unknown): number[] => Array.from(new Set((Array.isArray(v) ? v : []).map(x => Number(x)).filter(n => Number.isFinite(n) && n > 0))).slice(0, 3)

/** Is this a departure clean (tied to the checkout day)? Same test the boards use: kind 'departures'. */
export const isDepartureClean = (t: { kind: string }) => t.kind === 'departures'

export function planDeskMove(t: MoveTask, ask: MoveAsk, today: string): MovePlan {
  if (t.done) return { ok: false, reason: 'Done tasks stay where they are.', es: 'Las tareas terminadas no se mueven.' }
  const prevIds = cleanIds(t.assigneeIds)
  const wantDate = ask.date == null || ask.date === '' ? t.date : String(ask.date)
  if (!YMD.test(wantDate)) return { ok: false, reason: 'Pick a day.', es: 'Elige un día.' }
  const wantIds = ask.assigneeIds == null ? prevIds : cleanIds(ask.assigneeIds)
  const dateChanged = wantDate !== t.date
  const peopleChanged = !sameSet(prevIds, wantIds)
  const prevTime = hhmm(t.time)
  const wantTime = ask.time == null || ask.time === '' ? prevTime : hhmm(ask.time)
  if (ask.time != null && ask.time !== '' && !wantTime) return { ok: false, reason: 'Pick a time like 10:30.', es: 'Elige una hora como 10:30.' }
  const timeChanged = wantTime !== prevTime
  if (t.done && timeChanged) return { ok: false, reason: 'Done tasks stay where they are.', es: 'Las tareas terminadas no se mueven.' }
  if (!dateChanged && !peopleChanged && !timeChanged) return { ok: false, reason: 'Nothing to change.', es: 'No hay nada que cambiar.' }
  if (dateChanged) {
    if (isDepartureClean(t)) return { ok: false, reason: 'A departure clean stays on its checkout day. Move the person instead.', es: 'La limpieza de salida se queda en el día del checkout. Cambia la persona.' }
    if (t.started) return { ok: false, reason: 'It has started, so it stays on its day.', es: 'Ya empezó, se queda en su día.' }
    if (wantDate < today) return { ok: false, reason: 'Tasks can only move to today or later.', es: 'Solo se puede mover a hoy o después.' }
    if (wantDate > addDays(today, MOVE_DAYS_AHEAD)) return { ok: false, reason: 'Two weeks out at most.', es: 'Dos semanas como máximo.' }
  }
  // Taking everyone off is allowed (back to To assign); Breezeway's own never-assign check still runs in the route.
  const patch: { scheduled_date?: string; assignments?: number[]; scheduled_time?: string } = {}
  if (dateChanged) patch.scheduled_date = wantDate
  if (peopleChanged) patch.assignments = wantIds
  if (timeChanged) patch.scheduled_time = wantTime + ':00'
  return { ok: true, patch, dateChanged, peopleChanged, timeChanged, undo: { taskId: t.id, date: t.date, assigneeIds: prevIds, ...(timeChanged && prevTime ? { time: prevTime } : {}) } }
}

/** What the guard's verdict means for this move. A new day that doesn't fit is refused. A task that already sits on
 *  its day and only changes hands is never refused for the day (it is there already): a block or a check asks first. */
export function guardOutcome(v: { level: 'ok' | 'warn' | 'block'; reason: string } | null, dateChanged: boolean, confirmed: boolean):
  { go: true } | { go: false; status: 409; needsConfirm: boolean; reason: string } {
  if (!v || v.level === 'ok') return { go: true }
  if (v.level === 'block' && dateChanged) return { go: false, status: 409, needsConfirm: false, reason: v.reason }
  if (confirmed) return { go: true }
  return { go: false, status: 409, needsConfirm: true, reason: v.reason }
}

/** Does this move need the guard? Taking everyone off a task on its own day never does (that can only help). */
export function needsGuard(plan: { dateChanged: boolean; patch: { assignments?: number[] } }): boolean {
  // A new time on the same day doesn't change what the day allows; a new day or a new person does.
  return plan.dateChanged || (Array.isArray(plan.patch.assignments) && plan.patch.assignments.length > 0)
}

/** The 7 days of the Schedule week starting at `from`. */
export function weekDays(from: string): string[] { return Array.from({ length: 7 }, (_, i) => addDays(from, i)) }

export type WeekCard = { id: string; unit: string; name: string; kind: string; date: string; time?: string | null; listingId?: string | null; done: boolean; started: boolean; assigneeIds: number[]; assignees: string[]; staged?: boolean; /** KPI minutes of a departure clean (target). */ kpiMin?: number | null }
export type WeekRow = { key: string; personId: number | null; person: string; byDay: Record<string, WeekCard[]>; count: number; readOnly?: boolean }

/** Rows for the Schedule week: "To assign" first, then one row per person holding something that week (by name),
 *  then extra people the user added. A card with two people shows on both rows. */
export function weekRows(cards: WeekCard[], days: string[], extra: { id: number; name: string }[] = []): WeekRow[] {
  const empty = () => Object.fromEntries(days.map(d => [d, [] as WeekCard[]]))
  const tray: WeekRow = { key: 'tray', personId: null, person: 'To assign', byDay: empty(), count: 0 }
  const people = new Map<string, WeekRow>()
  for (const c of cards) {
    if (!days.includes(c.date)) continue
    // Names we can't tie to Breezeway ids: shown on a read-only row so a drag can never drop who holds it.
    if (!c.assigneeIds.length && c.assignees.length) {
      for (const n of c.assignees) {
        const k = 'n:' + n
        if (!people.has(k)) people.set(k, { key: k, personId: null, person: n, byDay: empty(), count: 0, readOnly: true })
        const r = people.get(k)!; r.byDay[c.date].push(c); r.count++
      }
      continue
    }
    if (!c.assigneeIds.length) { tray.byDay[c.date].push(c); tray.count++; continue }
    c.assigneeIds.forEach((id, i) => {
      const k = 'p:' + id
      if (!people.has(k)) people.set(k, { key: k, personId: id, person: c.assignees[i] || 'Person ' + id, byDay: empty(), count: 0 })
      const r = people.get(k)!; r.byDay[c.date].push(c); r.count++
    })
  }
  for (const x of extra) { const k = 'p:' + x.id; if (!people.has(k)) people.set(k, { key: k, personId: x.id, person: x.name, byDay: empty(), count: 0 }) }
  const sortCards = (r: WeekRow) => { for (const d of days) r.byDay[d].sort((a, b) => Number(a.done) - Number(b.done) || a.unit.localeCompare(b.unit)) }
  const rows = [tray, ...Array.from(people.values()).sort((a, b) => a.person.localeCompare(b.person))]
  rows.forEach(sortCards)
  return rows
}

/** The ids after dropping a card that sat on `fromPersonId` onto `toPersonId` (null = To assign). */
export function idsAfterDrop(prev: number[], fromPersonId: number | null, toPersonId: number | null): number[] {
  if (toPersonId == null) return fromPersonId == null ? [] : prev.filter(n => n !== fromPersonId)
  const kept = prev.filter(n => n !== fromPersonId && n !== toPersonId)
  return [...kept, toPersonId].slice(0, 3)
}

/**
 * The guard's "check" as one sentence for the confirm toast (Mia 12-17: no stacked colons). "turn day: done before
 * arrival" → "17 West 305 is a turn day on Sat 12/19 (done before arrival)."; anything else → "Unit on Day (reason)."
 * "today" in the reason means the target day here.
 */
export function guardSentence(unit: string, day: string, reason: string): string {
  const r = String(reason || '').replace(/\btoday\b/g, 'that day').trim()
  const m = /^turn day\s*:?\s*(.*)$/i.exec(r)
  if (m) return `${unit} is a turn day on ${day}` + (m[1] ? ` (${m[1]}).` : '.')
  const i = r.indexOf(':')
  const words = i > 0 ? `${r.slice(0, i).trim()}, ${r.slice(i + 1).trim()}` : r
  return words ? `${unit} on ${day} needs a check (${words}).` : `${unit} on ${day} needs a check.`
}
