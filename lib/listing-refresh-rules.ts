// THE TEN-MINUTE LISTINGS PULL, the rules (Jon, 2026-12-30: "Refresh it more often" — Elser 4313 read as off Airbnb at
// 8:36 PM because the copy was from 11 AM). Pure, so plain node can test them (lib/__tests__/listing-refresh.test.mjs).
//
// THE PACE. Guesty allows 15 requests a second, 120 a minute and 5,000 an hour for the whole account, shared by every
// feed. One pull of all listings is 4 requests: every ten minutes that is 24 an hour, half a percent of the hour and
// 4 of the 120 in its minute. It starts on minutes 3, 13, 23… because the booking feed starts on 2, 7, 12… and the
// message feed on 10 and 40.

/** What Guesty's own headers say is left for the account. */
export type GuestyQuota = { minute: number | null; hour: number | null }

/** Leave a listing alone this long after Lighthouse itself changed it. */
export const HOLD_MINUTES = 15
/** Below this many requests left in the minute, listings wait for the next run: the booking feed needs them more. */
export const MINUTE_RESERVE = 30
/** One missed run is normal; a copy older than this is worth saying out loud. */
export const LATE_MINUTES = 45

export function readQuota(h: { get(name: string): string | null }): GuestyQuota {
  const n = (k: string) => { const v = h.get('x-ratelimit-remaining-' + k); const x = v == null || v.trim() === '' ? NaN : Number(v); return Number.isFinite(x) ? x : null }
  return { minute: n('minute'), hour: n('hour') }
}
export const shouldYield = (q: GuestyQuota): boolean => q.minute != null && q.minute < MINUTE_RESERVE

/** The hours (UTC) of the wider pass: custom fields, the listing watch and the owner step, twice a day as before. */
export const FULL_PASS_HOURS = [4, 16]

/** The start of the newest wider-pass slot at or before `now`. */
export function lastSlot(now: Date): number {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return [day - 86_400_000, day].flatMap(d => FULL_PASS_HOURS.map(h => d + h * 3_600_000)).filter(t => t <= now.getTime()).pop() as number
}
/**
 * Is it time for the wider pass? Once per slot, on its first run. One that failed is tried again at most once an hour,
 * so a broken step never turns every ten-minute run into the long one.
 */
export function fullPassDue(now: Date, lastOkAt: string | null, lastTriedAt: string | null): boolean {
  const slot = lastSlot(now), ok = Date.parse(lastOkAt || ''), tried = Date.parse(lastTriedAt || '')
  if (Number.isFinite(ok) && ok >= slot) return false
  return !(Number.isFinite(tried) && tried >= slot && now.getTime() - tried < 55 * 60_000)
}

/** Fields that decide where a listing can be booked. Only these are worth a new look at the channel connections. */
const CHANNEL_KEYS = ['integrations', 'active', 'isListed']
export const channelsMoved = (r: { fresh: string[]; changed: { keys: string[] }[] }): boolean =>
  r.fresh.length > 0 || r.changed.some(c => c.keys.some(k => CHANNEL_KEYS.includes(k)))

/**
 * app_settings: when a booking-site connection last moved in our copy. Kept in the database, not in the run, so a pull
 * that stops halfway or a check that fails leaves the check owed: it is due until a snapshot newer than the move exists.
 */
export const CHANNELS_MOVED_KEY = 'channels_moved'
export function channelCheckDue(movedAt: string | null | undefined, snapshotAt: string | null | undefined): boolean {
  const m = Date.parse(String(movedAt || '')), s = Date.parse(String(snapshotAt || ''))
  return Number.isFinite(m) && !(Number.isFinite(s) && s >= m)
}

/** For the receipt: how many listings had each field move, most first. */
export function countKeys(changed: { keys: string[] }[], top = 12): Record<string, number> {
  const n: Record<string, number> = {}
  for (const c of changed) for (const k of c.keys) n[k] = (n[k] || 0) + 1
  return Object.fromEntries(Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top))
}

/** "9:13 PM" today, "Dec 30, 11:03 AM" otherwise, always Eastern. '' when unknown. */
export function refreshedLabel(iso: string | null | undefined, now: Date = new Date()): string {
  const t = Date.parse(String(iso || ''))
  if (!Number.isFinite(t)) return ''
  const d = new Date(t), day = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(/\u202f/g, ' ')
  return day(d) === day(now) ? time : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) + ', ' + time
}
export const isLate = (iso: string | null | undefined, now: Date = new Date()): boolean => {
  const t = Date.parse(String(iso || ''))
  return !Number.isFinite(t) || now.getTime() - t > LATE_MINUTES * 60_000
}
