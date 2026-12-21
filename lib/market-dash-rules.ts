// THE MARKET DASHBOARD (market dashboards spec PR 2, Jon 2026-12-17: one page per market head where they schedule,
// open and close the day, see deep cleans, PM, inspections, the team and the brief). Pure rules for
// components/MarketDashboard: the open/close progress line, the deep-clean and PM cards from /api/upkeep's program
// summary, today's inspections from the board, and the greeting. Nothing here invents a number: a source that did
// not answer is "Not connected yet" on the page (spec ground rule).

export type DashLang = 'en' | 'es'
export type OcSummary = { gatesClear: number; gatesLate: number; gatesTotal: number }
export type OcGateLite = { key: string; label: string; link?: string; late?: boolean; auto?: boolean; signed?: unknown }
export type OcLite = { ok?: boolean; summary?: OcSummary; gates?: OcGateLite[]; today?: { openedAt?: string | null; closedAt?: string | null } | null; mode?: string }

/** "Opening: 6 of 8 checks" / "Opened 8:12 AM" / "Closing: 2 of 5". Late gates turn it red (needs someone now). */
export function ocLine(open: OcLite | null, close: OcLite | null, nowMin: number, lang: DashLang = 'en'): { text: string; pct: number; tone: 'done' | 'progress' | 'late' | 'none' } {
  const es = lang === 'es'
  const t = (d?: string | null) => d ? new Date(d).toLocaleTimeString(es ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
  if (close?.today?.closedAt) return { text: (es ? 'Día cerrado ' : 'Day closed ') + t(close.today.closedAt), pct: 100, tone: 'done' }
  const useClose = nowMin >= 15 * 60 && !!close?.summary
  const d = useClose ? close : open
  if (!d || !d.summary) return { text: es ? 'Apertura: sin conexión todavía' : 'Opening: not connected yet', pct: 0, tone: 'none' }
  const s = d.summary
  const pct = s.gatesTotal ? Math.round((s.gatesClear / s.gatesTotal) * 100) : 0
  if (!useClose && open?.today?.openedAt) return { text: (es ? 'Día abierto ' : 'Opened ') + t(open.today.openedAt) + ` · ${s.gatesClear}/${s.gatesTotal}`, pct, tone: s.gatesLate ? 'late' : 'done' }
  const word = useClose ? (es ? 'Cierre' : 'Closing') : (es ? 'Apertura' : 'Opening')
  const late = s.gatesLate ? (es ? ` · ${s.gatesLate} tarde` : ` · ${s.gatesLate} late`) : ''
  return { text: `${word}: ${s.gatesClear} ${es ? 'de' : 'of'} ${s.gatesTotal} ${es ? 'revisiones' : 'checks'}${late}`, pct, tone: s.gatesLate ? 'late' : 'progress' }
}

const OC_ES: Record<string, string> = {
  team: 'Quién trabaja hoy', cleans: 'Cada limpieza tiene persona', inspections: 'Inspecciones de hoy', vendors: 'Proveedores en sitio hoy',
  extensions: 'Huéspedes que quizá no salen', arrivals: 'Llegadas marcadas', glitches: 'Revisar los problemas', messages: 'Mensajes de la noche',
  money: 'Dinero pendiente', cleans_open: 'Cada limpieza cerrada en Breezeway', inspections_open: 'Inspecciones cerradas',
  tomorrow_cleans: 'Las limpiezas de mañana tienen persona', tomorrow_team: 'Mañana tiene personal', arrivals_in: 'Llegadas listas, las tardes con plan',
  glitches_owned: 'Cada problema abierto tiene dueño', tomorrow_flags: 'Avisos de mañana', money_tomorrow: 'Dinero pendiente mañana',
}
/** The rail's checklist: the same day (opening, or closing after 3 PM) as ocLine, one row per gate.
 *  done = cleared or signed; now = late and still open (the only red); open = everything else. */
export function ocItems(open: OcLite | null, close: OcLite | null, nowMin: number, lang: DashLang = 'en'): { key: string; label: string; link: string; state: 'done' | 'open' | 'now' }[] {
  if (close?.today?.closedAt) return []
  const d = nowMin >= 15 * 60 && close?.summary ? close : open
  return ((d && d.gates) || []).map(g => ({
    key: g.key, label: (lang === 'es' && OC_ES[g.key]) || g.label, link: g.link || '/checklist',
    state: (g.auto || g.signed ? 'done' : g.late ? 'now' : 'open') as 'done' | 'open' | 'now',
  }))
}

export type UpProgram = { key: string; label: string; group: string; late: number; soon: number; booked: number; units: number; late90plus?: number; healthPct?: number; setup?: string | null; mode?: string; needsVacant?: boolean }
export type UpCard = { key: string; label: string; late: number; soon: number; booked: number; units: number; health: number | null; vacant: boolean }

const isDeep = (p: UpProgram) => /deep/i.test(p.label) || /deep/i.test(p.key)
/** Deep cleans (housekeeping deep-clean programs) and preventive maintenance (AC + maintenance groups). Programs that
 *  are off or not set up are left out; overdue first. */
export function upkeepCards(programs: UpProgram[]): { deep: UpCard[]; pm: UpCard[] } {
  const live = (programs || []).filter(p => p && p.mode !== 'off' && !p.setup && p.units > 0)
  const card = (p: UpProgram): UpCard => ({ key: p.key, label: p.label, late: p.late || 0, soon: p.soon || 0, booked: p.booked || 0, units: p.units || 0, health: typeof p.healthPct === 'number' ? p.healthPct : null, vacant: !!p.needsVacant })
  const order = (a: UpCard, b: UpCard) => b.late - a.late || b.soon - a.soon || a.label.localeCompare(b.label)
  return {
    deep: live.filter(isDeep).map(card).sort(order),
    pm: live.filter(p => !isDeep(p) && (p.group === 'ac' || p.group === 'maintenance')).map(card).sort(order),
  }
}

export type InspLite = { id: string; unit: string; name: string; assignees: string[]; done: boolean; started: boolean; status: string; reportUrl: string | null }
/** Today's inspections: open with nobody on them first (needs someone now), then open, then done. */
export function inspectionsToday(tasks: (InspLite & { kind: string; market: string })[], market: string | string[]): InspLite[] {
  const ms = Array.isArray(market) ? market : [market]
  const rank = (t: InspLite) => (t.done ? 2 : t.assignees.length ? 1 : 0)
  return tasks.filter(t => t.kind === 'inspections' && (ms.includes('All') || ms.includes(t.market)))
    .sort((a, b) => rank(a) - rank(b) || a.unit.localeCompare(b.unit, 'en', { numeric: true }))
}

export function greeting(hourET: number, name: string, lang: DashLang = 'en'): string {
  const n = String(name || '').trim().split(/\s+/)[0]
  const g = lang === 'es' ? (hourET < 12 ? 'Buenos días' : hourET < 19 ? 'Buenas tardes' : 'Buenas noches') : (hourET < 12 ? 'Good morning' : hourET < 18 ? 'Good afternoon' : 'Good evening')
  return n ? `${g}, ${n}` : g
}

/** The pill: "Broward + North" when one head runs both (Mia 12-17). */
export function marketPill(markets: string[]): string {
  const m = markets.filter(Boolean)
  if (m.includes('Broward') && m.includes('North')) return ['Broward + North', ...m.filter(x => x !== 'Broward' && x !== 'North')].join(' · ')
  return m.join(' · ')
}

export const DASH_TABS = ['today', 'schedule', 'deep', 'maintenance', 'inspections', 'team', 'brief'] as const
export type DashTab = typeof DASH_TABS[number]
export const DASH_TAB_LABEL: Record<DashTab, { en: string; es: string }> = {
  today: { en: 'Today', es: 'Hoy' }, schedule: { en: 'Schedule', es: 'Programación' }, deep: { en: 'Deep cleans', es: 'Limpiezas profundas' },
  maintenance: { en: 'Maintenance', es: 'Mantenimiento' }, inspections: { en: 'Inspections', es: 'Inspecciones' }, team: { en: 'Team', es: 'Equipo' }, brief: { en: 'Brief', es: 'Resumen' },
}

export const DASH_ES: Record<string, string> = {
  'Deep cleans due': 'Limpiezas profundas pendientes', 'Preventive maintenance': 'Mantenimiento preventivo', 'Inspections today': 'Inspecciones de hoy',
  'late': 'atrasadas', 'due soon': 'por vencer', 'booked': 'programadas', 'units': 'unidades', 'Needs the unit empty': 'Necesita la unidad vacía',
  'Not connected yet': 'Sin conexión todavía', 'All current': 'Todo al día', 'Open the upkeep page': 'Abrir mantenimiento', 'Nothing today': 'Nada hoy',
  'Nobody on it': 'Sin asignar', 'Done': 'Hecha', 'In progress': 'En curso', 'Your agent': 'Tu agente', 'Ask about your market, team or schedule…': 'Pregunta sobre tu mercado, equipo o programación…',
  'Coming soon: name your agent and ask it anything about your market.': 'Próximamente: ponle nombre a tu agente y pregúntale lo que quieras de tu mercado.',
  "This morning's brief": 'El resumen de esta mañana', 'Open the full brief': 'Ver el resumen completo', 'Opening checklist': 'Lista de apertura', 'Open the checklist': 'Abrir la lista',
  'Run by': 'A cargo de', 'Open the scheduler': 'Abrir el programador', 'Weekly planner': 'Planificador semanal', 'Scorecards': 'Puntuaciones',
  'Team load, roster and scorecards for this market.': 'Carga del equipo, lista y puntuaciones de este mercado.', 'See the board on Today for each person\'s load.': 'Mira el tablero en Hoy para la carga de cada persona.',
}
export const dashT = (lang: DashLang) => (s: string) => (lang === 'es' ? DASH_ES[s] || s : s)

// ---- TEAM TAB (Jon 12-17 1:06 PM ET, artboard 1b) --------------------------------------------------------------------
// One row per person in the market, from the team overview (/api/training/member?overview=1): role, tenure, today's
// shift, within KPI today, inspection pass, portal training. A market head sees only their markets' people. No pay,
// no HR notes, no contact details on this page.
export type TeamPerson = {
  key: string; name: string; code: string; market: string | null; track: string | null; title: string | null
  invited: boolean; onboarded: boolean; hasEmail: boolean
  cleans30: number; inspPass: number | null; trainingDone: number; trainingTotal: number; trainingLate: number; hiredOn: string | null
}
export type TeamRow = TeamPerson & {
  tenure: { en: string; es: string } | null; shift: string | null; kpiPct: number | null; kpiDelta: number | null
  training: { pct: number | null; red: boolean; en: string; es: string }; portal: 'open' | 'resend' | 'none'
}

const marketKey = (m: string | null) => (/miami/i.test(String(m || '')) ? 'Miami' : /north|palm/i.test(String(m || '')) ? 'North' : /broward/i.test(String(m || '')) ? 'Broward' : '')

/** "3 mo", "1 yr 2 mo"; null when no hire date. */
export function tenureOf(hiredOn: string | null, today: string): { en: string; es: string } | null {
  if (!hiredOn || !/^\d{4}-\d{2}-\d{2}/.test(hiredOn)) return null
  const [y1, m1, d1] = hiredOn.slice(0, 10).split('-').map(Number), [y2, m2, d2] = today.slice(0, 10).split('-').map(Number)
  let mo = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0)
  if (mo < 0) return null
  if (mo < 1) return { en: 'New', es: 'Nuevo' }
  const y = Math.floor(mo / 12); mo %= 12
  return { en: [y ? `${y} yr` : '', mo ? `${mo} mo` : ''].filter(Boolean).join(' '), es: [y ? `${y} a` : '', mo ? `${mo} m` : ''].filter(Boolean).join(' ') }
}

