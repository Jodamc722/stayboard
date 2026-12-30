// INACTIVITY FLAGS (screensaver v2 PR B2; Jon 12-11 5:57 PM "It should flag inactivity too", 5:58 PM "Send to me,
// and their supervisors", "If clocked in"). Spec: /mnt/project-files/screensaver/screensaver-v2-spec.md, PR B2.
// Pure rules, no imports (lib/__tests__/saver-inactivity.test.mjs). The loader and the Slack hand-off are
// lib/saver-inactivity.ts; the board shows the same flags to Jon and leaders only, never the TV.
//
// Flags:
//   idle     clocked in (Homebase) at least idleGraceMin (45, the drive to the first unit) and no Breezeway task
//            started or finished for >= idleMin (90, Hazel 12-12: timers are often tapped late)  → board + DM
//   long     a task running >= longX (2) x the usual time for that kind of task in that size of home (30-day
//            median of tasks >= medianMinMin (20) minutes, so timer junk doesn't drag it down), and at least
//            longMinClean (60) minutes for departure cleans, longMinMin (45) for anything else   → board + DM
//   noclock  shift started >= noClockInMin (20) ago, no clock-in, tasks waiting → BOARD ONLY, never sent
// Only people with Breezeway tasks today are looked at (no tasks = nothing to measure). Only CLOCKED-IN people are
// ever sent. Wording is neutral (Hospitality rule; Hazel: "check in on", a check-in, not a strike): first name,
// the fact and the time, no blame words. At most ONE DM per person per day (claimKey). Mode 'calibration' sends to
// Jon only (no supervisors) while Hazel tunes it against real days.

// HAZEL'S CALIBRATION (12-14, Dec 12-14: 13 of 18 flags false): staleMin 8 h → 4 h, a timer is also "left running"
// when it started on an earlier day or the person has started another task since, and a cleaner whose day is only
// departure cleans starts the idle clock at cleanStartH (11 AM, when cleans can start) if they clocked in earlier.
// Supervisors who work mostly off Breezeway (hk_kpi_alerts.outsideBreezeway) are never flagged.
export type Thresholds = { idleMin: number; idleGraceMin: number; longX: number; longMinMin: number; longMinClean: number; medianMinMin: number; noClockInMin: number; startH: number; endH: number; staleMin: number; cleanStartH: number }
export const DEFAULT_THRESHOLDS: Thresholds = { idleMin: 90, idleGraceMin: 45, longX: 2, longMinMin: 45, longMinClean: 60, medianMinMin: 20, noClockInMin: 20, startH: 9, endH: 18, staleMin: 240, cleanStartH: 11 }
export type Mode = 'off' | 'calibration' | 'live'
export type Settings = { mode: Mode; jon: string | null; miami: string | null; broward: string | null; thresholds: Thresholds }

export const isSlackUserId = (x: unknown): x is string => typeof x === 'string' && /^U[A-Z0-9]{6,14}$/.test(x)
/** saver_inactivity (Hazel tunes it), with recipients falling back to the HK KPI alert recipients. Jon said it goes
 *  live on merge, so a missing row means 'live'; 'calibration' = Jon only; only an explicit mode 'off' stops it. */
export function settingsFrom(s: any, hk: any, jonDefault: string): Settings {
  const t: any = { ...DEFAULT_THRESHOLDS }
  const st = s && typeof s.thresholds === 'object' ? s.thresholds : {}
  for (const k of Object.keys(DEFAULT_THRESHOLDS) as (keyof Thresholds)[]) { const v = Number(st[k]); if (Number.isFinite(v) && v > 0) t[k] = v }
  const pick = (k: 'jon' | 'miami' | 'broward') => isSlackUserId(s?.[k]) ? s[k] : isSlackUserId(hk?.[k]) ? hk[k] : null
  return { mode: s?.mode === 'off' ? 'off' : s?.mode === 'calibration' ? 'calibration' : 'live', jon: pick('jon') || (isSlackUserId(jonDefault) ? jonDefault : null), miami: pick('miami'), broward: pick('broward'), thresholds: t }
}
/** Who gets a person's DM: always Jon, plus that market's supervisor. Palm Beach (North) rides with Broward.
 *  Garden Hotel and anything unplaced: Jon only until Jon names someone. Never a channel. */
