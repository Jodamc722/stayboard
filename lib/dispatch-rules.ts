// THE DISPATCH BOARD (market dashboards spec PR 1, Jon 2026-12-17: "drag cards to cleaners on the ops board ... this
// should be visually awesome ... easy to use"). Pure rules for components/DispatchBoard: the To-assign tray, one
// column per person with a KPI load bar, what a drop does (which endpoint, with what body), and how to undo it.
// Mockup: artboard 3A. Mia's review 12-17: red ONLY for "needs someone now"; departure cleans carry no colour tag;
// done cards fade with ✓; hours over KPI are slate with ▲, not red; every label has its Spanish line.
// Moves change WHO, never the day, so the inspection-date guard (PR 412) is untouched; the never-assign list is
// enforced by both write routes.
import type { CcTask } from './command-center-rules'

export const DASH_V2_KEY = 'market_dash_v2'
export const SHIFT_MIN = 8 * 60

export type RosterPerson = { id: number; name: string; departments?: string[] }
export type DispatchTask = CcTask & { kpiMin?: number | null; assigneeIds?: number[] }
export type LoadState = { tone: 'free' | 'full' | 'over' | 'off' | 'offHolds'; en: string; es: string; pct: number }
export type DispatchColumn = {
  key: string; person: string; rosterId: number | null; market: string; onShift: boolean; shift: string
  tasks: DispatchTask[]; open: number; done: number; cleans: number; openKpiMin: number; load: LoadState
}

export function mergeDashV2(raw: any): { on: boolean } { return { on: !!(raw && typeof raw === 'object' && raw.on === true) } }

const norm = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

/** The roster person behind a Breezeway display name: exact, then first + last word, then a unique first name. */
export function rosterIdFor(roster: RosterPerson[], name: string): number | null {
  const n = norm(name)
  if (!n) return null
  const exact = roster.filter(p => norm(p.name) === n)
  if (exact.length === 1) return exact[0].id
  const w = n.split(' '), fl = w.length > 1 ? w[0] + ' ' + w[w.length - 1] : ''
  if (fl) { const m = roster.filter(p => { const pw = norm(p.name).split(' '); return pw.length > 1 && pw[0] + ' ' + pw[pw.length - 1] === fl }); if (m.length === 1) return m[0].id }
  const first = roster.filter(p => norm(p.name).split(' ')[0] === w[0])
  return w.length === 1 && first.length === 1 ? first[0].id : null
}

export const fmtH = (min: number) => { const h = Math.round(min / 6) / 10; return (Number.isInteger(h) ? String(h) : h.toFixed(1)) + 'h' }
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The load bar: open KPI minutes against an 8-hour shift. Off today and still holding work is the only red. */
export function loadOf(openKpiMin: number, onShift: boolean, open: number, shiftMin = SHIFT_MIN): LoadState {
  const pct = Math.max(0, Math.round((openKpiMin / shiftMin) * 100))
  if (!onShift && open > 0) return { tone: 'offHolds', en: `Off today · holds ${open}`, es: `Libre hoy · tiene ${open}`, pct }
  if (!onShift) return { tone: 'off', en: 'Off today', es: 'Libre hoy', pct: 0 }
  const left = shiftMin - openKpiMin
  if (left < 0) return { tone: 'over', en: `▲ Over by ${fmtH(-left)}`, es: `▲ Pasa por ${fmtH(-left)}`, pct }
  if (left < 30) return { tone: 'full', en: 'Full', es: 'Completo', pct }
  return { tone: 'free', en: `${fmtH(left)} free`, es: `${fmtH(left)} libre`, pct }
}

const ORDER: Record<string, number> = { departures: 0, inspections: 1, strips: 2, maintenance: 3, other: 4 }
const byWork = (a: DispatchTask, b: DispatchTask) =>
  Number(a.done) - Number(b.done) || Number(b.sameDay) - Number(a.sameDay) || (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9) || a.unit.localeCompare(b.unit, 'en', { numeric: true })

export type BoardFilter = { market: string; kind: string }