export function trainingOf(p: TeamPerson): TeamRow['training'] {
  const neverOpened = p.invited && !p.onboarded
  if (!p.trainingTotal) return { pct: null, red: neverOpened, en: neverOpened ? 'Link not opened' : 'Nothing assigned', es: neverOpened ? 'Enlace sin abrir' : 'Nada asignado' }
  const pct = Math.round((p.trainingDone / p.trainingTotal) * 100)
  const late = p.trainingLate > 0
  return {
    pct, red: late || neverOpened,
    en: `${p.trainingDone}/${p.trainingTotal}` + (late ? ` · ${p.trainingLate} overdue` : neverOpened ? ' · link not opened' : ''),
    es: `${p.trainingDone}/${p.trainingTotal}` + (late ? ` · ${p.trainingLate} atrasadas` : neverOpened ? ' · enlace sin abrir' : ''),
  }
}

/** Rows for the markets shown. `shifts`: on-shift names → label; `kpi`: per-cleaner finished-clean KPI from today. */
export function teamRows(people: TeamPerson[], markets: string[], today: string, shifts: Record<string, string>, kpi: { person: string; within: number; finished: number; delta: number | null }[], match: (a: string, b: string) => boolean): TeamRow[] {
  const want = new Set(markets.map(marketKey).filter(Boolean))
  return (people || []).filter(p => want.has(marketKey(p.market))).map(p => {
    const sh = Object.keys(shifts).find(n => match(n, p.name))
    const k = kpi.find(x => match(x.person, p.name))
    return {
      ...p, tenure: tenureOf(p.hiredOn, today), shift: sh ? shifts[sh] || 'On' : null,
      kpiPct: k && k.finished ? Math.round((k.within / k.finished) * 100) : null, kpiDelta: k ? k.delta : null,
      training: trainingOf(p), portal: !p.code ? 'none' : p.invited && !p.onboarded && p.hasEmail ? 'resend' : 'open',
    } as TeamRow
  }).sort((a, b) => Number(!!b.shift) - Number(!!a.shift) || Number(b.training.red) - Number(a.training.red) || a.name.localeCompare(b.name))
}

