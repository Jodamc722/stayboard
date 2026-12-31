// HOUSEKEEPING TIME ALERTS: the pure rules (Nico's spec /mnt/project-files/housekeeping/time-alerts/spec.md; Jon 12-30
// card "Private to each manager": build it, test to Jon only for 3 days, managers only after his second, final yes).
// No imports: lib/__tests__/hk-time-alerts.test.mjs. The loader and the Slack hand-off are lib/hk-time-alerts.ts.
//
// Two alerts, private DMs to the market's manager (Miami → miami, Broward and North → broward), never a channel, never
// a cleaner:
//   1. NOT STARTED  on the clock, a departure clean waiting, no task running, and 60 min with no Breezeway start or
//                   finish. Once per person per day. Every 15 min, nothing after 4 PM ET.
//   2. HOURS        at 1 PM, one message per manager: clocked so far + minutes left on unfinished cleans, 2 h or more
//                   past Eric's allotted minutes. Max 3 names, largest first.
// Mode 'off' (default) sends nothing. 'calibration' resolves EVERY market to Jon only (tested). 'live' needs Jon's yes.

export const HTA_KEY = 'hk_time_alerts'
export type HtaMode = 'off' | 'calibration' | 'live'
export type HtaSettings = { mode: HtaMode; jon: string | null; miami: string | null; broward: string | null }
export type HtaLimits = { gapMin: number; overMin: number; firstMin: number; lastMin: number; cleanStartMin: number; hoursAtMin: number; maxPerManager: number; staleMin: number; maxNames: number }
export const HTA_LIMITS: HtaLimits = { gapMin: 60, overMin: 120, firstMin: 9 * 60, lastMin: 16 * 60, cleanStartMin: 11 * 60, hoursAtMin: 13 * 60, maxPerManager: 3, staleMin: 240, maxNames: 3 }

export const isSlackUserId = (x: unknown): x is string => typeof x === 'string' && /^U[A-Z0-9]{6,14}$/.test(x)
/** The setting, read safely: anything unknown is 'off'; recipients must be Slack user ids. */
export function readHta(raw: any, jonDefault?: string | null): HtaSettings {
  const mode: HtaMode = raw?.mode === 'calibration' || raw?.mode === 'live' ? raw.mode : 'off'
  const id = (k: string) => (isSlackUserId(raw?.[k]) ? raw[k] : null)
  return { mode, jon: id('jon') || (isSlackUserId(jonDefault) ? jonDefault : null), miami: id('miami'), broward: id('broward') }
}
/** The other check-ins (hk-kpi pace/person lines, inactivity DMs) stand down while this is in calibration or live. */
export const replacesOthers = (s: Pick<HtaSettings, 'mode'>) => s.mode === 'calibration' || s.mode === 'live'
/** Whose name the message is about → which manager. Calibration: Jon, always, whatever the market. */
export function managerOf(market: string | null | undefined): 'miami' | 'broward' | null {
  return market === 'Miami' ? 'miami' : market === 'Broward' || market === 'North' ? 'broward' : null
}
export function recipientFor(s: HtaSettings, market: string | null | undefined): string | null {
  if (s.mode === 'calibration') return isSlackUserId(s.jon) ? s.jon : null
  if (s.mode !== 'live') return null
  const m = managerOf(market)
  return m && isSlackUserId(s[m]) ? s[m] : null
}
/** The test line on top in calibration: who it would go to. */
export const testLine = (s: HtaSettings, managerName: string) => (s.mode === 'calibration' ? `Test. Would go to ${managerName}.\n` : '')

// ---- shared helpers ------------------------------------------------------------------------------------------------
export type HtaTask = { id: string; kind: string; unit: string; name?: string; started_at: string | null; finished_at: string | null; status?: string | null }
export type HtaPerson = { name: string; market: string | null; clockIn: string | null; open: boolean; tasks: HtaTask[]; outside?: boolean }
const ms = (x: string | null | undefined) => { const n = x ? Date.parse(x) : NaN; return Number.isFinite(n) ? n : null }
const isDone = (t: HtaTask) => !!t.finished_at || /finish|complete|closed|approved/i.test(String(t.status || ''))
/** A TAP (Hazel 12-31): a non-clean task started and finished within 2 minutes is not work, so it doesn't reset the
 *  idle clock. A clean always counts, even with a very short timer (some people only tap at the end). */
