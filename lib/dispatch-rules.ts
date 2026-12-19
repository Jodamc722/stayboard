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

export function mergeDashV2(raw: any): { on: boolean; kpiToTeam: boolean } {
  const o = raw && typeof raw === 'object' ? raw : {}
  return { on: o.on === true, kpiToTeam: o.kpiToTeam === true }
}
/** Per-cleaner KPI pace (actual vs KPI per person, and the started/finished times behind it) is Jon's only (rule
 *  12-13) until he turns on market_dash_v2.kpiToTeam: owner/admin see it, everyone else gets no actuals at all. */
export function kpiVisible(isAdmin: boolean, cfg: { kpiToTeam: boolean }): boolean { return isAdmin || cfg.kpiToTeam === true }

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
  // Mia 12-17: on-palette only. The special jobs get a sand chip with navy text; the rest a slate outline.
  // Mia 12-18: sentence-case slate words, no chips (the In progress chip is the one navy mark on a card).
  return { label: tag.label, es: tag.es, cls: 'text-[#5E6470]' }
}

/** A task name that only repeats its type ("Strip Unit", "Quality Inspection") adds nothing under the tag (Mia 12-17). */
export function isGenericName(name: string): boolean {
  const w = String(name || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
  const generic = new Set(['strip', 'unit', 'quality', 'inspection', 'deep', 'clean', 'cleaning', 'maintenance', 'preventative', 'preventive', 'task', 'check', 'departure', 'pre', 'arrival', 'walkthrough', 'and', 'the'])
  return w.length > 0 && w.every(x => generic.has(x))
}
/** The estimate printed on a card: the KPI for a departure clean, else an hour (Mia 12-17: "est. 1h"). Only the KPI
 *  counts toward the load bar. */
export const estMinOf = (t: DispatchTask): number => (t.kind === 'departures' ? Number(t.kpiMin) || 0 : 60)

export const DISPATCH_ES: Record<string, string> = {
  'To assign': 'Por asignar', 'Drop here to unassign': 'Suelta aquí para quitar la asignación', 'Move here': 'Mover aquí', 'Cancel': 'Cancelar',
  'Undo': 'Deshacer', 'sent to Breezeway': 'enviado a Breezeway', 'staged, Push to send': 'pendiente, toca Enviar', 'Could not move': 'No se pudo mover', 'Unassign': 'Quitar asignación',
  'Take it off this person?': '¿Quitarla de esta persona?', 'Yes, unassign': 'Sí, quitar', 'Cleans done': 'Limpiezas hechas',
  'Same-day not started': 'Mismo día sin empezar', 'Team load': 'Carga del equipo', 'Arrivals': 'Llegadas', 'Nothing to assign': 'Nada por asignar',
  'Tap a card, then "Move here" on a person.': 'Toca una tarjeta y luego "Mover aquí" en una persona.', 'Drag a card onto a person to assign it, or tap it to edit.': 'Arrastra una tarjeta a una persona para asignarla, o tócala para editarla.', 'on shift': 'en turno', 'VIP': 'VIP',
  'Same-day': 'Mismo día', 'In progress': 'En curso', 'Done': 'Hecha', 'clean': 'limpieza', 'cleans': 'limpiezas', 'done': 'hechas', 'est.': 'est.',
  'Nobody on shift yet': 'Nadie en turno todavía', 'New board (preview)': 'Tablero nuevo (vista previa)', 'Moving…': 'Moviendo…', 'Undone': 'Deshecho',
}
Object.assign(DISPATCH_ES, {
  'Scheduling': 'Programación', 'Ops board': 'Tablero', 'Departure cleans · KPI': 'Limpiezas de salida · KPI', 'Cleans · KPI': 'Limpiezas · KPI', 'Timeline': 'Línea de tiempo',
  'On KPI': 'En KPI', 'Over KPI': 'Sobre KPI', 'About to miss': 'A punto de pasarse', 'Running': 'En curso', 'At risk': 'En riesgo', 'Not started': 'Sin empezar',
  'Over': 'Pasada', 'KPI hours': 'Horas KPI', 'Actual so far': 'Real hasta ahora', 'vs KPI on finished': 'vs KPI en terminadas', 'No departure cleans assigned yet.': 'Aún no hay limpiezas de salida asignadas.',
  'Not started yet': 'Aún sin empezar', 'Nothing started yet.': 'Nada empezado todavía.',
})
export const dispT = (lang: 'en' | 'es') => (s: string) => (lang === 'es' ? DISPATCH_ES[s] || s : s)

// ---- Departure cleans · KPI view and the six tiles (Jon 12-17 1:00 PM ET, artboard 0) ------------------------------
// Same math as Hazel's per-cleaner KPI check-ins (lib/hk-kpi): KPI = the clean's P&L labor $ / $20 an hour (kpiMin),
// actual = Breezeway start -> finish, or start -> now while it runs. A clean is credited to its FIRST assignee, as
// lib/labor-econ credits it. Red only for "About to miss": a running clean past 85% of its KPI.
export const RISK_PCT = 0.85
export type CleanState = 'done' | 'over' | 'running' | 'risk' | 'notStarted'
export type KpiRow = { id: string; unit: string; kpiMin: number; actualMin: number | null; state: CleanState; sameDay: boolean }
export type KpiCleaner = { person: string; kpiMin: number; actualMin: number; finishedDelta: number | null; pill: 'on' | 'over' | 'risk'; rows: KpiRow[] }

const mins = (a?: string | null, b?: string | number | null) => {
  const s = a ? Date.parse(a) : NaN, e = typeof b === 'number' ? b : b ? Date.parse(b) : NaN
  return Number.isFinite(s) && Number.isFinite(e) && e >= s ? Math.round((e - s) / 60000) : null
}

export function cleanRow(t: DispatchTask, nowMs: number): KpiRow {
  const kpi = Number(t.kpiMin) || 0
  if (t.done) {
    const a = mins(t.startedAt, t.finishedAt)
    return { id: t.id, unit: t.unit, kpiMin: kpi, actualMin: a, state: a != null && kpi > 0 && a > kpi ? 'over' : 'done', sameDay: t.sameDay }
  }
  if (t.started || t.startedAt) {
    const a = mins(t.startedAt, nowMs)
    return { id: t.id, unit: t.unit, kpiMin: kpi, actualMin: a, state: a != null && kpi > 0 && a >= kpi * RISK_PCT ? 'risk' : 'running', sameDay: t.sameDay }
  }
  return { id: t.id, unit: t.unit, kpiMin: kpi, actualMin: null, state: 'notStarted', sameDay: t.sameDay }
}

export function kpiByCleaner(tasks: DispatchTask[], market: string, nowMs: number): KpiCleaner[] {
  const by = new Map<string, KpiRow[]>()
  for (const t of tasks) {
    if (t.kind !== 'departures' || !t.assignees.length) continue
    if (market && market !== 'All' && t.market !== market) continue
    const p = t.assignees[0]
    by.set(p, [...(by.get(p) || []), cleanRow(t, nowMs)])
  }
  const rank: Record<CleanState, number> = { risk: 0, running: 1, notStarted: 2, over: 3, done: 4 }
  const out: KpiCleaner[] = []
  for (const [person, rows] of Array.from(by.entries())) {
    const fin = rows.filter(r => (r.state === 'done' || r.state === 'over') && r.actualMin != null && r.kpiMin > 0)
    const finishedDelta = fin.length ? fin.reduce((n, r) => n + (r.actualMin as number) - r.kpiMin, 0) : null
    const pill = rows.some(r => r.state === 'risk') ? 'risk' : finishedDelta != null && finishedDelta > 0 ? 'over' : 'on'
    out.push({ person, kpiMin: rows.reduce((n, r) => n + r.kpiMin, 0), actualMin: rows.reduce((n, r) => n + (r.actualMin || 0), 0), finishedDelta, pill, rows: rows.sort((a, b) => rank[a.state] - rank[b.state] || a.unit.localeCompare(b.unit, 'en', { numeric: true })) })
  }
  return out.sort((a, b) => Number(b.pill === 'risk') - Number(a.pill === 'risk') || Number(b.pill === 'over') - Number(a.pill === 'over') || a.person.localeCompare(b.person))
}

export type Tile = { key: string; en: string; es: string; value: string; pct: number | null; red: boolean; note?: { en: string; es: string }; sub?: { en: string; es: string } }
/** The six tiles. A number we cannot work out yet is '—' with "Not connected yet", never a guess. */
export function kpiTiles(tasks: DispatchTask[], market: string, nowMs: number, extra: { readyPct?: number | null; inspPassPct?: number | null } = {}): Tile[] {
  const ts = tasks.filter(t => !market || market === 'All' || t.market === market)
  const cleans = ts.filter(t => t.kind === 'departures')
  const done = cleans.filter(t => t.done).length
  const toAssign = ts.filter(t => !t.done && !t.assignees.length).length
  const fin = cleans.map(t => cleanRow(t, nowMs)).filter(r => (r.state === 'done' || r.state === 'over') && r.actualMin != null && r.kpiMin > 0)
  const avgA = fin.length ? fin.reduce((n, r) => n + (r.actualMin as number), 0) / fin.length : null
  const avgK = fin.length ? fin.reduce((n, r) => n + r.kpiMin, 0) / fin.length : null
  const within = fin.length ? Math.round((fin.filter(r => (r.actualMin as number) <= r.kpiMin).length / fin.length) * 100) : null
  const nc = { en: 'Not connected yet', es: 'Sin conexión todavía' }
  const pctTile = (key: string, en: string, es: string, v: number | null | undefined): Tile => v == null ? { key, en, es, value: '—', pct: null, red: false, note: nc } : { key, en, es, value: v + '%', pct: v, red: false }
  return [
    { key: 'done', en: 'Cleans done', es: 'Limpiezas hechas', value: `${done}/${cleans.length}`, pct: cleans.length ? Math.round((done / cleans.length) * 100) : null, red: false },
    { key: 'assign', en: 'To assign', es: 'Por asignar', value: String(toAssign), pct: null, red: toAssign > 0 },
    avgA == null || avgK == null
      ? { key: 'hpc', en: 'Hours / clean vs KPI', es: 'Horas / limpieza vs KPI', value: '—', pct: null, red: false, note: { en: 'No finished cleans yet', es: 'Aún no hay limpiezas terminadas' } }
      : { key: 'hpc', en: 'Hours / clean vs KPI', es: 'Horas / limpieza vs KPI', value: `${fmtH(avgA)} / ${fmtH(avgK)}`, pct: Math.min(100, Math.round((avgK / Math.max(avgA, 1)) * 100)), red: false },
    within == null ? { key: 'within', en: 'Within KPI', es: 'Dentro del KPI', value: '—', pct: null, red: false, note: { en: 'No finished cleans yet', es: 'Aún no hay limpiezas terminadas' } } : { key: 'within', en: 'Within KPI', es: 'Dentro del KPI', value: within + '%', pct: within, red: false },
    { ...pctTile('ready', 'Ready by check-in', 'Listas para la llegada', extra.readyPct), sub: { en: '7 days', es: '7 días' } },
    pctTile('insp', 'Inspections passed', 'Inspecciones aprobadas', extra.inspPassPct),
  ]
}

/** Timeline: minutes since 7 AM ET for a stamp, clipped to the 7 AM – 7 PM window. */
export const TL_START = 7 * 60, TL_END = 19 * 60
export function etMinuteOf(iso: string | number): number | null {
  const d = new Date(iso); if (!Number.isFinite(d.getTime())) return null
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d)
  return (Number(p.find(x => x.type === 'hour')?.value) % 24) * 60 + Number(p.find(x => x.type === 'minute')?.value)
}
export function timelineBlocks(tasks: DispatchTask[], person: string, nowMs: number): { id: string; unit: string; left: number; width: number; state: CleanState }[] {
  const span = TL_END - TL_START
  return tasks.filter(t => t.assignees[0] === person && t.kind === 'departures' && t.startedAt).map(t => {
    const s = etMinuteOf(t.startedAt as string), e = etMinuteOf(t.finishedAt || nowMs)
    if (s == null || e == null) return null
    const a = Math.max(TL_START, Math.min(TL_END, s)), b = Math.max(a + 5, Math.min(TL_END, e))
    return { id: t.id, unit: t.unit, left: ((a - TL_START) / span) * 100, width: ((b - a) / span) * 100, state: cleanRow(t, nowMs).state }
  }).filter(Boolean) as any[]
}
