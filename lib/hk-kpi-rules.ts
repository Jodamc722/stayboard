// LIVE HOUSEKEEPING KPI — the rules (Jon 2026-12-11: "if cleans run long or the team's load runs high, notify Slack";
// spec: /mnt/project-files/team-briefs/kpi-tracker/live-housekeeping-kpi-spec.md). Pure and import-free so
// lib/__tests__/hk-kpi.test.mjs runs it. The loader and the Slack hand-off live in lib/hk-kpi.ts.
//
// Standard = the same KPI as the morning plan: P&L labor cost per clean ÷ pay per hour (lib/clean-rates priceClean).
// Four triggers, one rollup per market per run, nothing said twice in a day unless it got worse:
//   1. ⏱ a clean running past 1.5 × its KPI time and at least 30 min over
//   2. ⚡ a same-day turn not started by 12 PM, or projected to finish after 3:30 PM
//   3. the team's remaining KPI hours above its remaining capacity (11 AM and 1 PM only)
//   4. cleans still unassigned at 10 AM
//   5. 🕒 the team over its KPI hours (Jon 2026-12-11: "indicators if team is working over hours, flag me for now but
//      eventually the supervisors"): Homebase clocked hours vs KPI hours per market, week to date (> 10%) and today
//      once the day closes (> 15%). Team level, never a name; once a day at most (overHours, below).
// UNITS, TIMES AND NUMBERS ONLY (Theo's rule, Security): never a person's name, a task title or a note. One exception,
// at Jon's own ask (12-13): the per-cleaner and staff lines (lib/hk-kpi-people) carry FIRST names, in the DM to Jon only
// while calibrating; the log keeps their lines without the name.

export type HkClean = {
  id: string
  unit: string
  kpiMin: number            // KPI minutes for this clean (0 = no standard: owner-cleaned / outsourced)
  startedAt: number | null  // ms
  done: boolean
  unassigned: boolean
  sameDay: boolean          // a guest arrives today
  arrival?: string          // "4:00 PM"
}
export type HkThresholds = {
  longFactor: number        // 1.5
  longMinOver: number       // 30
  notStartedBy: number      // minutes of the ET day: 12:00 PM = 720
  finishBy: number          // 3:30 PM = 930
  unassignedAt: number      // 10:00 AM = 600
  teamChecks: number[]      // [660, 780] = 11 AM, 1 PM
  dayEnd: number            // 5:00 PM = 1020
  start: number             // 9:00 AM = 540, first run
  overWeekPct: number       // 10: week to date more than 10% over KPI hours
  overDayPct: number        // 15: the closed day more than 15% over
  overCheckAt: number       // 5:00 PM = 1020: the one run a day that checks hours (the day has closed)
}
export const DEFAULT_THRESHOLDS: HkThresholds = { longFactor: 1.5, longMinOver: 30, notStartedBy: 720, finishBy: 930, unassignedAt: 600, teamChecks: [660, 780], dayEnd: 1020, start: 540, overWeekPct: 10, overDayPct: 15, overCheckAt: 1020 }

export type Trigger = 'long' | 'turn' | 'team' | 'unassigned' | 'over' | 'pace' | 'person' | 'early_in' | 'shift_long'
/** level: a task already said at a level is said again only at a higher one ("long" → "past 3:30" is worse). */
/** log: what the log keeps when the line names a person (per-cleaner lines keep the line without the name). */
export type HkItem = { key: string; trigger: Trigger; level: number; en: string; es: string; urgent: boolean; log?: string; notStarted?: boolean; arrivalMin?: number | null }
export type HkTeam = { leftH: number; capH: number; pct: number; people: number }

export const slackEscape = (s: string): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** A Slack user id, and nothing else: no channels (C), groups (G) or DM ids (D). */
export const isSlackUserId = (s: unknown): s is string => typeof s === 'string' && /^U[A-Z0-9]{6,}$/.test(s)