export function teamTiles(rows: TeamRow[]): { key: string; en: string; es: string; value: string; red?: boolean; sub?: { en: string; es: string } }[] {
  const on = rows.filter(r => r.shift).length, isNew = rows.filter(r => r.tenure && r.tenure.en === 'New').length
  const kp = rows.filter(r => r.kpiPct != null)
  const ins = rows.filter(r => r.inspPass != null)
  const tDone = rows.reduce((n, r) => n + r.trainingDone, 0), tTot = rows.reduce((n, r) => n + r.trainingTotal, 0)
  return [
    { key: 'team', en: 'On the team', es: 'En el equipo', value: String(rows.length), sub: { en: `${on} on today · ${rows.length - on} off · ${isNew} new`, es: `${on} hoy · ${rows.length - on} libres · ${isNew} nuevos` } },
    { key: 'kpi', en: 'Within KPI today', es: 'Dentro del KPI hoy', value: kp.length ? Math.round(kp.reduce((n, r) => n + (r.kpiPct as number), 0) / kp.length) + '%' : '—' },
    { key: 'insp', en: 'Inspections passed', es: 'Inspecciones aprobadas', value: ins.length ? Math.round(ins.reduce((n, r) => n + (r.inspPass as number), 0) / ins.length) + '%' : '—', sub: { en: 'Last 30 days', es: 'Últimos 30 días' } },
    { key: 'train', en: 'Training done', es: 'Capacitación hecha', value: tTot ? Math.round((tDone / tTot) * 100) + '%' : '—', red: rows.some(r => r.trainingLate > 0) },
  ]
}

