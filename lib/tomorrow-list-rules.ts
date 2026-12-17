// TOMORROW'S LIST, PER MARKET, AT 4:57 PM (pure rules; lib/__tests__/tomorrow-list-rules.test.mjs).
// Replaces Bree's 4:57 PM Claude check (Jon 2026-12-17, restart plan: "a lot of the daily operational things, the
// reservations ... if we can build it into Lighthouse as an integration"). Same post Bree wrote, with no AI: for each
// market, tomorrow's checkouts and arrivals, then at most 5 items the team must act on today:
//   1. a checkout clean with nobody on it (same-day turns first),
//   2. a checkout with no clean task at all,
//   3. an owner stay arriving tomorrow.
// English, then Spanish, in ONE message (quiet plan 12-14). One owner tagged (the market head), only when there is a
// clean to staff. No codes, phones, money or guest names: units only.
// THE SWITCH: app_settings tomorrow_list. Ships OFF (a missing row is off).

export type TomorrowMarketCfg = { tag: string | null }
export type TomorrowSettings = {
  on: boolean
  time: string                       // HH:MM ET, 15:00–19:30
  channel: string
  /** market label → the markets it covers (Broward carries North, as Bree's posts did) */
  groups: Record<string, string[]>
  tags: Record<string, string | null>
  /** names whose cleans still count as "needs a cleaner" (someone leaving); stored in the DB, never in code */
  holdNames: string[]
  /** post a one-line ✅ when a market has nothing to act on */
  postQuiet: boolean
}

export const TOMORROW_KEY = 'tomorrow_list'
export const TOMORROW_SENT_KEY = 'tomorrow_list_sent'
export const TOMORROW_AGENT = 'Bree, reservation audit'
export const DEFAULT_CHANNEL = 'C083X66C17W'   // #vr-ops-team-projects (private; the Eve bot is a member)
export const MAX_ITEMS = 5

const s = (v: any) => (v == null ? '' : String(v))
const SLACK_ID = /^[UW][A-Z0-9]{6,14}$/

export function timeToMin(v: any): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s(v).trim())
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2])
  return h < 24 && mi < 60 ? h * 60 + mi : null
}

export function mergeTomorrowSettings(v: any): TomorrowSettings {
  const o = v && typeof v === 'object' ? v : {}
  const t = timeToMin(o.time)
  const ch = s(o.channel).trim()
  const groups: Record<string, string[]> = {}
  const g = o.groups && typeof o.groups === 'object' ? o.groups : null
  if (g) for (const k of Object.keys(g).slice(0, 6)) {
    const list = (Array.isArray(g[k]) ? g[k] : []).map((x: any) => s(x).trim()).filter(Boolean).slice(0, 6)
    if (k.trim() && list.length) groups[k.trim().slice(0, 20)] = list
  }
  const tags: Record<string, string | null> = {}
  const tg = o.tags && typeof o.tags === 'object' ? o.tags : {}
  for (const k of Object.keys(tg).slice(0, 6)) { const u = s(tg[k]).trim(); tags[k.trim().slice(0, 20)] = SLACK_ID.test(u) ? u : null }
  return {
    on: o.on === true,
    time: t != null && t >= 15 * 60 && t <= 19 * 60 + 30 ? `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : '16:57',
    channel: /^[CG][A-Z0-9]{8,12}$/.test(ch) ? ch : DEFAULT_CHANNEL,
    groups: Object.keys(groups).length ? groups : { Miami: ['Miami'], Broward: ['Broward', 'North'] },
    tags,
    holdNames: (Array.isArray(o.holdNames) ? o.holdNames : []).map((x: any) => s(x).trim()).filter(Boolean).slice(0, 10),
    postQuiet: o.postQuiet === true,
  }
}

/** Due on the first pass at or after the set time; never more than 2 hours late, once a day. */
export function tomorrowDue(opts: { on: boolean; time: string; nowMin: number; alreadyToday: boolean }): { due: boolean; why: string } {
  if (!opts.on) return { due: false, why: 'switched off' }
  if (opts.alreadyToday) return { due: false, why: 'already posted today' }
  const t = timeToMin(opts.time)
  if (t == null) return { due: false, why: 'no post time set' }
  if (opts.nowMin < t) return { due: false, why: `not yet (posts at ${opts.time} ET)` }
  if (opts.nowMin >= t + 120) return { due: false, why: 'missed (more than 2 hours past the post time)' }
  return { due: true, why: 'due' }
}

// ── the model (from the day sheet for tomorrow) ─────────────────────────────────────────────────────────────────────
export type SheetDeparture = { unit: string; market: string; reservationId?: string | null; extension?: boolean; sameDayTurn?: boolean; clean?: { id: string; status: string; assignees?: string[] } | null }
export type SheetArrival = { unit: string; market: string; reservationId?: string | null; ownerFlag?: string }
export type TomorrowItem = { kind: 'unassigned' | 'no_clean' | 'owner'; unit: string; sameDay: boolean; ref: { kind: 'bz_task' | 'reservation'; id: string } | null }
export type TomorrowModel = { label: string; checkouts: number; sameDay: number; arrivals: number; items: TomorrowItem[] }

const nameIs = (a: string, list: string[]) => list.some(n => a.trim().toLowerCase() === n.toLowerCase())

export function tomorrowModel(label: string, markets: string[], deps: SheetDeparture[], arrs: SheetArrival[], holdNames: string[] = []): TomorrowModel {
  const inM = (m: string) => markets.includes(m)
  const D = deps.filter(d => inM(s(d.market)) && !d.extension)
  const A = arrs.filter(a => inM(s(a.market)))
  const items: TomorrowItem[] = []
  for (const d of D) {
    const sameDay = !!d.sameDayTurn
    if (!d.clean) { items.push({ kind: 'no_clean', unit: s(d.unit), sameDay, ref: d.reservationId ? { kind: 'reservation', id: s(d.reservationId) } : null }); continue }
    if (d.clean.status === 'done') continue
    const who = (d.clean.assignees || []).map(s).filter(n => n && !nameIs(n, holdNames))
    if (!who.length) items.push({ kind: 'unassigned', unit: s(d.unit), sameDay, ref: { kind: 'bz_task', id: s(d.clean.id) } })
  }
  for (const a of A) if (a.ownerFlag === 'owner booking') items.push({ kind: 'owner', unit: s(a.unit), sameDay: false, ref: a.reservationId ? { kind: 'reservation', id: s(a.reservationId) } : null })
  const rank = (i: TomorrowItem) => (i.kind === 'unassigned' ? 0 : i.kind === 'no_clean' ? 2 : 4) - (i.sameDay ? 1 : 0)
  items.sort((x, y) => rank(x) - rank(y) || x.unit.localeCompare(y.unit))
  return { label, checkouts: D.length, sameDay: D.filter(d => d.sameDayTurn).length, arrivals: A.length, items }
}

// ── the text ────────────────────────────────────────────────────────────────────────────────────────────────────────
const LINE: Record<TomorrowItem['kind'], [string, string]> = {
  unassigned: ['needs a cleaner', 'necesita limpiador(a)'],
  no_clean: ['checkout with no clean task', 'salida sin tarea de limpieza'],
  owner: ['owner arrives, check it is ready', 'llega el dueño, revisar que esté lista'],
}
/** Slack text has no markup injection from a unit name: drop <, >, & and backticks. */
const clean = (u: string) => s(u).replace(/[<>&`*_~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50) || 'Unit'

export function niceDay(ymd: string, lang: 'en' | 'es'): string {
  const d = new Date(ymd + 'T12:00:00Z')
  if (isNaN(d.getTime())) return ymd
  return new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d)
}

