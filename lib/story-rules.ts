// OUR STORY — pure rules, shared by lib/history-timeline and lib/history-slack and tested in
// lib/__tests__/story-rules.test.mjs (no server imports here).
export const SOCIAL_CHANNEL_ID = 'C04LTJFT8GL'   // #vr-social-media-content
const EVERYBODY = 'everybody'
// The ops channels never feed the story: guests' homes and belongings, not our story.
const OPS = /housekeep|maintenance|hkdamage|damage|lost|found|camera/i
const str = (v: any) => (v == null ? '' : String(v))

/** True for a channel the story may read: #vr-social-media-content or #everybody, never an ops channel. */
export function storyChannelOk(id: string, name: string): boolean {
  if (OPS.test(name)) return false
  return id === SOCIAL_CHANNEL_ID || name === EVERYBODY
}

/** The building a caption names, by its label as a whole word ("Arya 1204 is live" → Arya). */
export function buildingIn(caption: string, buildings: { id: string; label: string }[]): string | null {
  const t = caption.toLowerCase()
  let best: { id: string; len: number } | null = null
  for (const b of buildings) {
    const l = str(b.label).trim().toLowerCase()
    if (l.length < 3) continue
    const re = new RegExp('(^|[^a-z0-9])' + l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])')
    if (re.test(t) && (!best || l.length > best.len)) best = { id: str(b.id), len: l.length }
  }
  return best ? best.id : null
}

/** Whole years from a hire date to `on` (both YYYY-MM-DD). */
export function yearsSince(hired: string, on: string): number {
  let n = Number(on.slice(0, 4)) - Number(hired.slice(0, 4))
  if (on.slice(5) < hired.slice(5)) n--
  return Math.max(0, n)
}
/** The anniversary date of year n ("02-29" hires land on 02-28 in other years). */
export function anniversaryOn(hired: string, n: number): string {
  const y = Number(hired.slice(0, 4)) + n
  let md = hired.slice(5, 10)
  if (md === '02-29' && !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) md = '02-28'
  return y + '-' + md
}

