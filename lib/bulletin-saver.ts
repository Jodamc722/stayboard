// THE BULLETIN SCREENSAVER (Jon, 2026-12-09 10:15 PM ET: "Pop up is bad, make it more of like a
// screensaver mode vs a pop up"). Spec: /mnt/project-files/bulletin/bulletin-revamp-spec.md, last section.
// The rules here are plain and tested (lib/__tests__/bulletin-saver.test.mjs); no imports, so the node
// tests load this file as it is. The drawing lives in components/command/Screensaver.tsx.

export type SaverMode = 'team' | 'leader'
// THE APPROVED LOOK (Jon, 2026-12-10, mockup https://claude.ai/artifact/JtJZcQE56vqSdqxkxF7Zx4): four main
// scenes. 1 Today (everyone), 2 Guests and phones (leaders), 3 Who's working (leaders), 4 Wins and guest
// love (everyone). People news, leader posts and arrivals-before-clean follow in the same look when they
// have something to say.
export type SceneKey =
  | 'today' | 'reviews' | 'wins' | 'people' | 'posts'   // everyone
  | 'bigdates' | 'kpis' | 'everybody'                   // everyone (v2 A2: no dollars; the rates on big dates are Jon only)
  | 'guests' | 'staff' | 'arrivals' | 'inactivity'      // leaders only (inactivity: v2 B2, never the TV)
  | 'forecast'                                          // Jon only (v2, 12-11: "Everyone else should not have that")
  | 'numbers' | 'ops'                                   // v3 (12-14): the big-number wall and Ops watch, everyone

/** Scene order. Leaders see the mockup's 1-2-3-4 order; the team sees 1 and 4, then the extras. */
// v2 (spec /mnt/project-files/screensaver/screensaver-v2-spec.md, PR A): forecast (Jon only) and reviews join.
// v3 (Jon 12-14 "Do it", spec /mnt/project-files/screensaver/screensaver-v3-spec.md): the big-number wall opens the loop,
// Ops watch follows Today by building. #everybody, quotes and tips are gone; the wall and Ops watch replace the KPI,
// wins, guests and arrivals scenes. Leaders add Who's working and Needs a check-in; Jon adds the month.
export const SCENE_ORDER: SceneKey[] = ['numbers', 'today', 'ops', 'reviews', 'bigdates', 'people', 'posts', 'staff', 'inactivity', 'forecast']
export const LEADER_ONLY: SceneKey[] = ['guests', 'staff', 'arrivals', 'forecast', 'inactivity']
/** Scenes that need the owner's own data. The data comes from an owner-only API, so nobody else ever has it;
 *  this list is the second lock: the scene never shows on the TV, whatever the data says. */
export const JON_ONLY: SceneKey[] = ['forecast']
/** Seconds each scene stays up (spec: 12 to 15 s). */
export const SCENE_SECONDS = 13

/** The label in the top right corner of each scene. */
export const SCENE_LABEL: Record<SceneKey, string> = {
  today: 'Today · Hoy', guests: 'Guests · leaders', staff: 'Who’s working · leaders', wins: 'Wins · Logros',
  people: 'Our people · Nuestro equipo', posts: 'From the leaders', arrivals: 'Arrivals · leaders',
  forecast: 'This month · Jon only', reviews: 'Guest reviews · Reseñas',
  inactivity: 'Needs a check-in · leaders', bigdates: 'Big dates · Fechas clave', kpis: 'This week · Esta semana', everybody: '#everybody',
  numbers: 'The numbers · Los números', ops: 'Ops watch · what needs action now',
}

/** What each scene needs to have something to say. A scene with nothing is skipped, never shown empty. */
export type SceneData = {
  hasToday: boolean
  buildings: number; wins: number; named: number; top: number; love: number
  hires: number; birthdays: number; hasTip: boolean; hasQuote: boolean; posts: number
  hasLive: boolean; arrivalsBeforeClean: number; staff: number
  /** v2: the owner-only month read loaded (null/false for everyone else), and the reviews board has a number. */
  hasForecast?: boolean; reviews?: number; monthBirthdays?: number
  /** v2 A2: big dates with a number, KPI tiles with fresh data, #everybody posts that passed the filter. */
  bigDates?: number; kpis?: number; everybody?: number
  /** v2 B2: inactivity flags (leaders only; the API refuses everyone else). */
  inactivity?: number
  /** v3: markets on the big-number wall (0 = no wall), Ops watch tiles in the All view. */
  wallMarkets?: number; opsTiles?: number
}

