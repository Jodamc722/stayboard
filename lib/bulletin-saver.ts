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
  | 'today' | 'wins' | 'people' | 'posts'   // everyone
  | 'guests' | 'staff' | 'arrivals'         // leaders only

/** Scene order. Leaders see the mockup's 1-2-3-4 order; the team sees 1 and 4, then the extras. */
export const SCENE_ORDER: SceneKey[] = ['today', 'guests', 'staff', 'wins', 'people', 'posts', 'arrivals']
export const LEADER_ONLY: SceneKey[] = ['guests', 'staff', 'arrivals']
/** Seconds each scene stays up (spec: 12 to 15 s). */
export const SCENE_SECONDS = 13

/** The label in the top right corner of each scene. */
export const SCENE_LABEL: Record<SceneKey, string> = {
  today: 'Today · Hoy', guests: 'Guests · leaders', staff: 'Who’s working · leaders', wins: 'Wins · Logros',
  people: 'Our people · Nuestro equipo', posts: 'From the leaders', arrivals: 'Arrivals · leaders',
}

/** What each scene needs to have something to say. A scene with nothing is skipped, never shown empty. */
export type SceneData = {
  hasToday: boolean
  buildings: number; wins: number; named: number; top: number; love: number
  hires: number; birthdays: number; hasTip: boolean; hasQuote: boolean; posts: number
  hasLive: boolean; arrivalsBeforeClean: number; staff: number
}

/** The scenes to cycle, in order. Leaders get the live scenes too. "Needs a hand" is never here. */
export function scenesFor(mode: SaverMode, x: SceneData): SceneKey[] {
  const has: Record<SceneKey, boolean> = {
    today: x.hasToday,
    guests: x.hasLive,
    staff: x.hasLive && x.staff > 0,
    wins: x.hasToday && (x.love > 0 || x.wins > 0 || x.named > 0 || x.top > 0),
    people: x.hires > 0 || x.birthdays > 0 || x.hasTip || x.hasQuote,
    posts: x.posts > 0,
    arrivals: x.hasToday && x.arrivalsBeforeClean > 0,
  }
  return SCENE_ORDER.filter(k => has[k] && (mode === 'leader' || LEADER_ONLY.indexOf(k) < 0))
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
