// THE BULLETIN SCREENSAVER (Jon, 2026-12-09 10:15 PM ET: "Pop up is bad, make it more of like a
// screensaver mode vs a pop up"). Spec: /mnt/project-files/bulletin/bulletin-revamp-spec.md, last section.
// The rules here are plain and tested (lib/__tests__/bulletin-saver.test.mjs); no imports, so the node
// tests load this file as it is. The drawing lives in components/command/Screensaver.tsx.

export type SaverMode = 'team' | 'leader'
export type SceneKey =
  | 'morning' | 'buildings' | 'wins' | 'named' | 'love' | 'people' | 'posts'   // everyone
  | 'phones' | 'messages' | 'arrivals' | 'staff'                              // leaders only

export const TEAM_SCENES: SceneKey[] = ['morning', 'buildings', 'wins', 'named', 'love', 'people', 'posts']
export const LEADER_SCENES: SceneKey[] = ['phones', 'messages', 'arrivals', 'staff']
/** Seconds each scene stays up (spec: 12 to 15 s). */
export const SCENE_SECONDS = 13

/** What each scene needs to have something to say. A scene with nothing is skipped, never shown empty. */
export type SceneData = {
  hasToday: boolean
  buildings: number; wins: number; named: number; top: number; love: number
  hires: number; birthdays: number; hasTip: boolean; hasQuote: boolean; posts: number
  hasLive: boolean; arrivalsBeforeClean: number; staff: number
}

/** The scenes to cycle, in order. Leaders get the live scenes after the team ones. "Needs a hand" is never here. */
export function scenesFor(mode: SaverMode, x: SceneData): SceneKey[] {
  const has: Record<SceneKey, boolean> = {
    morning: x.hasToday,
    buildings: x.hasToday && x.buildings > 0,
    wins: x.hasToday && x.wins > 0,
    named: x.hasToday && (x.named > 0 || x.top > 0),
    love: x.hasToday && x.love > 0,
    people: x.hires > 0 || x.birthdays > 0 || x.hasTip || x.hasQuote,
    posts: x.posts > 0,
    phones: x.hasLive,
    messages: x.hasLive,
    arrivals: x.hasToday && x.arrivalsBeforeClean > 0,
    staff: x.hasLive && x.staff > 0,
  }
  const list = mode === 'leader' ? TEAM_SCENES.concat(LEADER_SCENES) : TEAM_SCENES
  return list.filter(k => has[k])
}

// ── idle start (a per-browser setting on the band) ───────────────────────────────────────────────
export const IDLE_KEY = 'lh.bulletin.idle'
export const IDLE_CHOICES = [0, 5, 10, 15] as const
/** Minutes before the screensaver takes over Today. 0 = off. Default: 10 for leaders, off for everyone else. */
export function idleMinutes(stored: string | null | undefined, leader: boolean): number {
  const n = Number(stored)
  if (stored != null && stored !== '' && (IDLE_CHOICES as readonly number[]).indexOf(n) >= 0) return n
  return leader ? 10 : 0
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

/** "8:41" and "Wednesday, December 10" in Eastern, for the corner clock. */
export function clockParts(ms: number): { time: string; date: string } {
  const d = new Date(ms)
  try {
    return {
      time: new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(d).replace(/\s?[AP]M$/, ''),
      date: new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' }).format(d),
    }
  } catch { return { time: '', date: '' } }
}