Object.assign(DASH_ES, {
  'Person': 'Persona', 'Today': 'Hoy', 'Within KPI': 'Dentro del KPI', 'Inspections': 'Inspecciones', 'Portal training': 'Capacitación del portal',
  'Dashboard': 'Panel', 'Portal': 'Portal', 'Resend link': 'Reenviar enlace', 'Off': 'Libre', 'Assign retraining': 'Asignar recapacitación',
  'Send portal link': 'Enviar enlace del portal', 'Open portal': 'Abrir portal', 'Cleans (30 days)': 'Limpiezas (30 días)', 'Hours per clean': 'Horas por limpieza',
  'Inspection pass': 'Inspecciones aprobadas', 'Training': 'Capacitación', 'Overdue': 'Atrasada', 'No finished cleans yet': 'Aún sin limpiezas terminadas', 'Pick the lessons to redo': 'Elige las lecciones a repetir',
  'What happened (optional)': 'Qué pasó (opcional)', 'Due': 'Vence', 'Send retraining': 'Enviar recapacitación', 'Sent': 'Enviado', 'Close': 'Cerrar',
  'Assign training': 'Asignar capacitación', 'Assign': 'Asignar', 'Not given yet': 'Sin asignar', 'Tick lessons above: new ones or ones to redo': 'Marca lecciones arriba: nuevas o para repetir',
  'Last 7 days': 'Últimos 7 días', 'Clocked vs KPI budget': 'Horas marcadas vs presupuesto KPI', 'No departure cleans in the last 7 days.': 'Sin limpiezas de salida en los últimos 7 días.',
  'clean finished': 'limpieza terminada', 'No inspections yet': 'Aún sin inspecciones', 'cleans finished': 'limpiezas terminadas',
  'Nobody on this market yet.': 'Aún no hay nadie en este mercado.', 'Team numbers need Training edit access.': 'Los números del equipo necesitan acceso de edición en Capacitación.',
})