/** The scenes to cycle, in order. Leaders get the live scenes too. "Needs a hand" is never here. */
export function scenesFor(mode: SaverMode, x: SceneData, opts: { tv?: boolean } = {}): SceneKey[] {
  const has: Record<SceneKey, boolean> = {
    today: x.hasToday,
    guests: x.hasLive,
    staff: x.hasLive && x.staff > 0,
    wins: x.hasToday && (x.love > 0 || x.wins > 0 || x.named > 0 || x.top > 0),
    // v3: tips and quotes are gone; people is birthdays and new hires only
    people: x.hires > 0 || x.birthdays > 0 || (x.monthBirthdays || 0) > 0,
    posts: x.posts > 0,
    arrivals: x.hasToday && x.arrivalsBeforeClean > 0,
    forecast: !!x.hasForecast,
    reviews: (x.reviews || 0) > 0,
    bigdates: (x.bigDates || 0) > 0,
    kpis: (x.kpis || 0) >= 2,
    everybody: (x.everybody || 0) > 0,
    inactivity: (x.inactivity || 0) > 0,
    numbers: (x.wallMarkets || 0) > 0,
    ops: (x.opsTiles || 0) > 0,
  }
  return SCENE_ORDER.filter(k => has[k] && (mode === 'leader' || LEADER_ONLY.indexOf(k) < 0) && !(opts.tv && (JON_ONLY.indexOf(k) >= 0 || k === 'inactivity')))
}

/** Seconds a scene stays up: the wall and Ops watch give each market 15 s; the rest SCENE_SECONDS. */
export function sceneSecondsFor(k: SceneKey, markets: number): number {
  return (k === 'numbers' || k === 'ops') && markets > 0 ? 15 * markets : SCENE_SECONDS
}

