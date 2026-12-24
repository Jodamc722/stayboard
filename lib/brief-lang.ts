// BRIEF LANGUAGE (Jon, 2026-08-25: "can we add a spanish one for Miami only briefs… or give me
// option to change to spanish in the settings for the briefs").
//
// It is a SETTING, not a guess. Each crew-facing brief carries its own language, chosen at
// /users → App settings → Morning briefs, so Miami housekeeping can read Spanish while Broward
// maintenance reads English — or both switch, whenever Jon decides. Default stays English so
// nothing changes for anyone until somebody chooses.
//
// WHAT TRANSLATES AND WHAT NEVER DOES. The furniture translates: headings, labels, instructions,
// the words on the pills. The DATA never does — unit names, guest names, people's names and the
// task text as it was typed in Breezeway stay exactly as written, because a cleaner searching the
// board for "Field Reported Priority/Replace door lock battery" has to find that string, and a
// machine-translated unit name is a wrong unit name. Dates render through Intl in the brief's
// own locale, which is the one place a translation is safely automatic.
//
// HOW TO ADD A STRING: add the English text as the key and the Spanish as the value. A key with
// no entry falls back to English rather than breaking — a half-translated brief is still a
// readable brief, and the missing phrase is obvious enough to fix.
export type BriefLang = 'en' | 'es'

export const isLang = (v: any): v is BriefLang => v === 'en' || v === 'es'
export const asLang = (v: any): BriefLang => (isLang(v) ? v : 'en')

/** ONE PERSON'S LANGUAGE (Jon 12-15: "To Yoslenis and Oscar, please send it in Spanish"). A brief's list split into
 *  one send per language: addresses in `es` get Spanish, the rest the brief's own language. Empty groups are dropped;
 *  the base-language group comes first (it carries the cc). */
export function splitByLang(to: string[], base: BriefLang, es: string[] | null | undefined): { lang: BriefLang; to: string[] }[] {
  if (base === 'es') return to.length ? [{ lang: 'es', to }] : []
  const set = new Set((Array.isArray(es) ? es : []).map(x => String(x || '').trim().toLowerCase()).filter(Boolean))
  const inEs = (t: string) => set.has(String(t || '').trim().toLowerCase())
  return ([{ lang: base, to: to.filter(t => !inEs(t)) }, { lang: 'es', to: to.filter(inEs) }] as { lang: BriefLang; to: string[] }[]).filter(g => g.to.length)
}

