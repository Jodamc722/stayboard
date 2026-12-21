// THE WEEKLY MEETING, PRESENTED — the words in English and Spanish (Jon, 2026-12-21: "it should be a Keynote type
// presentation designed around these topics for Monday calls… a feature where I can move it from English to Spanish").
//
// The same rule as the briefs (lib/brief-lang.ts): the furniture translates, the data never does. Headings, labels,
// KPI names and the reasons a person is flagged are worded here in both languages. A vendor's name, a unit, a
// person's name, and anything somebody typed (a bill's note, a topic's notes, an action item) stay exactly as
// written: a machine-translated unit name is a wrong unit name. The five standing topics are known titles, so they
// have a Spanish title; a topic someone adds keeps the title they typed.
//
// A key with no Spanish falls back to English, and lib/__tests__/weekly-meeting.test.mjs fails if one is missing.
// No imports: the browser and plain-node tests both read it.

export type DeckLang = 'en' | 'es'
export const asDeckLang = (v: any): DeckLang => (v === 'es' ? 'es' : 'en')

/** English is the key. */
export const WORDS: Record<string, string> = {
  'Weekly meeting': 'Reunión semanal',
  'Week of': 'Semana del',
  'to': 'al',
  'against': 'frente al',
  'Agenda': 'Agenda',
  'Last week in numbers': 'La semana pasada en números',
  'The change is against the week before': 'El cambio es frente a la semana anterior',
  'vs': 'vs',
  'no change': 'sin cambio',
  'Hours per clean': 'Horas por limpieza',
  'labor a clean': 'de mano de obra por limpieza',
  'Hours on the clock': 'Horas registradas',
  'overtime': 'de horas extra',
  'people': 'personas',
  'A lot of hours, very few tasks': 'Muchas horas, muy pocas tareas',
  'A question to ask, not a verdict. A timer that was never started, or work done outside Breezeway, looks the same from here.': 'Es una pregunta, no un veredicto. Un cronómetro que no se inició, o trabajo hecho fuera de Breezeway, se ve igual desde aquí.',
  'Nobody stands out this week.': 'Nadie destaca esta semana.',
  'Person': 'Persona',
  'Team': 'Equipo',
  'Hours': 'Horas',
  'Tasks closed': 'Tareas cerradas',
  'Hours on tasks': 'Horas en tareas',
  'Hours with no task': 'Horas sin tarea',
  'Why': 'Por qué',
  'more': 'más',
  'Bills': 'Facturas',
  'open': 'abiertas',
  'past due': 'vencidas',
  'with no amount': 'sin monto',
  'Vendor': 'Proveedor',
  'Invoice': 'Factura',
  'Amount': 'Monto',
  'Due': 'Vence',
  'Note': 'Nota',
  'days late': 'días de atraso',
  'day late': 'día de atraso',
  'No open bills on the list.': 'No hay facturas abiertas en la lista.',
  'Pending items': 'Pendientes',
  'Onboardings open': 'Incorporaciones abiertas',
  'past live date': 'pasadas de su fecha de salida',
  'Units blocked now': 'Unidades bloqueadas hoy',
  'nights in 30 days': 'noches en 30 días',
  'Guest issues open': 'Problemas de huéspedes abiertos',
  'overdue': 'atrasadas',
  'Claims open': 'Reclamos abiertos',
  'due soon': 'por vencer',
  'Tasks & Projects open': 'Tareas y proyectos abiertos',
  'Field tasks overdue': 'Tareas de campo atrasadas',
  'Unpaid stays': 'Estadías sin pagar',
  'in house': 'en casa',
  'Statement items flagged': 'Partidas de estados marcadas',
  'Onboarding pipeline': 'Unidades en incorporación',
  'Onboarding': 'Incorporación',
  'Owner': 'Propietario',
  'Stage': 'Etapa',
  'Live date': 'Fecha de salida',
  'Still missing': 'Falta',
  'not set': 'sin fecha',
  'No owner onboardings are open.': 'No hay incorporaciones abiertas.',
  'Topic': 'Tema',
  'Notes and decisions': 'Notas y decisiones',
  'No notes yet.': 'Aún no hay notas.',
  'Action items': 'Acciones',
  'no owner': 'sin responsable',
  'no date': 'sin fecha',
  'due': 'vence',
  'was due': 'venció',
  'done': 'hecho',
  'No action items yet.': 'Aún no hay acciones.',
  'Could not load': 'No se pudo cargar',
  'Loading…': 'Cargando…',
  'Previous': 'Anterior',
  'Next': 'Siguiente',
  'Close': 'Cerrar',
  'Full screen': 'Pantalla completa',
  'Completion by team member': 'Cumplimiento por persona',
  'No tasks were scheduled for this market in the week.': 'No hubo tareas programadas para este mercado en la semana.',
  'Assigned': 'Asignadas',
  'Finished': 'Terminadas',
  'Completion': 'Cumplimiento',
  'Still open': 'Aún abiertas',
  'Tasks are Breezeway, scheduled in the week. Hours are Homebase. A dash means no timecard matched the name.': 'Las tareas son de Breezeway, programadas en la semana. Las horas son de Homebase. Una raya significa que ningún registro de horas coincidió con el nombre.',
  'Coming up': 'Próximos temas',
  'Nothing is on the list for a future meeting.': 'No hay nada en la lista para una reunión futura.',
  'Slide': 'Diapositiva',
  // The standing sections (lib/weekly-meeting-rules DEFAULT_SECTIONS). A section somebody renames keeps their words.
  'GM update': 'Informe del gerente general',
  'Broward and Palm Beach': 'Broward y Palm Beach',
  'Team: hours and completion': 'Equipo: horas y cumplimiento',
  'Topics': 'Temas',
  // The reasons a person is flagged
  'No tasks closed in {h} hours': 'Ninguna tarea cerrada en {h} horas',
  '{n} tasks closed in {h} hours': '{n} tareas cerradas en {h} horas',
  '1 task closed in {h} hours': '1 tarea cerrada en {h} horas',
  'Task time covers {p}% of the clock': 'El tiempo en tareas cubre el {p}% de las horas registradas',
  // Teams (lib/labor-report Dept)
  'Housekeeping': 'Limpieza',
  'Supervision': 'Supervisión',
  'Maintenance': 'Mantenimiento',
  'Inspection': 'Inspección',
  'Other': 'Otro',
  // What an onboarding still owes (lib/gm-home-core onboardRow) and its stages (lib/owner-onboard)
  'Agreement': 'Contrato',
  'Management fee': 'Comisión de administración',
  'W-9': 'W-9',
  'Bank details': 'Datos bancarios',
  'Supplies check': 'Revisión de suministros',
  'Your home': 'Su propiedad',
  'Photos': 'Fotos',
  'Listing': 'Anuncio',
  'Live': 'En vivo',
  'Not started': 'Sin empezar',
  'Payouts and tax': 'Pagos e impuestos',
  'Booking system': 'Sistema de reservas',
  'Onboarding call': 'Llamada de incorporación',
  // The standing topics (lib/weekly-meeting-rules DEFAULT_TOPICS)
  'Onboarding and go-lives': 'Incorporaciones y salidas en vivo',
  'Linen and inventory': 'Lencería e inventario',
  'Team and hiring': 'Equipo y contratación',
  'Hours and tasks': 'Horas y tareas',
  'Uniforms': 'Uniformes',
}