/** A ring's fill, 0 to 100, safe for a zero total. */
export function ringPct(done: number, total: number): number {
  if (!(total > 0) || !(done > 0)) return 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

// ── idle start: an opt-in tick on the band ───────────────────────────────────────────────────────
// Jon, 2026-12-10: "Screensaver should be a mode you select". It starts from the band's "Screensaver
// mode" button. Idle start is OFF for everyone, leaders included, unless this browser ticked it.
// The key moved to v2 so the old default (10 minutes for leaders, saved by nobody) can't switch it on.
export const IDLE_KEY = 'lh.bulletin.idle.v2'
export const IDLE_AFTER_MIN = 10
/** Minutes before the screensaver takes over Today. 0 = off, the default for everyone. */
export function idleMinutes(stored: string | null | undefined): number {
  return stored === '1' ? IDLE_AFTER_MIN : 0
}

// ── dismiss ──────────────────────────────────────────────────────────────────────────────────────
/** Mouse moves in the first 2 s are ignored; after that a move must travel this far to count. */
export const JITTER_MS = 2000
export const MOVE_PX = 24
export type DismissEvent = { kind: 'key' | 'click' | 'touch' | 'move'; msSinceStart: number; dx?: number; dy?: number }
/** Does this event end the screensaver? The office TV only ends on a key or a click, never a mouse move. */
export function shouldDismiss(e: DismissEvent, opts: { tv?: boolean } = {}): boolean {
  if (e.kind === 'key' || e.kind === 'click' || e.kind === 'touch') return true
  if (opts.tv) return false
  if (e.msSinceStart < JITTER_MS) return false
  return Math.hypot(e.dx || 0, e.dy || 0) >= MOVE_PX
}

// ── burn-in: the whole layout drifts a few px each minute, round a small loop ────────────────────
export function driftAt(minute: number, px = 6): { x: number; y: number } {
  const steps = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  const s = steps[((minute % steps.length) + steps.length) % steps.length]
  return { x: s[0] * px, y: s[1] * px }
}

/** "8:41", "AM" and "Wednesday, December 10" in Eastern, for the corner clock. */
export function clockParts(ms: number): { time: string; ampm: string; date: string } {
  const d = new Date(ms)
  try {
    const full = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(d)
    const m = full.match(/\s?([AP]M)$/)
    return {
      time: full.replace(/\s?[AP]M$/, ''), ampm: m ? m[1] : '',
      date: new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' }).format(d),
    }
  } catch { return { time: '', ampm: '', date: '' } }
}

// ── PR 5: a screensaver you exit, move through and interact with (Jon, 2026-12-10 9:45 AM ET) ─────────
// Nothing ends it but the Exit button or Esc. Arrows, dots, keys and swipes move between scenes; a manual move
// holds the scene for 30 s, then auto-advance resumes. Tapping an item opens a detail panel (auto-advance waits
// while it is open). The controls fade after 4 s without a pointer move.
export const HOLD_AFTER_MOVE_MS = 30_000
export const CONTROLS_FADE_MS = 4_000
export const SWIPE_PX = 60
export type NavAction = 'exit' | 'next' | 'prev' | 'pause' | null

/** What a key does. Esc exits; arrows and Page keys move; space or P pauses. Anything else does nothing. */
export function keyAction(key: string): NavAction {
  if (key === 'Escape' || key === 'Esc') return 'exit'
  if (key === 'ArrowRight' || key === 'PageDown') return 'next'
  if (key === 'ArrowLeft' || key === 'PageUp') return 'prev'
  if (key === ' ' || key === 'Spacebar' || key === 'p' || key === 'P') return 'pause'
  return null
}

/** A horizontal swipe: left = next, right = back. Short or mostly vertical drags do nothing. */
export function swipeAction(dx: number, dy: number): 'next' | 'prev' | null {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < 1.5 * Math.abs(dy)) return null
  return dx < 0 ? 'next' : 'prev'
}

/** The scene index after a step, wrapping both ways. */
export function stepIndex(i: number, n: number, dir: 1 | -1): number {
  if (!(n > 0)) return 0
  return (((i + dir) % n) + n) % n
}

/** Should the timer move to the next scene now? Not while paused, while a panel is open, or inside a hold. */
export function shouldAdvance(s: { msSinceAdvance: number; paused: boolean; detailOpen: boolean; holdUntil: number; now: number }, sceneSeconds = SCENE_SECONDS): boolean {
  if (s.paused || s.detailOpen || s.now < s.holdUntil) return false
  return s.msSinceAdvance >= sceneSeconds * 1000
}

/** "4821": the last four digits of a phone number, never the whole number on a wall. */
export const last4 = (n: string): string => String(n || '').replace(/\D/g, '').slice(-4)

/** A Breezeway report link, or null: https and a breezeway.io host only. */
export function safeReportUrl(u: unknown): string | null {
  try {
    const x = new URL(String(u || ''))
    return x.protocol === 'https:' && /(^|\.)breezeway\.io$/i.test(x.hostname) ? x.toString() : null
  } catch { return null }
}

// ── v2 scenes (PR A, 12-11) ───────────────────────────────────────────────────────────────────────
/** Whole percent of a over b, or null when b is not a positive number. */
export function pctOf(a: number, b: number): number | null {
  if (!(b > 0) || !Number.isFinite(a)) return null
  return Math.round((a / b) * 100)
}
/** "$741k", "$1.2M": short dollars for a wall. Only the owner-only forecast scene uses it. */
export function shortUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–'
  const a = Math.abs(n)
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'k'
  return '$' + Math.round(n)
}

export type ReviewIn = { stars: number; at: number; building: string; content?: string; guest?: string }
export type ReviewBoard = { avg: number; n: number; buildings: { name: string; avg: number; n: number }[] }
/** Reviews scene: the 30-day average (by the date Guesty says the review was written, never our sync date),
 *  and each building with at least `minPerBuilding` reviews, most reviewed first. null when under `minTotal`. */
