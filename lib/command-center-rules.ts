// THE OPS COMMAND CENTER — rules (pure; lib/__tests__/command-center.test.mjs). Data: app/api/command-center. Page: /command.
//
// Jon, 2026-12-17: "revamp the ops board to look like an operation command center for the day … super clean, and easy
// for team to interact with our agents to schedule and assign tasks and see it. All AI created tasks should be a
// different color." · "That should live in the ops board as the home page with the different tabs broken out. And you
// should be able to select by team, by tasks, by market … pull from Breezeway … communicate with all the different
// pages." · "make sure we can select dates. This should show full market, and then be able to adjust per market."
// · "They should also be able to change board to Spanish if need to."
//
// One day, every Breezeway task, laid out BY PERSON. Each task is one of three colours: made by the team, made by AI
// (an automation or an agent: lib/task-automations sources in task_creations), or needs a person now (unassigned,
// or held by someone not on shift today). Filters: date, market, person, task type.

/** Slack rooms → market, for a Slack item with no unit we can place (the routing groups' housekeeping/maintenance rooms). */
export const CC_CHANNEL_MARKET: Record<string, string> = {
  C09PGAX5ARL: 'Miami', C09T9T65VGU: 'Miami', C094TA92QGM: 'Miami', C04BE7CL90W: 'Broward', C02S24UE1EZ: 'Broward', C08HW9XBZ8U: 'North',
}

export type CcKind = 'departures' | 'inspections' | 'strips' | 'maintenance' | 'other'
export type CcTask = {
  id: string; name: string; kind: CcKind; unit: string; building: string; market: string; listingId: string | null
  assignees: string[]; status: string; done: boolean; started: boolean; sameDay: boolean; ai: boolean; aiSource: string | null
  offShift: string[]; reportUrl: string | null
  /** Made by Customer Care (a guest-reported issue). */
  guestReported?: boolean
  /** Moved to this day by a guest's extension (lib/extension-moves): the day it was on before. */
  movedFrom?: string | null
  /** Breezeway ids of the assignees, same order as `assignees` (empty when the mirror lacked an id). */
  assigneeIds?: number[]
  /** KPI minutes for a departure clean (lib/clean-rates priceClean); null when unknown. */
  kpiMin?: number | null
  /** Breezeway start / finish stamps (ISO), for actual minutes against KPI. */
  startedAt?: string | null
  finishedAt?: string | null
  /** The newest team NOTE on the Breezeway task (lib/one-page-today-rules noteOf; codes masked). */
  note?: string
  /** A "... multiple items" guest task's short name: "Guest request · Towels and 2 more" (lib/ops-today-rules multiName; codes
   *  masked). Only /ops shows it (Mia 12-21); /plan keeps `name`. */
  shortName?: string
}
export type CcLane = { person: string; market: string; onShift: boolean; shift: string; tasks: CcTask[]; flag: string }
export type CcFilter = { market: string; person: string; kind: string }

/** task_creations sources a person did not type: automations and agents. 'unknown' is the Add-a-task sheet (a person). */
export function isAiSource(source: string | null | undefined): boolean {
  const s = String(source || '').trim().toLowerCase()
  return !!s && s !== 'unknown' && s !== 'manual' && s !== 'add-task'
}
export const AI_SOURCE_LABEL: Record<string, string> = {
  'insp-prearrival': 'Pre-arrival check (automatic)', 'insp-low-review': 'Low-review check (automatic)', 'insp-training': 'Training walk (automatic)',
  'insp-deep-clean': 'Deep-clean check (automatic)', 'site-programs': 'Building program (automatic)', 'pm-recurrence': 'Preventive maintenance (automatic)',
  'agent-ops': 'Made by an agent', 'suggestion-add': 'Suggested by AI', 'dbpr': 'License check (automatic)', 'schedule-prompt': 'Ask the scheduler',
}

/** Lanes: one per person holding a task (a task with two people is in both lanes), unassigned first, then busiest. */
export function lanesOf(tasks: CcTask[], onShift: Record<string, { label: string; market: string }>, f: CcFilter): CcLane[] {
  const keep = tasks.filter(t => (f.market === 'All' || !f.market || t.market === f.market) && (f.kind === 'all' || !f.kind || t.kind === f.kind))
  const by = new Map<string, CcTask[]>()
  for (const t of keep) {
    const who = t.assignees.length ? t.assignees : ['Unassigned']
    for (const w of who) { const a = by.get(w) || []; a.push(t); by.set(w, a) }
  }
  const lanes: CcLane[] = []
  for (const [person, ts] of Array.from(by.entries())) {
    if (f.person && f.person !== 'all' && person !== f.person) continue
    const s = onShift[person]
    const unassigned = person === 'Unassigned'
    const open = ts.filter(t => !t.done).length
    const flag = unassigned ? (open ? open + ' with nobody on them' : '') : !s && open ? 'Off today, still holds ' + open : ''
    const mk = s?.market || mostCommon(ts.map(t => t.market)) || ''
    lanes.push({ person, market: mk, onShift: !!s, shift: s?.label || '', tasks: ts.sort(taskOrder), flag })
  }
  return lanes.sort((a, b) => (a.person === 'Unassigned' ? -1 : b.person === 'Unassigned' ? 1 : 0) || (b.flag ? 1 : 0) - (a.flag ? 1 : 0) || b.tasks.length - a.tasks.length || a.person.localeCompare(b.person))
}
function mostCommon(xs: string[]): string {
  const m = new Map<string, number>(); for (const x of xs) if (x) m.set(x, (m.get(x) || 0) + 1)
  let best = '', n = 0; for (const [k, v] of Array.from(m.entries())) if (v > n) { best = k; n = v }
  return best
}
const KIND_ORDER: Record<CcKind, number> = { departures: 0, inspections: 1, strips: 2, maintenance: 3, other: 4 }
function taskOrder(a: CcTask, b: CcTask): number {
  return Number(a.done) - Number(b.done) || Number(b.sameDay) - Number(a.sameDay) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.unit.localeCompare(b.unit)
}