/** Minutes since ET midnight for a moment. */
export function etMinutes(ms: number): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))
  const h = Number(p.find(x => x.type === 'hour')?.value || 0), m = Number(p.find(x => x.type === 'minute')?.value || 0)
  return h * 60 + m
}
/** 930 → "3:30 PM"; 960 → "4 PM". */
export function clock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440
  const h = Math.floor(m / 60), mm = m % 60, h12 = h % 12 || 12
  return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`
}
/** "4:00 PM" → 960; unknown → null. */
export function parseClock(s?: string | null): number | null {
  const m = String(s || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([AP])\.?M\.?$/i)
  if (!m) return null
  const h = Number(m[1]) % 12 + (/p/i.test(m[3]) ? 12 : 0)
  return h * 60 + Number(m[2] || 0)
}
/** 70 → "1 h 10 m"; 45 → "45 m". */
export function dur(min: number): string {
  const m = Math.max(0, Math.round(min)), h = Math.floor(m / 60), r = m % 60
  return h ? `${h} h${r ? ' ' + r + ' m' : ''}` : `${r} m`
}
const r1 = (n: number) => Math.round(n * 10) / 10

/** Everything worth saying right now, before de-duplication against what was already said today. */
export function evaluate(o: { cleans: HkClean[]; people: number; shiftHours: number; nowMs: number; t?: Partial<HkThresholds> }): { items: HkItem[]; team: HkTeam } {
  const t = { ...DEFAULT_THRESHOLDS, ...(o.t || {}) }
  const now = etMinutes(o.nowMs)
  const items: HkItem[] = []
  const open = o.cleans.filter(c => !c.done)

  for (const c of open) {
    const u = slackEscape(c.unit)
    // 2. ⚡ same-day turn at risk
    if (c.sameDay && c.kpiMin > 0) {
      const arr = parseClock(c.arrival)
      const guest = arr != null ? clock(arr) : ''
      const projEnd = etMinutes((c.startedAt ?? o.nowMs) + c.kpiMin * 60000)
      if (!c.startedAt && now >= t.notStartedBy) {
        items.push({ key: c.id, trigger: 'turn', level: 2, urgent: true, notStarted: true, arrivalMin: arr,
          en: `⚡ ${u}: not started${guest ? ', guest at ' + guest : ''}`, es: `no empezada${guest ? ', llega a las ' + guest : ''}` })
        continue
      }
      if (projEnd > t.finishBy) {
        items.push({ key: c.id, trigger: 'turn', level: 2, urgent: true, notStarted: !c.startedAt, arrivalMin: arr,
          en: `⚡ ${u}: ${c.startedAt ? 'projected finish' : 'not started, would finish'} ${clock(projEnd)}${guest ? ', guest at ' + guest : ''}`,
          es: `terminaría ${clock(projEnd)}${guest ? ', llega a las ' + guest : ''}` })
        continue
      }
    }
    // 1. ⏱ running long
    if (c.startedAt && c.kpiMin > 0) {
      const elapsed = (o.nowMs - c.startedAt) / 60000
      const over = elapsed - c.kpiMin
      if (elapsed > c.kpiMin * t.longFactor && over >= t.longMinOver) {
        items.push({ key: c.id, trigger: 'long', level: 1, urgent: false, en: `⏱ ${u}: ${dur(over)} over standard`, es: `${dur(over)} sobre el estándar` })
      }
    }
  }

  // 3. team running high (remaining KPI hours vs remaining capacity), at the 11 AM and 1 PM runs only
  let leftMin = 0
  for (const c of open) {
    if (!(c.kpiMin > 0)) continue
    leftMin += c.startedAt ? Math.max(0, c.kpiMin - (o.nowMs - c.startedAt) / 60000) : c.kpiMin
  }
  const hoursLeft = Math.max(0, Math.min(o.shiftHours, (t.dayEnd - now) / 60))
  const capH = r1(o.people * hoursLeft), leftH = r1(leftMin / 60)
  const pct = capH > 0 ? Math.round(leftH / capH * 100) : (leftH > 0 ? 999 : 0)
  const team: HkTeam = { leftH, capH, pct, people: o.people }
  const slot = t.teamChecks.find(s => now >= s && now < s + 30)
  if (slot != null && leftH > 0 && pct > 100) {
    const avgMin = open.filter(c => c.kpiMin > 0).reduce((a, c) => a + c.kpiMin, 0) / Math.max(1, open.filter(c => c.kpiMin > 0).length)
    const move = Math.max(1, Math.ceil(((leftH - capH) * 60) / Math.max(30, avgMin)))
    items.push({ key: 'team:' + slot, trigger: 'team', level: 1, urgent: false,
      en: `Team: ${leftH} h left / ${capH} h capacity (${pct}%) · consider moving ${move} ${move === 1 ? 'clean' : 'cleans'}`,
      es: `equipo: ${leftH} h pendientes / ${capH} h disponibles (${pct}%)` })
  }

  // 4. still unassigned at 10 AM (one line)
  const un = open.filter(c => c.unassigned)
  if (now >= t.unassignedAt && un.length) {
    const names = un.slice(0, 6).map(c => slackEscape(c.unit)).join(', ') + (un.length > 6 ? ` +${un.length - 6}` : '')
    items.push({ key: 'unassigned:' + un.map(c => c.id).sort().join(','), trigger: 'unassigned', level: 1, urgent: false,
      en: `📋 ${un.length} ${un.length === 1 ? 'clean' : 'cleans'} still unassigned: ${names}`, es: `${un.length} sin asignar` })
  }
  return { items, team }
}

/** One market's hours: clocked (Homebase) against the KPI (P&L labor KPI on rev cleans), for a span. */
export type HoursRow = { label: string; hours: number; kpiHours: number; note?: string; excluded?: { unassigned: number; noCheckout: number; moved: number } }
/** "(not counted: 3 unassigned, 1 no checkout, 1 moved)", only the nonzero parts; '' when nothing was left out (Hazel 12-12). */
export function excludedTail(x: HoursRow['excluded'], lang: 'en' | 'es' = 'en'): string {
  if (!x) return ''
  const n = [Number(x.unassigned) || 0, Number(x.noCheckout) || 0, Number(x.moved) || 0]
  if (lang === 'es') {
    // Joy 12-12: "limpieza(s)" once, on the first item; counts agree (1 movida / 2 movidas).
    const parts: string[] = []
    const noun = (k: number) => (parts.length ? '' : (k === 1 ? 'limpieza ' : 'limpiezas '))
    if (n[0]) parts.push(`${n[0]} ${noun(n[0])}sin asignar`)
    if (n[1]) parts.push(`${n[1]} ${noun(n[1])}sin salida de huésped`)
    if (n[2]) parts.push(`${n[2]} ${noun(n[2])}${n[2] === 1 ? 'movida' : 'movidas'} a otro día`)
    return parts.length ? ` (no se cuentan: ${parts.join(', ')})` : ''
  }
  const parts = [[n[0], 'unassigned'], [n[1], 'no checkout'], [n[2], 'moved']].filter(([k]) => Number(k) > 0).map(([k, l]) => `${k} ${l}`)
  return parts.length ? ` (not counted: ${parts.join(', ')})` : ''
}  // the HoursRow note is shown after the line (North: KPI covers revenue cleans only, Hazel)
/** 5. 🕒 TEAM OVER HOURS. Only at the overCheckAt run (one 30-min slot a day), so it is said once a day at most; the
 *  key carries the day, so tomorrow is a new line. A market with no KPI hours is skipped (nothing to compare with). */
export function overHours(o: { day: string; nowMs: number; week: HoursRow[]; today: HoursRow[]; t?: Partial<HkThresholds> }): HkItem[] {
  const t = { ...DEFAULT_THRESHOLDS, ...(o.t || {}) }
  const now = etMinutes(o.nowMs)
  if (!(now >= t.overCheckAt && now < t.overCheckAt + 30)) return []
  const out: HkItem[] = []
  const check = (rows: HoursRow[], span: 'week' | 'day', limit: number) => {
    for (const r of rows) {
      if (!(r.kpiHours > 0) || !(r.hours > 0)) continue
      const pct = Math.round((r.hours / r.kpiHours - 1) * 100)
      if (pct <= limit) continue
      const lab = slackEscape(r.label), h = Math.round(r.hours), k = Math.round(r.kpiHours)
      out.push({ key: `over:${span}:${r.label}:${o.day}`, trigger: 'over', level: 1, urgent: false,
        en: `🕒 ${lab} ${span === 'week' ? 'week to date' : 'today'}: ${h} h worked / ${k} h KPI (+${pct}%)${r.note ? ` (${slackEscape(r.note)})` : ''}${excludedTail(r.excluded)}`,
        es: `${span === 'week' ? 'semana' : 'hoy'}: ${h} h trabajadas / ${k} h KPI (+${pct}%)${excludedTail(r.excluded, 'es')}` })
    }
  }
  check(o.week, 'week', t.overWeekPct)
  check(o.today, 'day', t.overDayPct)
  return out
}

/** Drop what was already said today at the same or a higher level. */
export function newItems(items: HkItem[], said: { key: string; level: number }[]): HkItem[] {
  const best = new Map<string, number>()
  for (const s of said) best.set(s.key, Math.max(best.get(s.key) || 0, s.level))
  return items.filter(i => i.level > (best.get(i.key) || 0))
}

/** One post per market per hour, except a ⚡ turn at risk, which goes now. */
export function mayPost(items: HkItem[], lastSentMs: number | null, nowMs: number): boolean {
  if (!items.length) return false
  if (items.some(i => i.urgent)) return true
  return lastSentMs == null || nowMs - lastSentMs >= 60 * 60000
}

/** CALIBRATION = TWO DIGESTS A DAY (Jon 2026-12-13, Slack noise audit: about 8 DMs a day, in two languages, that
 *  only Jon reads). While the KPI goes to Jon only, it is one rollup at 1 PM and one at 5 PM ET, English only. The
 *  live mode (supervisors) keeps its own cadence and both languages. Slots are ET minutes; a slot is 30 min wide
 *  (the cron runs at :03 and :33). */
export const CALIBRATION_SLOTS = [780, 1020]
export const inCalibrationSlot = (nowMin: number) => CALIBRATION_SLOTS.some(m => nowMin >= m && nowMin < m + 30)

/** The rollup: header, one line per item (urgent first), the data note. Every unit already escaped. */
export function rollupText(market: string, nowMs: number, items: HkItem[], otherTracked = 0, lang: 'both' | 'en' = 'both'): string {
  const order: Record<Trigger, number> = { turn: 0, long: 1, pace: 2, shift_long: 2, early_in: 3, team: 3, unassigned: 4, over: 5, person: 6 }
  const lines = items.slice().sort((a, b) => order[a.trigger] - order[b.trigger]).map(i => lang === 'en' || !i.es ? i.en : `${i.en} · ${i.es}`)
  const n = Math.max(0, Math.floor(Number(otherTracked) || 0))
  const foot = 'Breezeway data up to 30 min behind · Standard = P&L labor KPI on rev cleans' + (n ? ` · +${n} other ${n === 1 ? 'task' : 'tasks'} tracked, not counted` : '')
  return [`*${slackEscape(market)} · ${clock(etMinutes(nowMs))} · Housekeeping KPI*`, ...lines, `_${foot}_`].join('\n')
}

export type HkMode = 'off' | 'calibration' | 'live'
export type HkSettings = { mode: HkMode; jon: string | null; miami: string | null; broward: string | null; thresholds?: Partial<HkThresholds> }
/** Who gets a market's rollup: calibration → Jon only; live → that market's supervisor; off or anything else → nobody. */
export function recipientFor(s: HkSettings | null | undefined, market: string): string | null {
  if (!s) return null
  const id = s.mode === 'calibration' ? s.jon : s.mode === 'live' ? (/miami/i.test(market) ? s.miami : /broward/i.test(market) ? s.broward : null) : null
  return isSlackUserId(id) ? id : null
}

/** Team = today's Homebase housekeeping shifts for this market's people, else distinct cleaners on today's cleans. */
export function teamOf(o: {
  assignees: string[][]                                    // per clean, the assignee names (unassigned = [])
  shifts: { name: string; department?: string | null; role?: string | null; open?: boolean; startAt?: string | null }[]
  roster: string[]                                         // this market's housekeeping people
  matches: (a: string, b: string) => boolean
}): { people: number; source: 'homebase' | 'breezeway' } {
  const bw = new Set<string>()
  const bwNames: string[] = []
  for (const ppl of o.assignees) for (const n of ppl) { const k = String(n || '').trim().split(/\s+/)[0].toLowerCase(); if (k && !bw.has(k)) { bw.add(k); bwNames.push(String(n).trim()) } }
  const hb = new Set<string>()
  for (const s of o.shifts) {
    if (s.open || !s.startAt) continue
    if (!/housekeep|clean|limpie|turnover/i.test(String(s.department || '') + ' ' + String(s.role || ''))) continue
    if (o.roster.some(r => o.matches(s.name, r)) || bwNames.some(b => o.matches(s.name, b))) hb.add(String(s.name).toLowerCase())
  }
  return hb.size ? { people: hb.size, source: 'homebase' } : { people: bw.size, source: 'breezeway' }
}