export function reviewBoard(rows: ReviewIn[], now: number, o: { days?: number; minTotal?: number; minPerBuilding?: number; maxBuildings?: number } = {}): ReviewBoard | null {
  const days = o.days ?? 30, minTotal = o.minTotal ?? 5, minPer = o.minPerBuilding ?? 8, max = o.maxBuildings ?? 6
  const from = now - days * 86400000
  const rs = rows.filter(r => Number.isFinite(r.stars) && r.stars > 0 && r.at >= from && r.at <= now + 3600000)
  if (rs.length < minTotal) return null
  const r2 = (x: number) => Math.round(x * 100) / 100
  const by: Record<string, { t: number; n: number }> = {}
  for (const r of rs) { const b = (r.building || '').trim(); if (!b) continue; (by[b] ||= { t: 0, n: 0 }); by[b].t += r.stars; by[b].n++ }
  const buildings = Object.entries(by).filter(([, v]) => v.n >= minPer).map(([name, v]) => ({ name, avg: r2(v.t / v.n), n: v.n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, max)
  return { avg: r2(rs.reduce((a, r) => a + r.stars, 0) / rs.length), n: rs.length, buildings }
}
/** The first word of a Guesty building ("17WEST Residences" → "17WEST"); '' when none. */
export const buildingWord = (b: unknown): string => String(b || '').trim().split(/\s+/)[0] || ''

// ── v2 A2 scenes (12-12): big dates, team KPIs, #everybody. Spec PR A items 2b, 3, 6. ─────────────────
export type BigDate = { label: string; start: string; end: string; market?: string }
/** Ray's seed list (/mnt/project-files/revenue/big-dates-seed.md, 12-11): only the Fixed and Confirmed rows.
 *  "To confirm" events stay off the wall until Ray checks them and adds them to app_settings big_dates.
 *  end = the last NIGHT counted (a stay that checks out on the 26th covers the night of the 25th). */
export const DEFAULT_BIG_DATES: BigDate[] = [
  { label: 'Christmas', start: '2026-12-24', end: '2026-12-25' },
  { label: 'New Year’s Eve', start: '2026-12-30', end: '2027-01-01' },
  { label: 'MLK weekend', start: '2027-01-15', end: '2027-01-17' },
  { label: 'Easter weekend', start: '2027-03-26', end: '2027-03-27' },
  { label: 'F1 Miami Grand Prix', start: '2027-04-30', end: '2027-05-01', market: 'Miami' },
  { label: 'Memorial Day weekend', start: '2027-05-28', end: '2027-05-30' },
  { label: 'July 4th', start: '2027-07-02', end: '2027-07-04' },
  { label: 'Labor Day weekend', start: '2027-09-03', end: '2027-09-05' },
  { label: 'Thanksgiving', start: '2027-11-24', end: '2027-11-27' },
  { label: 'Christmas', start: '2027-12-24', end: '2027-12-25' },
  { label: 'New Year’s Eve', start: '2027-12-30', end: '2028-01-01' },
]
const YMD = /^\d{4}-\d{2}-\d{2}$/
/** app_settings big_dates (Ray keeps it) when it is a usable list, else the seed. Bad rows are dropped, not fixed. */
export function bigDatesFrom(setting: unknown): BigDate[] {
  const list = Array.isArray(setting) ? setting : (setting && Array.isArray((setting as any).dates) ? (setting as any).dates : null)
  if (!list) return DEFAULT_BIG_DATES
  const out: BigDate[] = []
  for (const r of list as any[]) {
    const label = String(r?.label || '').replace(/[<>]/g, '').trim().slice(0, 40)
    const start = String(r?.start || r?.date || ''), end = String(r?.end || r?.start || r?.date || '')
    if (!label || !YMD.test(start) || !YMD.test(end) || end < start) continue
    out.push({ label, start, end, ...(r?.market ? { market: String(r.market).slice(0, 20) } : {}) })
  }
  return out.length ? out : DEFAULT_BIG_DATES
}
/** The nights of a date range, both ends included, as YYYY-MM-DD. Capped at 31. */
export function nightsOf(start: string, end: string): string[] {
  const out: string[] = []
  let t = Date.parse(start + 'T12:00:00Z'); const e = Date.parse(end + 'T12:00:00Z')
  while (Number.isFinite(t) && t <= e && out.length < 31) { out.push(new Date(t).toISOString().slice(0, 10)); t += 86400000 }
  return out
}
/** The next `max` big dates that end on or after today and start within `days`, soonest first. */
export function upcomingBigDates(list: BigDate[], today: string, o: { days?: number; max?: number } = {}): BigDate[] {
  const days = o.days ?? 120, max = o.max ?? 6
  const until = new Date(Date.parse(today + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10)
  return list.filter(d => d.end >= today && d.start <= until).sort((a, b) => a.start.localeCompare(b.start)).slice(0, max)
}
/** Homes still in launch (no channels live or calendar not open) are not inventory yet (Ray 12-12). A unit leaves
 *  this list when it goes live; app_settings big_dates.exclude replaces it when set. Matched on the nickname start. */
export const LAUNCH_EXCLUDE = ['Capri 101', 'Capri 102']
/** Can this Guesty listing take part in the % booked count at all (Ray's rule, 12-12)? Not Botanica (Cloudbeds now),
 *  not a "!" unit, not a 30-day-minimum unit, not a home still in launch. Dark units with no recent stays DO count:
 *  they are real inventory. Combined and split listings are sorted out by homeMap, not here. */
export function eligibleListing(l: { nickname?: string | null; building?: string | null; status?: string | null }, exclude: string[] = LAUNCH_EXCLUDE): boolean {
  if (String(l.status || '') !== 'active') return false
  const n = String(l.nickname || '').trim()
  if (!n || n.startsWith('!')) return false
  if (/^botanica$/i.test(String(l.building || '').trim().split(/\s+/)[0] || '')) return false
  if (/\b30[\s-]*days?\b/i.test(n)) return false
  const low = n.toLowerCase()
  if (exclude.some(x => { const e = String(x || '').trim().toLowerCase(); return !!e && (low === e || low.startsWith(e + ' ')) })) return false
  return true
}
/** EVERY PHYSICAL HOME COUNTS ONCE (PI 12-12). Listings come in four shapes:
 *   plain "Alpha 101 - Studio", "906/2 - 1BR"       → one home each
 *   whole "Alpha 1418 Full - 2BR", "3316 Full"       → covers its halves ("Alpha 1418/1", "3316/2", "101/3 Lucerne")
 *   a plain parent "Alpha 1705 - 2BR" whose halves ("Alpha 1705/1") are listed too → covers them, not a home itself
 *   combo "Alpha 109/110"                            → covers the homes "Alpha 109" and "Alpha 110"
 *  A "/k" or "-k" listing is a half only when its whole (Full or plain parent) is listed; otherwise it is its own
 *  home ("906/2", "2023/4", "Arya 1012/1"). The base is the bookable homes. A night is booked for a home when ANY
 *  listing covering it is booked, so a booking on the whole listing fills both halves. */
export function homeMap(listings: { id: string; nickname?: string | null }[]): { base: string[]; covers: Record<string, string[]> } {
  const core = (n: string) => n.toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/\s*-?\s*(studio|stu|suite|\d+\s*b(r|a)?\b.*|\d+\s*bed.*|30\s*-?\s*days?.*)$/i, '').replace(/\s*-\s*$/, '').trim()
  type P = { id: string; c: string; full?: string; combo?: string[] }
  const ps: P[] = []
  for (const l of listings) {
    const c = core(String(l.nickname || '')); if (!c) continue
    let m: RegExpMatchArray | null
    if ((m = c.match(/^(.+?)\s+full\b/))) ps.push({ id: l.id, c, full: m[1] })
    else if ((m = c.match(/^(.*?)(\d+)\/(\d{3,})$/))) ps.push({ id: l.id, c, combo: [m[1] + m[2], m[1] + m[3]] })
    else ps.push({ id: l.id, c })
  }
  const wholes = new Set<string>(ps.filter(p => p.full).map(p => p.full!))
  const plain = new Set<string>(ps.filter(p => !p.full && !p.combo).map(p => p.c))
  const parentOf = (c: string) => { const x = c.replace(/(\d+)[\/-](\d{1,2})\b/, '$1'); return x !== c ? x : null }
  // a half: its whole is a Full listing or a plain listing of the parent
  const halves: Record<string, string[]> = {}
  for (const c of Array.from(plain)) { const p = parentOf(c); if (p && (wholes.has(p) || plain.has(p))) (halves[p] ||= []).push(c) }
  const base = new Set<string>(Array.from(plain).filter(c => !halves[c]))
  const expand = (k: string) => halves[k] ? halves[k] : base.has(k) ? [k] : []
  const covers: Record<string, string[]> = {}
  for (const p of ps) covers[p.id] = Array.from(new Set(p.full ? expand(p.full) : p.combo ? p.combo.flatMap(expand) : expand(p.c))).sort()
  return { base: Array.from(base).sort(), covers }
}
/** big_dates.exclude from the setting when it is a list of names, else the launch default. */
export function baseExcludeFrom(setting: unknown): string[] {
  const e = setting && !Array.isArray(setting) ? (setting as any).exclude : null
  return Array.isArray(e) ? e.map((x: any) => String(x || '').slice(0, 60)).filter(Boolean) : LAUNCH_EXCLUDE
}
/** Whole % of the base booked across a date's nights (unit-nights booked / base x nights). null with no base. */
export function bookedPct(bookedByNight: Record<string, number>, nights: string[], base: number): number | null {
  if (!(base > 0) || !nights.length) return null
  const booked = nights.reduce((a, d) => a + Math.min(base, bookedByNight[d] || 0), 0)
  return Math.round((booked / (base * nights.length)) * 100)
}
/** "Dec 24–25", "Dec 30 – Jan 1", "Apr 30" for the wall. */
export function rangeLabel(start: string, end: string): string {
  const f = (d: string) => { const [, m, day] = d.split('-').map(Number); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + day }
  if (start === end) return f(start)
  return start.slice(0, 7) === end.slice(0, 7) ? f(start) + '–' + Number(end.slice(8)) : f(start) + ' – ' + f(end)
}

export type KpiTile = { key: string; label: string; es: string; now: string; prev: string | null; better: boolean | null }
export type KpiIn = {
  /** Each is this week vs the week before, or null when the source is stale or too thin to say anything. */
  cleansBeforeCheckIn?: { now: [number, number]; prev: [number, number] } | null
  inspectionsPassed?: { now: [number, number]; prev: [number, number] } | null
  repliedWithinHour?: { now: [number, number]; prev: [number, number] } | null
  medianReplyMin?: { now: number | null; prev: number | null } | null
  callsAnswered?: { now: [number, number]; prev: [number, number] } | null
  maintenanceClosed?: { now: number; prev: number } | null
}
/** The KPI scene's tiles: team totals only, never a person. A tile with a stale or thin source is left out, never 0.
 *  Rates need at least `minN` this week. HK hours are NOT here (Jon only while tuned). */
export function kpiTiles(x: KpiIn, o: { minN?: number } = {}): KpiTile[] {
  const minN = o.minN ?? 5
  const pct = (p: [number, number]) => p[1] > 0 ? Math.round((p[0] / p[1]) * 100) : null
  const out: KpiTile[] = []
  const rate = (key: string, label: string, es: string, v?: { now: [number, number]; prev: [number, number] } | null) => {
    if (!v || v.now[1] < minN) return
    const a = pct(v.now), b = v.prev[1] >= minN ? pct(v.prev) : null
    if (a == null) return
    out.push({ key, label, es, now: a + '%', prev: b == null ? null : b + '%', better: b == null || a === b ? null : a > b })
  }
  rate('clean', 'cleans done before check-in', 'limpiezas antes del check-in', x.cleansBeforeCheckIn)
  rate('insp', 'inspections passed first time', 'inspecciones aprobadas', x.inspectionsPassed)
  rate('reply', 'guest messages answered within 1 hour', 'mensajes respondidos en 1 hora', x.repliedWithinHour)
  const m = x.medianReplyMin
  if (m && m.now != null && Number.isFinite(m.now)) {
    const f = (v: number) => v < 60 ? Math.round(v) + ' min' : Math.floor(v / 60) + ' h ' + Math.round(v % 60) + ' min'
    out.push({ key: 'median', label: 'median first reply to a guest', es: 'primera respuesta (mediana)', now: f(m.now), prev: m.prev == null ? null : f(m.prev), better: m.prev == null || Math.round(m.now) === Math.round(m.prev) ? null : m.now < m.prev })
  }
  rate('calls', 'guest calls answered', 'llamadas contestadas', x.callsAnswered)
  const mc = x.maintenanceClosed
  if (mc && mc.now + mc.prev > 0) out.push({ key: 'maint', label: 'maintenance tasks closed', es: 'tareas de mantenimiento cerradas', now: String(mc.now), prev: String(mc.prev), better: mc.now === mc.prev ? null : mc.now > mc.prev })
  return out
}

export const EVERYBODY_CHANNEL = 'C01MURXK2QL'
/** A post the wall must never show: door/lock codes, phone numbers, email addresses. The whole post is skipped. */
export function unsafeForWall(text: string): boolean {
  const t = String(text || '')
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t)) return true
  if (/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(t) || /\b\d{10,11}\b/.test(t)) return true
  if (/\b(door|gate|lock(?:box)?|keypad|pass ?code|codes?|c[oó]digos?|clave|pin|combo|alarm|password|wi-?fi)\b[^.\n]{0,30}\b\d{3,8}\b/i.test(t)) return true
  if (/\b\d{4,8}\s*#/.test(t)) return true
  return false
}
export type SlackPostIn = { ts: string; user?: string; text?: string; bot_id?: string; subtype?: string; reactions?: { count?: number }[]; channel?: string }
export type WallPost = { ts: string; who: string; text: string; reactions: number }
/** The #everybody scene: the newest `max` real posts from people in that one channel, trimmed for a wall. */
export function everybodyPosts(msgs: SlackPostIn[], firstName: (user: string) => string, clean: (text: string) => string, o: { max?: number; channel?: string } = {}): WallPost[] {
  if ((o.channel ?? EVERYBODY_CHANNEL) !== EVERYBODY_CHANNEL) return []
  const out: WallPost[] = []
  for (const m of [...msgs].sort((a, b) => Number(b.ts) - Number(a.ts))) {
    if (out.length >= (o.max ?? 3)) break
    if (m.bot_id || (m.subtype && m.subtype !== 'file_share' && m.subtype !== 'thread_broadcast')) continue
    const raw = String(m.text || '')
    if (unsafeForWall(raw)) continue
    const text = clean(raw).replace(/\s+/g, ' ').trim()
    if (text.length < 3 || unsafeForWall(text)) continue
    const who = String(firstName(String(m.user || '')) || '').split(/\s+/)[0]
    if (!who) continue
    const trimmed = text.length > 160 ? text.slice(0, 157).replace(/\s+\S*$/, '') + '…' : text
    out.push({ ts: m.ts, who, text: trimmed, reactions: (m.reactions || []).reduce((a, r) => a + (Number(r?.count) || 0), 0) })
  }
  return out
}
/** The "normal" night to compare a big date with: the first Tue/Wed/Thu at least 7 days out that is not inside any
 *  big date. Jon only (rates). */
export function normalNight(today: string, list: BigDate[]): string {
  let t = Date.parse(today + 'T12:00:00Z') + 7 * 86400000
  for (let k = 0; k < 60; k++, t += 86400000) {
    const d = new Date(t), ymd = d.toISOString().slice(0, 10), wd = d.getUTCDay()
    if (wd >= 2 && wd <= 4 && !list.some(b => b.start <= ymd && ymd <= b.end)) return ymd
  }
  return new Date(Date.parse(today + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10)
}
/** "2.4x" multiple of a big date's rate over the normal night's; null when either is missing. */
export function rateMultiple(rate: number | null | undefined, normal: number | null | undefined): number | null {
  if (!(Number(rate) > 0) || !(Number(normal) > 0)) return null
  return Math.round((Number(rate) / Number(normal)) * 10) / 10
}