const ES: Record<string, string> = {
  // ── mastheads and section furniture
  'Day Sheet': 'Hoja del Día',
  'Maintenance': 'Mantenimiento',
  'run in order, same-day first': 'trabaje en orden, primero las salidas con llegada hoy',
  "today by area, empty units, what carried over": 'hoy por área, unidades vacías, lo que quedó pendiente',
  "Today’s thought": 'Pensamiento de hoy',
  'Act now': 'Atender ahora',
  'Today': 'Hoy',
  // Ops brief revamp (2026-09-07): cleans → who's cleaning → ops → maintenance.
  'Departure cleans': 'Limpiezas de salida',
  'Departure cleans — in order': 'Limpiezas de salida — en orden',
  "Who's cleaning — the field team, in order": 'Quién limpia — el equipo de campo, en orden',
  'Ops today': 'Operaciones hoy',
  "Maintenance — today's run, by technician": 'Mantenimiento — el recorrido de hoy, por técnico',
  'Office — coordination, not a field run': 'Oficina — coordinación, no es recorrido de campo',
  'office': 'oficina',
  'task': 'tarea',
  'tasks': 'tareas',
  'job': 'trabajo',
  'jobs': 'trabajos',
  'unassigned': 'sin asignar',
  'No departure cleans today.': 'No hay limpiezas de salida hoy.',
  'Nothing on the maintenance board today.': 'Nada en el tablero de mantenimiento hoy.',
  'Same-day turns first, then by unit. The name in bold is who the clean is on; anyone else on the task is listed with them. A crew tag means another crew is covering the turn.':
    'Primero las entradas del mismo día, luego por unidad. El nombre en negrita es quien tiene la limpieza; los demás en la tarea aparecen a su lado. Una etiqueta de equipo significa que otro equipo cubre la limpieza.',
  'A numbered row on a technician is a departure clean he is covering. Bulleted rows are the maintenance board.':
    'Una fila numerada en un técnico es una limpieza de salida que está cubriendo. Las filas con viñeta son el tablero de mantenimiento.',
  'Yesterday': 'Ayer',
  'Looking ahead': 'Lo que viene',
  'Today, by area': 'Hoy, por área',
  'Empty units — the PM window': 'Unidades vacías — ventana para mantenimiento preventivo',
  'Behind and repeating': 'Atrasado y repetido',
  'The numbers': 'Los números',
  // ── the access notice (safety copy — translated in full, never dropped)
  'Confirm access before entering any unit.': 'Confirme el acceso antes de entrar a cualquier unidad.',
  ACCESS_BODY: 'Este resumen se genera automáticamente con los datos de anoche — <b>no es autorización para entrar</b>. Los huéspedes extienden estadías, se aprueban salidas tardías y los planes cambian después de enviarse. Confirme siempre que la unidad esté libre antes de entrar.',
  // ── housekeeping card
  "Housekeeping — each person's day, in order": 'Limpieza — el día de cada persona, en orden',
  'NO ONE ASSIGNED': 'SIN ASIGNAR',
  'assign these first': 'asigne estas primero',
  'other housekeeping job': 'otro trabajo de limpieza',
  'other housekeeping jobs': 'otros trabajos de limpieza',
  'clean': 'limpieza',
  'cleans': 'limpiezas',
  'other job': 'otro trabajo',
  'other jobs': 'otros trabajos',
  'same-day': 'salida y llegada hoy',
  'done': 'listo',
  'all done': 'todo listo',
  'more on the board': 'más en el tablero',
  'nothing assigned yet': 'nada asignado todavía',
  'on the clock with no work on the board': 'en el reloj sin trabajo en el tablero',
  'in progress': 'en proceso',
  'scheduled': 'programado',
  'to do': 'por hacer',
  'open': 'abierto',
  'guest lands': 'el huésped llega',
  'today': 'hoy',
  HK_FOOTNOTE: 'Aquí está todo el equipo de hoy — limpieza, mantenimiento e inspecciones. Las filas numeradas son las limpiezas de salida; trabájelas en ese orden. Las filas con viñeta son todo lo demás de esa persona: destendidos, ropa de cama, reposición, estadías en curso, inspecciones y reparaciones. Una etiqueta junto a una unidad significa que la limpieza la cubre otro equipo.',
  // Crew names — these label a person's block and the tag on a covered clean.
  housekeeping: 'limpieza',
  maintenance: 'mantenimiento',
  inspection: 'inspección',
  safety: 'seguridad',
  'with nobody on them': 'sin nadie asignado',
  with: 'con',
  "The team's day — every person, in order": 'El día del equipo — cada persona, en orden',
  'Nothing on the board today.': 'No hay nada en el tablero hoy.',
  'Nothing on the housekeeping board today.': 'No hay nada en el tablero de limpieza hoy.',
  // ── arrivals / departures
  'Departures': 'Salidas',
  'Arrivals': 'Llegadas',
  'SAME-DAY TURN': 'SALIDA Y LLEGADA HOY',
  'WALK-IN': 'SIN RESERVA PREVIA',
  'OWNER': 'PROPIETARIO',
  'OWNER?': '¿PROPIETARIO?',
  'VIP': 'VIP',
  'LONG STAY': 'ESTADÍA LARGA',
  'Owner stays in-house': 'Propietarios hospedados',
  'white-glove — no shortcuts': 'trato especial — sin atajos',
  'verify before treating as owner': 'verifique antes de tratarlo como propietario',
  'out': 'sale',
  // ── priorities
  'Top priorities — in order': 'Prioridades — en orden',
  'Top priorities': 'Prioridades',
  'Nothing on fire.': 'Nada urgente.',
  'Work the list below and keep the 4pm deadline in sight.': 'Trabaje la lista de abajo sin perder de vista la hora límite de las 4:00 PM.',
  'clean has <b>no one assigned</b>': 'la limpieza <b>no tiene a nadie asignado</b>',
  // ── vacant / week ahead
  'Vacant units — what to slot in': 'Unidades vacías — qué aprovechar',
  'vacant tonight': 'vacías esta noche',
  'Next 7 days — worth preparing for': 'Próximos 7 días — vale la pena prepararse',
  'Owner stays, long stays and VIP bookings landing soon — these units get the extra pass.':
    'Estadías de propietarios, estadías largas y reservas VIP que llegan pronto — estas unidades llevan una revisión extra.',
  'nights': 'noches',
  'night': 'noche',
  // ── yesterday
  'Yesterday — what the team got done': 'Ayer — lo que el equipo completó',
  'Cleans completed': 'Limpiezas completadas',
  'Inspections completed': 'Inspecciones completadas',
  'Maintenance closed': 'Mantenimiento cerrado',
  'min average': 'min promedio',
  'none logged': 'ninguna registrada',
  // ── maintenance brief
  "Today's jobs — who has what": 'Trabajos de hoy — quién tiene qué',
  "Today's jobs": 'Trabajos de hoy',
  'GUEST IN HOUSE': 'HUÉSPED EN LA UNIDAD',
  'ARRIVES TODAY': 'LLEGA HOY',
  'Call or message the guest before anyone enters.': 'Llame o escriba al huésped antes de que alguien entre.',
  'Nobody assigned': 'Sin asignar',
  'give these a name first': 'asigne estas primero',
  'nobody yet': 'nadie aún',
  'Empty units — walk these while you can': 'Unidades vacías — revíselas mientras pueda',
  'Checking out today — get in after the clean': 'Salen hoy — entre después de la limpieza',
  'Nobody arriving behind them': 'No llega nadie después',
  'after the clean': 'después de la limpieza',
  'pending': 'pendientes',
  'Carried over — oldest first': 'Pendientes de días anteriores — más antiguos primero',
  'Carried over': 'Pendientes de días anteriores',
  'Scheduled in the last 7 days and still open': 'Programados en los últimos 7 días y aún abiertos',
  'Nothing carried over.': 'No quedó nada pendiente.',
  'Every job scheduled this past week is closed.': 'Todo lo programado esta semana está cerrado.',
  'Units that keep coming back': 'Unidades que siguen repitiéndose',
  'Three or more jobs in the last 30 days': 'Tres o más trabajos en los últimos 30 días',
  'Finished and billed': 'Terminados y facturados',
  'Jobs finished': 'Trabajos terminados',
  'closed in Breezeway': 'cerrados en Breezeway',
  'Billed': 'Facturado',
  'charges entered on the task': 'cargos ingresados en la tarea',
  'No charge entered': 'Sin cargo ingresado',
  'these bill $0 until somebody types the cost': 'estos facturan $0 hasta que alguien ingrese el costo',
  'Open the maintenance board →': 'Abrir el tablero de mantenimiento →',
  'Walk it and fix what the guest named': 'Revísela y arregle lo que el huésped mencionó',
  'JOBS OPEN': 'TRABAJOS ABIERTOS',
  'BACKLOG': 'PENDIENTE',
  'PM DUE': 'PREVENTIVO VENCIDO',
  'REVIEW': 'RESEÑA',
  'no PM on record': 'sin preventivo registrado',
  'guest reported': 'reportado por huésped',
  'field reported': 'reportado en campo',
  'clear days': 'días libres',
  'clear day': 'día libre',
  'no future booking': 'sin reserva futura',
  'guest arriving today': 'huésped llega hoy',
  'empty': 'vacías',
  // ── tiles, verdict and the priority lines
  'Cleans': 'Limpiezas',
  'Unassigned': 'Sin asignar',
  'check-outs': 'salidas',
  'in': 'entran',
  'No same-day turns — work each run in order.': 'No hay salidas con llegada el mismo día — trabaje cada recorrido en orden.',
  // The verdict's "nothing unassigned" branch (2026-09-09). The same-day door list moved to Top
  // priorities, which named them anyway, so the verdict says the one thing that is left to say.
  'Everything has a name — work each run in order.': 'Todo tiene nombre — trabaje cada recorrido en orden.',
  // The maintenance card folded onto the market day sheets when the standalone email was retired.
  'Done yesterday': 'Hecho ayer',
  'Carried over · 7d': 'Pendientes · 7d',
  'Nothing carried over': 'Nada pendiente',
  'every scheduled task from the last week is closed.': 'todas las tareas programadas de la última semana están cerradas.',
  'Named in Review above, with the day each unit is next empty.': 'Están en Revisión arriba, con el día en que cada unidad queda vacía.',
  'oldest': 'la más antigua',
  'Recurring': 'Recurrente',
  'Age': 'Antigüedad',
  'Maintenance data could not be loaded this morning, so this card is withheld rather than shown empty. Breezeway has the live picture.':
    'Los datos de mantenimiento no se pudieron cargar esta mañana, así que esta tarjeta se omite en vez de mostrarse vacía. Breezeway tiene la información en vivo.',
  // Hours stayed on the day sheets when they came off Ops Command's Yesterday table.
  'Hours on the clock': 'Horas registradas',
  'recorded in Breezeway': 'registradas en Breezeway',
  'Same-day doors first:': 'Primero las unidades con llegada hoy:',
  'need a name — assign first.': 'necesitan a alguien — asígnelas primero.',
  'needs a name — assign first.': 'necesita a alguien — asígnela primero.',
  'same-day turns today': 'salidas con llegada hoy',
  'same-day turn today': 'salida con llegada hoy',
  'guest lands the same day — these doors first:': 'el huésped llega el mismo día — estas unidades primero:',
  'walk-in arriving today': 'llegada sin reserva previa hoy',
  'Booked last minute — confirm the unit is guest-ready.': 'Reservó a último momento — confirme que la unidad esté lista.',
  'open guest issue': 'problema de huésped abierto',
  'pre-arrival inspection': 'inspección antes de la llegada',
  'lands': 'llega',
  'With': 'Con',
  'clean has no one assigned': 'limpieza sin nadie asignado',
  'Not assigned — pick it up.': 'Sin asignar — tómela.',
  'more on the boards': 'más en el tablero',
  // ── closings
  'Thank you for everything you do.': 'Gracias por todo lo que hacen.',
  'Sent automatically every morning · your supervisor has the live board.':
    'Enviado automáticamente cada mañana · su supervisor tiene el tablero en vivo.',
  'sent automatically every morning · questions: reply to this email.':
    'enviado automáticamente cada mañana · dudas: responda a este correo.',
}

/** The translator for one brief. `t('English text')` → the crew's language, English if untranslated. */
export function translator(lang: BriefLang) {
  const t = (en: string): string => (lang === 'es' ? (ES[en] ?? en) : en)
  return {
    lang,
    t,
    /** Pick between two already-written phrasings without going through the dictionary. */
    pick: (en: string, es: string) => (lang === 'es' ? es : en),
    /** The locale for dates — the one translation that is safely automatic. */
    locale: lang === 'es' ? 'es-US' : 'en-US',
  }
}
export type Tr = ReturnType<typeof translator>