export function tomorrowText(m: TomorrowModel, date: string, tag: string | null): { text: string; refs: { kind: string; id: string; lines: string[] }[]; quiet: boolean } {
  const shown = m.items.slice(0, MAX_ITEMS)
  const more = m.items.length - shown.length
  const needsStaff = shown.some(i => i.kind !== 'owner')
  const who = needsStaff && tag ? `<@${tag}> ` : ''
  const head = `*${m.label.toUpperCase()}* tomorrow ${niceDay(date, 'en')}: ${m.checkouts} checkout${m.checkouts === 1 ? '' : 's'}` +
    (m.sameDay ? ` (${m.sameDay} same-day turn${m.sameDay === 1 ? '' : 's'})` : '') + `, ${m.arrivals} arrival${m.arrivals === 1 ? '' : 's'}.`
  const headEs = `*${m.label.toUpperCase()}* mañana ${niceDay(date, 'es')}: ${m.checkouts} salida${m.checkouts === 1 ? '' : 's'}` +
    (m.sameDay ? ` (${m.sameDay} con llegada el mismo día)` : '') + `, ${m.arrivals} llegada${m.arrivals === 1 ? '' : 's'}.`
  if (!shown.length) {
    return { text: `${head} ✅ Every checkout has a clean with a name on it.\nES: ${headEs} ✅ Todas las salidas tienen limpieza asignada.`, refs: [], quiet: true }
  }
  const en: string[] = [], es: string[] = [], refs: { kind: string; id: string; lines: string[] }[] = []
  shown.forEach((i, n) => {
    const u = clean(i.unit), sd = i.sameDay ? ' (same-day turn)' : '', sdEs = i.sameDay ? ' (llegada el mismo día)' : ''
    const l1 = `${n + 1}. ${u}: ${LINE[i.kind][0]}${sd}`, l2 = `${n + 1}. ${u}: ${LINE[i.kind][1]}${sdEs}`
    en.push(l1); es.push(l2)
    if (i.ref) refs.push({ kind: i.ref.kind, id: i.ref.id, lines: [l1, l2] })
  })
  const tail = more > 0 ? `\n+${more} more on the Ops board.` : ''
  const tailEs = more > 0 ? `\n+${more} más en el tablero de operaciones.` : ''
  const text = `${who}${head}\n${en.join('\n')}${tail}\nES: ${headEs}\n${es.join('\n')}${tailEs}`
  return { text, refs, quiet: false }
}
