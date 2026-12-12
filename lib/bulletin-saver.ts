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
  | 'guests' | 'staff' | 'arrivals'                     // leaders only
  | 'forecast'                                          // Jon only (v2, 12-11: "Everyone else should not have that")

/** Scene order. Leaders see the mockup's 1-2-3-4 order; the team sees 1 and 4, then the extras. */
// v2 (spec /mnt/project-files/screensaver/screensaver-v2-spec.md, PR A): forecast (Jon only) and reviews join.
export const SCENE_ORDER: SceneKey[] = ['today', 'forecast', 'reviews', 'guests', 'staff', 'wins', 'people', 'posts', 'arrivals']
export const LEADER_ONLY: SceneKey[] = ['guests', 'staff', 'arrivals', 'forecast']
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
}

/** What each scene needs to have something to say. A scene with nothing is skipped, never shown empty. */
export type SceneData = {
  hasToday: boolean
  buildings: number; wins: number; named: number; top: number; love: number
  hires: number; birthdays: number; hasTip: boolean; hasQuote: boolean; posts: number
  hasLive: boolean; arrivalsBeforeClean: number; staff: number
  /** v2: the owner-only month read loaded (null/false for everyone else), and the reviews board has a number. */
  hasForecast?: boolean; reviews?: number; monthBirthdays?: number
}

/** The scenes to cycle, in order. Leaders get the live scenes too. "Needs a hand" is never here. */
export function scenesFor(mode: SaverMode, x: SceneData, opts: { tv?: boolean } = {}): SceneKey[] {
  const has: Record<SceneKey, boolean> = {
    today: x.hasToday,
    guests: x.hasLive,
    staff: x.hasLive && x.staff > 0,
    wins: x.hasToday && (x.love > 0 || x.wins > 0 || x.named > 0 || x.top > 0),
    people: x.hires > 0 || x.birthdays > 0 || (x.monthBirthdays || 0) > 0 || x.hasTip || x.hasQuote,
    posts: x.posts > 0,
    arrivals: x.hasToday && x.arrivalsBeforeClean > 0,
    forecast: !!x.hasForecast,
    reviews: (x.reviews || 0) > 0,
  }
  return SCENE_ORDER.filter(k => has[k] && (mode === 'leader' || LEADER_ONLY.indexOf(k) < 0) && !(opts.tv && JON_ONLY.indexOf(k) >= 0))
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