/** The tray (open tasks with nobody on them) and one column per person, busiest-first, people on shift with nothing
 *  yet included (who is free). A task held by two people shows in both columns and counts its KPI for each. */
export function boardOf(tasks: DispatchTask[], onShift: Record<string, { label: string; market: string }>, roster: RosterPerson[], f: BoardFilter): { tray: DispatchTask[]; columns: DispatchColumn[] } {
  const keep = tasks.filter(t => (f.market === 'All' || !f.market || t.market === f.market) && (f.kind === 'all' || !f.kind || t.kind === f.kind))
  const tray = keep.filter(t => !t.assignees.length && !t.done).sort(byWork)
  const by = new Map<string, DispatchTask[]>()
  for (const t of keep) for (const p of t.assignees) by.set(p, [...(by.get(p) || []), t])
  // People on shift with nothing yet: only when the market filter is All, or when we can tell their market.
  for (const p of Object.keys(onShift)) if (!by.has(p) && (f.market === 'All' || !f.market || onShift[p].market === f.market)) by.set(p, [])
  const cols: DispatchColumn[] = []
  for (const [person, ts] of Array.from(by.entries())) {
    const s = onShift[person]
    const open = ts.filter(t => !t.done)
    const openKpiMin = open.reduce((n, t) => n + (Number(t.kpiMin) || 0), 0)
    const market = s?.market || mode(ts.map(t => t.market))
    cols.push({
      key: 'p:' + person, person, rosterId: rosterIdFor(roster, person), market, onShift: !!s, shift: s?.label || '',
      tasks: ts.slice().sort(byWork), open: open.length, done: ts.length - open.length, cleans: ts.filter(t => t.kind === 'departures').length,
      openKpiMin, load: loadOf(openKpiMin, !!s, open.length),
    })
  }
  cols.sort((a, b) => Number(b.load.tone === 'offHolds') - Number(a.load.tone === 'offHolds') || Number(b.onShift) - Number(a.onShift) || b.open - a.open || a.person.localeCompare(b.person))
  return { tray, columns: cols }
}
function mode(xs: string[]): string {
  const m = new Map<string, number>(); for (const x of xs) if (x) m.set(x, (m.get(x) || 0) + 1)
  let best = '', n = 0; for (const [k, v] of Array.from(m.entries())) if (v > n) { best = k; n = v }
  return best
}

export type Move =
  | { ok: true; kind: 'assign-clean'; url: '/api/schedule/assign'; body: any; undo: { taskId: string; assigneeIds: number[] } }
  | { ok: true; kind: 'reassign'; url: '/api/breezeway/assign'; body: { taskId: string; assigneeIds: number[] }; undo: { taskId: string; assigneeIds: number[] } }
  | { ok: false; reason: string; es: string }

/** What dropping `t` on a person (rosterId) or back on the tray (null) does. `fromRosterId` is the column it left,
 *  so a drag from one person to another swaps that person and keeps any helper on the task. */
export function planMove(t: DispatchTask, toRosterId: number | null, fromRosterId: number | null, date: string): Move {
  if (t.done) return { ok: false, reason: 'Done tasks stay where they are.', es: 'Las tareas terminadas no se mueven.' }
  const prev = (t.assigneeIds || []).filter(n => Number.isFinite(n))
  if (toRosterId == null) {
    if (!prev.length) return { ok: false, reason: 'It is already unassigned.', es: 'Ya está sin asignar.' }
    const left = fromRosterId == null ? [] : prev.filter(n => n !== fromRosterId)
    return { ok: true, kind: 'reassign', url: '/api/breezeway/assign', body: { taskId: t.id, assigneeIds: left }, undo: { taskId: t.id, assigneeIds: prev } }
  }
  if (prev.includes(toRosterId) && (fromRosterId == null || fromRosterId === toRosterId)) return { ok: false, reason: 'Already on this person.', es: 'Ya es de esta persona.' }
  if (!t.assignees.length && !prev.length) {
    // An unassigned departure clean goes through the scheduler's own push (door code and notes written in).
    if (t.kind === 'departures' && t.listingId) return { ok: true, kind: 'assign-clean', url: '/api/schedule/assign', body: { items: [{ listingId: t.listingId, date, taskId: t.id, assigneeIds: [toRosterId] }] }, undo: { taskId: t.id, assigneeIds: [] } }
    return { ok: true, kind: 'reassign', url: '/api/breezeway/assign', body: { taskId: t.id, assigneeIds: [toRosterId] }, undo: { taskId: t.id, assigneeIds: [] } }
  }
  if (t.assignees.length && !prev.length) return { ok: false, reason: 'Could not read who holds it; use the Breezeway task.', es: 'No se pudo leer quién la tiene; usa la tarea en Breezeway.' }
  const next = Array.from(new Set([...prev.filter(n => n !== fromRosterId), toRosterId]))
  return { ok: true, kind: 'reassign', url: '/api/breezeway/assign', body: { taskId: t.id, assigneeIds: next }, undo: { taskId: t.id, assigneeIds: prev } }
}