/** KPI names by key (lib/gm-kpis KPIS). English comes from the KPI itself. */
export const KPI_ES: Record<string, string> = {
  revenue: 'Ingresos', occupancy: 'Ocupación', adr: 'Tarifa promedio (ADR)', review_avg: 'Promedio de reseñas', five_star: 'Reseñas de cinco estrellas',
  low_reviews: 'Reseñas bajas', departure_cleans: 'Limpiezas de salida', completion: 'Trabajo completado', on_time: 'Terminado a tiempo',
  issues_opened: 'Problemas de huéspedes abiertos', issue_cost: 'Reembolsos y créditos', labor_cost: 'Nómina', labor_share: 'Nómina como parte de los ingresos',
}

/** The word in the deck's language; English when there is no Spanish. `vars` fills {name} holes. */
export function tr(lang: DeckLang, en: string, vars?: Record<string, string | number>): string {
  let s = lang === 'es' && WORDS[en] != null ? WORDS[en] : en
  if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]))
  return s
}

export const kpiLabel = (lang: DeckLang, key: string, en: string): string => (lang === 'es' && KPI_ES[key] ? KPI_ES[key] : en)

/** "Dec 14" / "14 dic": a date in the deck's language. */
export function dayIn(lang: DeckLang, ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return ''
  return new Date(ymd + 'T12:00:00Z').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(/\.$/, '')
}

/** Why a person is on the hours slide, from the rule that put them there (lib/weekly-meeting-rules hoursFlags). */
export function flagWhy(lang: DeckLang, f: { reasons: string[]; hours: number; tasks: number; coveragePct: number }): string {
  const out: string[] = []
  for (const r of f.reasons || []) {
    if (r === 'fewTasks') out.push(f.tasks === 0 ? tr(lang, 'No tasks closed in {h} hours', { h: f.hours }) : f.tasks === 1 ? tr(lang, '1 task closed in {h} hours', { h: f.hours }) : tr(lang, '{n} tasks closed in {h} hours', { n: f.tasks, h: f.hours }))
    if (r === 'lowCoverage') out.push(tr(lang, 'Task time covers {p}% of the clock', { p: f.coveragePct }))
  }
  return out.join('. ')
}