/** The three colours. */
export type CcTone = 'team' | 'ai' | 'now' | 'done'
export function toneOf(t: CcTask): CcTone {
  if (t.done) return 'done'
  if (!t.assignees.length || (t.offShift.length && t.offShift.length === t.assignees.length)) return 'now'
  return t.ai ? 'ai' : 'team'
}

/** The four numbers at the top, for the filtered day. */
export function numbersOf(tasks: CcTask[]): { cleansDone: number; cleans: number; sameDayOpen: number; offShift: number; unassigned: number; aiMade: number } {
  const cleans = tasks.filter(t => t.kind === 'departures')
  return {
    cleansDone: cleans.filter(t => t.done).length, cleans: cleans.length,
    sameDayOpen: cleans.filter(t => t.sameDay && !t.done && !t.started).length,
    offShift: tasks.filter(t => !t.done && t.assignees.length && t.offShift.length === t.assignees.length).length,
    unassigned: tasks.filter(t => !t.done && !t.assignees.length).length,
    aiMade: tasks.filter(t => t.ai).length,
  }
}

// ── English / Español for the board's own words (people, units and task names stay as written) ──────────────────
export const CC_ES: Record<string, string> = {
  'Ops command center': 'Centro de operaciones', 'All markets': 'Todos los mercados', 'All people': 'Todo el equipo', 'All tasks': 'Todas las tareas',
  'Cleans': 'Limpiezas', 'Inspections': 'Inspecciones', 'Strips': 'Desmontes', 'Maintenance': 'Mantenimiento', 'Other': 'Otras',
  'Cleans done': 'Limpiezas hechas', 'same-day turns not started': 'cambios del mismo día sin empezar', 'Held by people who are off': 'En manos de personas libres hoy',
  'With nobody on them': 'Sin nadie asignado', 'Made by AI today': 'Creadas por IA hoy', 'The day, by person': 'El día, por persona',
  'Made by the team': 'Hecha por el equipo', 'Made or suggested by AI': 'Hecha o sugerida por IA', 'Needs a person now': 'Necesita a alguien ya', 'Done': 'Hecha',
  'Unassigned': 'Sin asignar', 'Off today, still holds': 'Libre hoy, todavía tiene', 'with nobody on them': 'sin nadie', 'on shift': 'en turno', 'not on shift': 'sin turno',
  'Ask the scheduler': 'Pregúntale al programador', 'Urgent in Slack': 'Urgente en Slack', 'Open the page': 'Abrir la página', 'Today': 'Hoy',
  'Same-day': 'Mismo día', 'In progress': 'En curso', 'Push to Slack': 'Enviar a Slack', 'Go to': 'Ir a', 'Nothing here for this filter.': 'Nada con este filtro.',
  'Schedule': 'Programación', 'Glitches': 'Incidencias', 'Inbox': 'Mensajes', 'Briefs': 'Resúmenes', 'Market heads': 'Jefes de mercado', 'Classic board': 'Tablero clásico',
  'Command center': 'Centro de operaciones', 'Person': 'Persona', 'Market': 'Mercado', 'Task type': 'Tipo de tarea', 'Date': 'Fecha',
  'nothing open': 'nada abierto', 'tasks': 'tareas', 'task': 'tarea', 'open': 'abiertas',
  'Add task': 'Agregar tarea', 'Add to many': 'Agregar a varias', 'One task on many units at once (e.g. strips), assigned in one go': 'Una tarea en varias unidades a la vez (p. ej. desmontes), asignada de una vez',
  'Moved · extension': 'Movida · extensión', 'Unassigned cleans': 'Limpiezas sin asignar', 'Assign to…': 'Asignar a…', 'Assigned': 'Asignada', 'Could not assign': 'No se pudo asignar', 'Owner': 'Dueño', 'arrivals': 'llegadas', 'VIPs, big bookings and owners': 'VIPs, reservas grandes y dueños', 'more in the brief': 'más en el resumen',
}