/** The task as it would look after the move, for the optimistic board. */
export function applyMove(tasks: DispatchTask[], taskId: string, ids: number[], roster: RosterPerson[]): DispatchTask[] {
  const names = ids.map(id => roster.find(p => p.id === id)?.name).filter(Boolean) as string[]
  return tasks.map(t => t.id === taskId ? { ...t, assigneeIds: ids, assignees: names } : t)
}

/** The KPI strip on top. Red counts are the ones that need someone now. */
export function stripOf(tasks: DispatchTask[], columns: DispatchColumn[], arrivals: number | null) {
  const cleans = tasks.filter(t => t.kind === 'departures')
  const onShift = columns.filter(c => c.onShift)
  const cap = onShift.length * SHIFT_MIN, used = onShift.reduce((n, c) => n + c.openKpiMin, 0)
  return {
    cleansDone: cleans.filter(t => t.done).length, cleans: cleans.length,
    toAssign: tasks.filter(t => !t.done && !t.assignees.length).length,
    sameDayOpen: cleans.filter(t => t.sameDay && !t.done && !t.started).length,
    loadPct: cap ? Math.round((used / cap) * 100) : null,
    arrivals,
  }
}

/** Type tag per Mia: the departure clean (the everyday card) gets none; colour only for the special jobs. */
export function quietTag(tag: { key: string; label: string; es: string; cls: string }): { label: string; es: string; cls: string } | null {
  if (tag.key === 'departure') return null
  if (['strip', 'inspection', 'deep', 'maintenance'].includes(tag.key)) return tag
  return { label: tag.label, es: tag.es, cls: 'border border-slate-300 text-slate-600 bg-white' }
}

export const DISPATCH_ES: Record<string, string> = {
  'To assign': 'Por asignar', 'Drop here to unassign': 'Suelta aquí para quitar la asignación', 'Move here': 'Mover aquí', 'Cancel': 'Cancelar',
  'Undo': 'Deshacer', 'sent to Breezeway': 'enviado a Breezeway', 'Could not move': 'No se pudo mover', 'Unassign': 'Quitar asignación',
  'Take it off this person?': '¿Quitarla de esta persona?', 'Yes, unassign': 'Sí, quitar', 'Cleans done': 'Limpiezas hechas',
  'Same-day not started': 'Mismo día sin empezar', 'Team load': 'Carga del equipo', 'Arrivals': 'Llegadas', 'Nothing to assign': 'Nada por asignar',
  'Tap a card, then "Move here" on a person.': 'Toca una tarjeta y luego "Mover aquí" en una persona.', 'on shift': 'en turno', 'VIP': 'VIP',
  'Same-day': 'Mismo día', 'In progress': 'En curso', 'Done': 'Hecha', 'clean': 'limpieza', 'cleans': 'limpiezas', 'done': 'hechas', 'est.': 'est.',
  'Nobody on shift yet': 'Nadie en turno todavía', 'New board (preview)': 'Tablero nuevo (vista previa)', 'Moving…': 'Moviendo…', 'Undone': 'Deshecho',
}
export const dispT = (lang: 'en' | 'es') => (s: string) => (lang === 'es' ? DISPATCH_ES[s] || s : s)
