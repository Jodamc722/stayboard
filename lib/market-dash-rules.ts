// THE MARKET DASHBOARD (market dashboards spec PR 2, Jon 2026-12-17: one page per market head where they schedule,
// open and close the day, see deep cleans, PM, inspections, the team and the brief). Pure rules for
// components/MarketDashboard: the open/close progress line, the deep-clean and PM cards from /api/upkeep's program
// summary, today's inspections from the board, and the greeting. Nothing here invents a number: a source that did
// not answer is "Not connected yet" on the page (spec ground rule).

export type DashLang = 'en' | 'es'
export type OcSummary = { gatesClear: number; gatesLate: number; gatesTotal: number }
export type OcLite = { ok?: boolean; summary?: OcSummary; today?: { openedAt?: string | null; closedAt?: string | null } | null; mode?: string }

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