export const TAP_MIN = 2
export function isTap(t: HtaTask): boolean {
  if (t.kind === 'clean') return false
  const s = ms(t.started_at), f = ms(t.finished_at)
  return s != null && f != null && f - s < TAP_MIN * 60000
}
/** A timer left running: carried from before today, or a non-clean task over 4 h. Not activity (evening email only). */
export function leftRunning(t: HtaTask, nowMs: number, dayStartMs: number, staleMin = HTA_LIMITS.staleMin): boolean {
  const s = ms(t.started_at)
  if (s == null || isDone(t)) return false
  return s < dayStartMs || (t.kind !== 'clean' && nowMs - s > staleMin * 60000)
}
/** Breezeway sends some names in lowercase (Nico 12-30): capitalize each part, keep the rest as typed. */
export const cap = (w: string) => w.split(/([-'])/).map(x => x ? x[0].toLocaleUpperCase('es') + x.slice(1) : x).join('')
export const first = (n: string) => cap(String(n || '').trim().split(/\s+/)[0] || '') || 'Someone'

/** "9:30 AM" ET. */
export function clockET(iso: number | string | null): string {
  if (iso == null) return '–'
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '–' }
}
/** Spanish "a la 1:33 PM" / "a las 2:10 PM". */
export const aLas = (t: string) => (/^1:/.test(t) ? 'a la ' : 'a las ') + t
/** "4 h 45 m", "6 h", "45 m". */
export function hm(min: number): string { const m = Math.max(0, Math.round(min)); const h = Math.floor(m / 60), r = m % 60; return h ? `${h} h${r ? ` ${r} m` : ''}` : `${r} m` }

// ---- 1. NOT STARTED ------------------------------------------------------------------------------------------------
/** Per waiting clean: 'vacant' = the linked stay checked out before today; 'guest' = guest not out (late checkout or
 *  still in); anything else is 'unknown', which is treated as not vacant. */
export type Vacancy = 'vacant' | 'guest' | 'unknown'
export type NotStarted = { fire: boolean; reason: string; inputs: { clockIn: string | null; lastActivity: string | null; clockFrom: string | null; clean: string | null; minutes: number }; nextUnit?: string; lastUnit?: string; lastFinish?: number }
/** "13:30" → 810 (ET minutes); junk → null. Guesty's plannedDeparture on today's checkout (Nico 12-30). */
export function hhmm(x: unknown): number | null { const m = /^(\d{1,2}):(\d{2})/.exec(String(x ?? '').trim()); if (!m) return null; const v = Number(m[1]) * 60 + Number(m[2]); return v >= 0 && v < 1440 ? v : null }
/** departMin: per waiting clean whose stay checks out today, the planned departure (ET minutes). The clock for that clean
 *  starts at the later of 11 AM and that time (a late checkout); no time = 11 AM. */
export function notStarted(p: HtaPerson, nowMs: number, o: { dayStartMs: number; vacancy: Record<string, Vacancy>; departMin?: Record<string, number>; limits?: Partial<HtaLimits> }): NotStarted {
  const L = { ...HTA_LIMITS, ...(o.limits || {}) }
  const inputs = { clockIn: p.clockIn, lastActivity: null as string | null, clockFrom: null as string | null, clean: null as string | null, minutes: 0 }
  const no = (reason: string): NotStarted => ({ fire: false, reason, inputs })
  if (p.outside) return no('works mostly off Breezeway')
  const cin = ms(p.clockIn)
  if (cin == null || !p.open) return no('not on the clock')
  const live = p.tasks.filter(t => !leftRunning(t, nowMs, o.dayStartMs, L.staleMin))
  if (live.some(t => ms(t.started_at) != null && !isDone(t))) return no('a task is running')
  const waiting = p.tasks.filter(t => t.kind === 'clean' && ms(t.started_at) == null && !isDone(t))
  if (!waiting.length) return no('no departure clean waiting')
  const ready = waiting.filter(t => (o.vacancy[t.id] || 'unknown') !== 'guest')
  if (!ready.length) return no('guest not out yet')
  // The next clean: a known-vacant one first (moved or carried over), else the first unknown.
  const next = ready.find(t => o.vacancy[t.id] === 'vacant') || ready[0]
  const vacant = o.vacancy[next.id] === 'vacant'
  // Activity = any Breezeway start or finish today, except a timer left running and a tap (non-clean task under 2 min).
  const acts = live.filter(t => !isTap(t)).flatMap(t => [ms(t.started_at), ms(t.finished_at)]).filter((x): x is number => x != null && x >= o.dayStartMs && x <= nowMs)
  const lastAct = acts.length ? Math.max(...acts) : null
  const dep = o.departMin?.[next.id]
  const cleanStart = o.dayStartMs + Math.max(L.cleanStartMin, dep != null ? dep : 0) * 60000
  const base = vacant ? cin : Math.max(cin, cleanStart)
  const from = Math.max(base, lastAct ?? 0)
  const minutes = Math.floor((nowMs - from) / 60000)
  Object.assign(inputs, { lastActivity: lastAct != null ? new Date(lastAct).toISOString() : null, clockFrom: new Date(from).toISOString(), clean: next.unit, minutes: Math.max(0, minutes) })
  if (minutes < L.gapMin) return no(nowMs < from ? `clock starts ${vacant ? 'at clock-in' : dep != null && dep > L.cleanStartMin ? 'at the late checkout' : 'at 11 AM'}` : `only ${Math.max(0, minutes)} min`)
  const fin = live.filter(t => t.kind === 'clean' && ms(t.finished_at) != null).sort((a, b) => (ms(b.finished_at) as number) - (ms(a.finished_at) as number))[0]
  return { fire: true, reason: 'not started', inputs, nextUnit: next.unit, ...(fin ? { lastUnit: fin.unit, lastFinish: ms(fin.finished_at) as number } : {}) }
}
export function notStartedText(manager: string, name: string, x: NotStarted, clockInIso: string | null, display?: string): { en: string; es: string } {
  const n = display || first(name), nu = x.nextUnit || 'the next unit'
  if (x.lastUnit && x.lastFinish != null) {
    const t = clockET(x.lastFinish)
    return {
      en: `Hi ${manager}, ${n} finished ${x.lastUnit} at ${t}, and ${nu} doesn't show as started yet. It may just be the timer. Could you check in?`,
      es: `Hola ${manager}, ${n} terminó ${x.lastUnit} ${aLas(t)} y ${nu} todavía no aparece como empezada. Puede ser solo el cronómetro. ¿Puedes preguntarle?`,
    }
  }
  const t = clockET(clockInIso)
  return {
    en: `Hi ${manager}, ${n} clocked in at ${t}, and ${nu} doesn't show as started yet. It may just be the timer. Could you check in?`,
    es: `Hola ${manager}, ${n} marcó entrada ${aLas(t)} y ${nu} todavía no aparece como empezada. Puede ser solo el cronómetro. ¿Puedes preguntarle?`,
  }
}

// ---- 2. HOURS ------------------------------------------------------------------------------------------------------
/** One clean as lib/expected-hours gives it: Eric's minutes (null = none), this person's share, and the flags. */
export type HtaClean = { id: string; unit: string; min: number | null; share: number; done: boolean; est?: boolean; dup?: boolean }
/** THE BASIS, in one place (Dana's cleaning-time vs paid-time question is open with Jon: if it changes, change it here
 *  and retest the 2 h limit). Eric's budget minutes as they are, split evenly on shared cleans. */
export const allottedOf = (c: HtaClean): number => (c.min == null ? 0 : c.min * c.share)
export type HoursRow = { name: string; display?: string; over: number; clockedMin: number; allottedMin: number; n: number; done: number; running: number; left: number; laundry: boolean }
export type HoursCheck = { fire: boolean; reason: string; row?: HoursRow; inputs: { clockedMin: number; allottedMin: number; leftMin: number; projectedMin: number } }
/** runningMin: minutes already on a clean that is running now (by clean id). */
export function hoursCheck(p: { name: string; outside?: boolean; clockedMin: number | null; cleans: HtaClean[]; runningMin: Record<string, number>; laundry: boolean; dupIds?: string[] }, limits?: Partial<HtaLimits>): HoursCheck {
  const L = { ...HTA_LIMITS, ...(limits || {}) }
  const inputs = { clockedMin: Math.round(p.clockedMin || 0), allottedMin: 0, leftMin: 0, projectedMin: 0 }
  const no = (reason: string): HoursCheck => ({ fire: false, reason, inputs })
  if (p.outside) return no('works mostly off Breezeway')
  if (!p.cleans.length) return no('no departure cleans')
  if (p.clockedMin == null) return no('no Homebase hours')
  if (p.cleans.some(c => c.min == null)) return no('a clean has no time in Eric\'s app')
  if (p.cleans.some(c => c.est)) return no('a clean has an estimated time (sides added)')
  if (p.cleans.some(c => !(c.share > 0 && c.share <= 1))) return no('a shared clean is not split')
  if (p.cleans.some(c => c.dup) || (p.dupIds || []).length) return no('a possible duplicate clean')
  const allotted = p.cleans.reduce((a, c) => a + allottedOf(c), 0)
  const left = p.cleans.filter(c => !c.done).reduce((a, c) => a + Math.max(0, allottedOf(c) - (p.runningMin[c.id] || 0)), 0)
  const projected = p.clockedMin + left
  Object.assign(inputs, { allottedMin: Math.round(allotted), leftMin: Math.round(left), projectedMin: Math.round(projected) })
  const over = projected - allotted
  if (over < L.overMin) return no(`projected ${Math.round(over)} min past`)
  const running = p.cleans.filter(c => !c.done && c.id in p.runningMin).length
  const done = p.cleans.filter(c => c.done).length
  return { fire: true, reason: 'over', inputs, row: { name: p.name, over, clockedMin: p.clockedMin, allottedMin: allotted, n: p.cleans.length, done, running, left: p.cleans.length - done - running, laundry: p.laundry } }
}
/** Largest first, max 3. */
export const topRows = (rows: HoursRow[], max = HTA_LIMITS.maxNames) => [...rows].sort((a, b) => b.over - a.over).slice(0, max)
const NUM_EN = ['no', 'one', 'two', 'three'], NUM_ES = ['nadie', 'una persona', 'dos personas', 'tres personas']
const round5 = (m: number) => Math.round(m / 5) * 5
export function hoursText(manager: string, rows: HoursRow[]): { en: string; es: string } {
  const n = rows.length
  const parts = (r: HoursRow, es: boolean) => {
    const bits: string[] = []
    if (r.done) bits.push(es ? `${r.done} ${r.done === 1 ? 'lista' : 'listas'}` : `${r.done} done`)
    if (r.running) bits.push(es ? `${r.running} en curso` : `${r.running} in progress`)
    if (r.left) bits.push(es ? `${r.left} ${r.left === 1 ? 'pendiente' : 'pendientes'}` : `${r.left} to go`)
    return bits.join(', ')
  }
  const all = (k: number, es: boolean) => (es ? (k === 1 ? 'su limpieza' : `sus ${k} limpiezas`) : k === 1 ? 'the clean' : k === 2 ? 'both cleans' : `all ${k} cleans`)
  const en = [`Hi ${manager}, ${n === 1 ? 'one person' : NUM_EN[n] + ' people'} may need a hand this afternoon.`,
    ...rows.map(r => `${r.display || first(r.name)}: ${hm(round5(r.clockedMin))} on the clock, and ${hm(round5(r.allottedMin))} is the time for ${all(r.n, false)}. ${parts(r, false)}.${r.laundry ? ' Laundry was part of the morning.' : ''}`),
    'Timers can be off. Could you check in and see if they need anything?'].join('\n')
  const es = [`Hola ${manager}, ${NUM_ES[n]} ${n === 1 ? 'puede' : 'pueden'} necesitar apoyo esta tarde.`,
    ...rows.map(r => `${r.display || first(r.name)}: ${hm(round5(r.clockedMin))} en el reloj, y ${hm(round5(r.allottedMin))} es el tiempo para ${all(r.n, true)}. ${parts(r, true)}.${r.laundry ? ' Parte de la mañana fue lavandería.' : ''}`),
    n === 1 ? 'Los cronómetros pueden fallar. ¿Puedes preguntarle si necesita algo?' : 'Los cronómetros pueden fallar. ¿Puedes preguntarles si necesitan algo?'].join('\n')
  return { en, es }
}

// ---- both ----------------------------------------------------------------------------------------------------------
/** Sending window (ET minutes): 9 AM to 4 PM. */
export const inWindow = (etMin: number, L: HtaLimits = HTA_LIMITS) => etMin >= L.firstMin && etMin <= L.lastMin
/** The 1 PM hours slot (one 15-minute cron tick). */
export const hoursSlot = (etMin: number, L: HtaLimits = HTA_LIMITS) => etMin >= L.hoursAtMin && etMin < L.hoursAtMin + 15
/** The once-a-day keys the log claims: one per person for rule 1, one per manager for rule 2. */
export const nameKey = (n: string) => String(n || '').toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
export const notStartedKey = (name: string) => 'ns:' + nameKey(name)
export const hoursKey = (manager: 'miami' | 'broward') => 'hours:' + manager
/** The kind of a held reason, numbers dropped ("only 5 min" → "only min"): the held log keeps one row per person, rule
 *  and kind per day, so an early "only 5 min" doesn't hide a later "guest not out yet" (Nico 12-30). */
export const reasonKind = (reason: string) => String(reason || '').replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60)
export const heldKey = (rule: string, key: string, reason: string) => `held:${rule}:${reasonKind(reason)}:${key}`.slice(0, 200)
/** First names, a last initial where two tracked people share one (same rule as the KPI lines). */
export function displayNames(names: string[]): Record<string, string> {
  const f = (n: string) => cap(String(n).trim().split(/\s+/)[0] || String(n).trim())
  const count: Record<string, number> = {}
  for (const n of names) { const k = f(n).toLowerCase(); count[k] = (count[k] || 0) + 1 }
  const out: Record<string, string> = {}
  for (const n of names) { const parts = String(n).trim().split(/\s+/); out[n] = count[f(n).toLowerCase()] > 1 && parts.length > 1 ? `${f(n)} ${parts[parts.length - 1][0].toUpperCase()}.` : f(n) }
  return out
}
/** LIVE ONLY (Vic 12-30): per-cleaner clocked time goes only to the market heads Jon named in desk_heads_kpi
 *  ({on:true, heads:[emails]}). A manager's Slack id must belong to one of those emails, or the alert is held. */
export function headAllowed(email: string | null | undefined, headsKpi: any): boolean {
  const e = String(email || '').trim().toLowerCase()
  return !!e && headsKpi?.on === true && Array.isArray(headsKpi?.heads) && headsKpi.heads.some((h: unknown) => String(h ?? '').trim().toLowerCase() === e)
}
/** May this manager get one more today? (counted in the log). */
export const underCap = (sentToday: number, L: HtaLimits = HTA_LIMITS) => sentToday < L.maxPerManager
/** The message body: test line (calibration), English, blank line, Spanish. The "Jon's AI assistant (Nico…)" label
 *  is added by lib/slack-label from the event key. */
export const bodyOf = (s: HtaSettings, managerName: string, t: { en: string; es: string }) => `${testLine(s, managerName)}${t.en}\n\n${t.es}`

// MATCHED BY FIRST NAME ONLY (Vic, PR 692): a close-first-name roster match can pin one person's clock on someone else.
// In calibration Jon sees the alert with a plain label; in live it is held, never sent to a manager.
export type FuzzyAction = 'send' | 'label' | 'hold'
export const fuzzyAction = (mode: HtaMode, fuzzy: boolean): FuzzyAction => (!fuzzy ? 'send' : mode === 'live' ? 'hold' : 'label')
export const FUZZY_REASON = 'matched by first name only'
export function withFuzzyNote(t: { en: string; es: string }, names: string[]): { en: string; es: string } {
  const n = names.map(first).filter(Boolean)
  if (!n.length) return t
  const list = n.join(', ')
  return { en: `${t.en}\nMatched by first name: ${list}. Check before acting.`, es: `${t.es}\nCoincidencia solo por nombre: ${list}. Verificar antes de actuar.` }
}

// ---- NO DOUBLE ALERT (Hazel 12-31) -----------------------------------------------------------------------------------
/** When the "guest within 3 hours, clean not started" alert (slack-alerts late_cleans) already went to the SAME recipient
 *  today naming the same clean, the not-started alert is held and logged with this reason. Only that alert counts. */
export const COVERED_REASON = 'covered by arrival alert'
export type ArrivalPost = { units: string[]; to: string[] }
const unitKey = (u: string | null | undefined) => String(u || '').toLowerCase().replace(/[^a-z0-9]+/g, '')   // "17 West 409" = "17WEST 409", "1705 2" = "1705/2"
/** late_cleans group keys: late_cleans:<area>[:<dept>]:<YYYY-MM-DD>:<8 hex>:<unit>|<unit>... Units only when the day matches. */
export function arrivalUnits(groupKey: string, day: string): string[] | null {
  const m = /^late_cleans:.*?:(\d{4}-\d{2}-\d{2}):[0-9a-f]{8}:(.*)$/.exec(String(groupKey || ''))
  if (!m || m[1] !== day) return null
  return m[2].split('|').map(x => x.trim()).filter(Boolean)
}
export function coveredByArrival(unit: string | null | undefined, recipient: string | null | undefined, posts: ArrivalPost[]): boolean {
  const u = unitKey(unit)
  if (!u || !recipient) return false
  return posts.some(p => p.to.includes(recipient) && p.units.some(x => unitKey(x) === u))
}
/** For the log (Nico 12-31): did any arrival post today name this clean, and whom did it reach? null = none named it. */
export function arrivalMatch(unit: string | null | undefined, posts: ArrivalPost[]): { tagged: string[] } | null {
  const u = unitKey(unit)
  if (!u) return null
  const hits = posts.filter(p => p.units.some(x => unitKey(x) === u))
  return hits.length ? { tagged: Array.from(new Set(hits.flatMap(p => p.to))) } : null
}