export function recipientsFor(s: Settings, market: string | null): string[] {
  if (s.mode === 'calibration') return [s.jon].filter(isSlackUserId)
  const sup = market === 'Miami' ? s.miami : market === 'Broward' || market === 'North' ? s.broward : null
  return Array.from(new Set([s.jon, sup].filter(isSlackUserId)))
}
/** Inside the sending hours (ET minutes since midnight). */
export const inHours = (etMin: number, t: Thresholds) => etMin >= t.startH * 60 && etMin < t.endH * 60

export type PTask = { id: string; kind: string; size: string; unit: string; name: string; started_at: string | null; finished_at: string | null; status?: string | null }
export type PIn = { name: string; market: string | null; clockIn: string | null; open: boolean; shiftStart: string | null; tasks: PTask[]; outside?: boolean; fuzzy?: boolean }
export type Flag = { key: string; person: string; kind: 'idle' | 'long' | 'noclock'; who: string; market: string | null; minutes: number; send: boolean; line: string; usual?: number }

const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || 'Someone'
const done = (t: PTask) => !!t.finished_at || /finish|complete|closed|approved/i.test(String(t.status || ''))
const running = (t: PTask) => !done(t) && !!t.started_at
/** "1h 40m", "45m". */
export function dur(min: number): string { const m = Math.max(0, Math.round(min)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') }
/** "9:30 AM" in ET. */
export function clock(iso: string | null): string {
  if (!iso) return '–'
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '–' }
}
/** The usual minutes for a kind of task in a size of home: the 30-day median, then the kind's median. */
export function usualMinutes(medians: Record<string, number>, kind: string, size: string): number | null {
  return medians[kind + '|' + size] ?? medians[kind + '|*'] ?? null
}
/** Medians from finished tasks: [{kind, size, minutes}] → { 'clean|2': 84, 'clean|*': 80 }. Needs 5 per bucket.
 *  Tasks under minMin (20) minutes are timer junk (started late or start+finish tapped together) and are left out. */
export function mediansOf(rows: { kind: string; size: string; minutes: number }[], minN = 5, minMin = DEFAULT_THRESHOLDS.medianMinMin): Record<string, number> {
  const by: Record<string, number[]> = {}
  for (const r of rows) { if (!(r.minutes >= minMin && r.minutes < 600)) continue; (by[r.kind + '|' + r.size] ||= []).push(r.minutes); (by[r.kind + '|*'] ||= []).push(r.minutes) }
  const out: Record<string, number> = {}
  for (const [k, l] of Object.entries(by)) { if (l.length < minN) continue; const s = l.sort((a, b) => a - b); const i = Math.floor(s.length / 2); out[k] = s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2 }
  return out
}

/** A timer someone left running (Hazel 12-14): open for staleMin (4 h) or more, started before today (ET), or the
 *  same person started another task after it. It goes in the staff email as "timer left running", never a check-in. */
export function leftRunning(p: Pick<PIn, 'tasks'>, now: number, dayStartMs: number | null, t: Thresholds = DEFAULT_THRESHOLDS): PTask[] {
  const ms = (x: string | null) => (x ? Date.parse(x) : NaN)
  return p.tasks.filter(x => {
    if (!running(x)) return false
    const st = ms(x.started_at)
    if (!Number.isFinite(st)) return false
    if ((now - st) / 60000 >= t.staleMin) return true
    if (dayStartMs != null && st < dayStartMs) return true
    return p.tasks.some(o => o.id !== x.id && Number.isFinite(ms(o.started_at)) && ms(o.started_at) > st)
  })
}

/** One person's flags right now. The episode key changes when they start or finish anything, so one DM per episode.
 *  dayStartMs = today's ET midnight (for timers carried over from an earlier day and the 11 AM clean start). */
export function flagsFor(p: PIn, now: number, medians: Record<string, number>, t: Thresholds = DEFAULT_THRESHOLDS, dayStartMs: number | null = null): Flag[] {
  if (!p.tasks.length || p.outside) return []
  const out: Flag[] = []
  const who = first(p.name), mk = p.market ? ' (' + p.market + ')' : '', person = p.name.trim().toLowerCase()
  const doneN = p.tasks.filter(done).length
  const today = 'Today: ' + doneN + ' of ' + p.tasks.length + ' done.'
  const ms = (x: string | null) => (x ? Date.parse(x) : NaN)
  // STALE TASKS ARE LEFT OUT (Jon 2026-12-13, Slack noise audit: a deep clean open 24 h and a glitch open 27 h were
  // flagged as people running long). A task started over staleMin (8 h) ago and never finished is a task someone
  // forgot to close, not a person to check in on: it is neither "running long" nor activity that hides an idle stretch.
  const left = new Set(leftRunning(p, now, dayStartMs, t).map(x => x.id))
  const stale = (x: PTask) => left.has(x.id)
  const live = (x: PTask) => running(x) && !stale(x)
  // Departure cleans can't start before 11 AM: for a cleans-only day the idle clock starts at the later of clock-in and 11.
  const cleansOnly = p.tasks.every(x => x.kind === 'clean')
  const from = p.clockIn ? Math.max(ms(p.clockIn), cleansOnly && dayStartMs != null ? dayStartMs + t.cleanStartH * 3600000 : -Infinity) : NaN
  if (p.open && p.clockIn) {
    // idle: nothing started or finished since max(clock-in, last start/finish), and nothing running
    if (!p.tasks.some(live) && p.tasks.some(x => !done(x) && !stale(x)) && (now - from) / 60000 >= t.idleGraceMin) {
      const marks = [from, ...p.tasks.filter(x => !stale(x)).flatMap(x => [ms(x.started_at), ms(x.finished_at)])].filter(Number.isFinite).filter(x => x <= now)
      const last = Math.max(...marks)
      const mins = (now - last) / 60000
      if (Number.isFinite(last) && mins >= t.idleMin) out.push({
        key: 'idle|' + person + '|' + new Date(last).toISOString(), person, kind: 'idle', who, market: p.market, minutes: Math.round(mins), send: true,
        line: `Check in on ${who}${mk}: no task activity since ${clock(new Date(last).toISOString())} (${dur(mins)}), clocked in at ${clock(p.clockIn)}. ${today}`,
      })
    }
    for (const x of p.tasks.filter(live)) {
      const usual = usualMinutes(medians, x.kind, x.size)
      const mins = (now - ms(x.started_at)) / 60000
      if (usual && Number.isFinite(mins) && mins >= Math.max(x.kind === 'clean' ? t.longMinClean : t.longMinMin, t.longX * usual)) out.push({
        key: 'long|' + person + '|' + x.id, person, kind: 'long', who, market: p.market, minutes: Math.round(mins), usual: Math.round(usual), send: true,
        line: `Check in on ${who}${mk}: on ${x.name} at ${x.unit} since ${clock(x.started_at)} (${dur(mins)}, usually about ${dur(usual)}). ${today}`,
      })
    }
  } else if (!p.clockIn && p.shiftStart && p.tasks.some(x => !done(x))) {
    const mins = (now - ms(p.shiftStart)) / 60000
    if (Number.isFinite(mins) && mins >= t.noClockInMin) out.push({
      key: 'noclock|' + person + '|' + p.shiftStart, person, kind: 'noclock', who, market: p.market, minutes: Math.round(mins), send: false,
      line: `${who}${mk}: shift started ${clock(p.shiftStart)}, no clock-in yet, ${p.tasks.filter(x => !done(x)).length} tasks waiting.`,
    })
  }
  return out
}
/** Crew roll-up per market: how many of the people with tasks today started or finished something in the last 30 min. */
export function crewRollup(people: PIn[], now: number): { market: string; active: number; total: number }[] {
  const by: Record<string, { active: number; total: number }> = {}
  for (const p of people) {
    if (!p.tasks.length || !p.market) continue
    const r = (by[p.market] ||= { active: 0, total: 0 }); r.total++
    if (p.tasks.some(x => (x.started_at && !x.finished_at) || [x.started_at, x.finished_at].some(d => d && now - Date.parse(d) <= 30 * 60000))) r.active++
  }
  return Object.entries(by).map(([market, v]) => ({ market, ...v })).sort((a, b) => a.market.localeCompare(b.market))
}
/** The log/claim key: one DM per person per day (Hazel 12-12), whatever the episode. */
export const claimKey = (f: Pick<Flag, 'person'>) => 'person|' + f.person
/** The flags still to send: send-able, that person not DM'd yet today, one per person (longest first). */
export function toSend(flags: Flag[], logged: Set<string>): Flag[] {
  const seen = new Set<string>()
  return flags.filter(f => f.send).sort((a, b) => b.minutes - a.minutes).filter(f => {
    const k = claimKey(f); if (logged.has(k) || logged.has(f.key) || seen.has(k)) return false; seen.add(k); return true
  })
}