// TASK NAMES IN SPANISH (Jon, 2026-12-17: "the Spanish feature should convert everything into Spanish on that page").
// Breezeway names are English; the common words are swapped, the unit and anything unknown stay as written.
const ES_TASK: [RegExp, string][] = [
  [/departure clean/gi, 'Limpieza de salida'], [/deep clean/gi, 'Limpieza profunda'], [/touch[- ]?up( clean)?/gi, 'Retoque'], [/mid[- ]?stay clean/gi, 'Limpieza durante la estadía'],
  [/strip unit|strip & walkthrough|strip/gi, 'Desmonte'], [/unit check/gi, 'Revisión de unidad'], [/pre[- ]?arrival inspection/gi, 'Inspección antes de la llegada'],
  [/quality inspection/gi, 'Inspección de calidad'], [/inspection/gi, 'Inspección'], [/preventative maintenance( task)?/gi, 'Mantenimiento preventivo'],
  [/maintenance( check)?/gi, 'Mantenimiento'], [/pest control/gi, 'Control de plagas'], [/linens?/gi, 'Ropa de cama'], [/towels?/gi, 'Toallas'], [/trash/gi, 'Basura'],
  [/report/gi, 'Reporte'], [/walkthrough/gi, 'Recorrido'], [/refresh/gi, 'Refrescar'], [/exchange/gi, 'Cambio'], [/amenities/gi, 'Amenidades'], [/arrival/gi, 'Llegada'],
  [/replace batteries/gi, 'Cambiar baterías'], [/after checkout/gi, 'después de la salida'], [/guest in unit/gi, 'Huésped en la unidad'], [/confirm PTE/gi, 'confirmar permiso de entrada'],
  [/\bclean\b/gi, 'Limpieza'],
]
export function esTask(name: string): string { let s = String(name || ''); for (const [re, es] of ES_TASK) s = s.replace(re, es); return s }
export const ccT = (lang: 'en' | 'es') => (s: string) => (lang === 'es' ? CC_ES[s] || s : s)


// THE TASK TYPE, AS A TAG (Jon, 2026-12-17: "delineate easier by types of tasks … a departure clean has a particular
// symbol, and a different type of cleaning task … stripping the unit or a mid-stay clean … or just add it written at
// the top, like a tag"). Read from the Breezeway name first (it says what the job is), then the department.
export type TypeTag = { key: string; label: string; es: string; cls: string }
const TAGS: { key: string; re: RegExp; label: string; es: string; cls: string }[] = [
  { key: 'departure', re: /departure|check[- ]?out clean|turnover/i, label: 'Departure clean', es: 'Limpieza de salida', cls: 'bg-sky-100 text-sky-800' },
  { key: 'midstay', re: /mid[- ]?stay|stay[- ]?over|refresh|exchange linen|towel/i, label: 'Mid-stay', es: 'Durante la estadía', cls: 'bg-teal-100 text-teal-800' },
  { key: 'strip', re: /\bstrip/i, label: 'Strip', es: 'Desmonte', cls: 'bg-orange-100 text-orange-800' },
  { key: 'deep', re: /deep clean/i, label: 'Deep clean', es: 'Limpieza profunda', cls: 'bg-indigo-100 text-indigo-800' },
  { key: 'touchup', re: /touch[- ]?up/i, label: 'Touch-up', es: 'Retoque', cls: 'bg-cyan-100 text-cyan-800' },
  { key: 'inspection', re: /inspect|unit check|walk[- ]?through|audit/i, label: 'Inspection', es: 'Inspección', cls: 'bg-amber-100 text-amber-800' },
  { key: 'pest', re: /pest|exterminat/i, label: 'Pest control', es: 'Plagas', cls: 'bg-lime-100 text-lime-800' },
  { key: 'maintenance', re: /maint|repair|fix|filter|batter|hvac|a\/c|plumb/i, label: 'Maintenance', es: 'Mantenimiento', cls: 'bg-stone-200 text-stone-800' },
]
export function typeTagOf(name: string, kind: string): TypeTag {
  const n = String(name || '')
  for (const t of TAGS) if (t.re.test(n)) return t
  if (kind === 'departures') return TAGS[0]
  if (kind === 'inspections') return TAGS.find(t => t.key === 'inspection')!
  if (kind === 'strips') return TAGS.find(t => t.key === 'strip')!
  if (kind === 'maintenance') return TAGS.find(t => t.key === 'maintenance')!
  return { key: 'other', label: /clean|housekeep/i.test(n) ? 'Cleaning' : 'Task', es: /clean|housekeep/i.test(n) ? 'Limpieza' : 'Tarea', cls: 'bg-neutral-100 text-neutral-700' }
}
/** The unassigned departure cleans that sit on top of the board to be handed out. */
export const unassignedCleans = (tasks: CcTask[]) => tasks.filter(t => t.kind === 'departures' && !t.done && !t.assignees.length)
