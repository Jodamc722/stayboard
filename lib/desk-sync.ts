// THE LISTING DESK'S SAVED COPY (Jon, 2026-12-19: "have it preloaded and instead of it loading every
// single time … three times a day … you could have a manual sync").
//
// Two things on the desk are slow to read: the desk itself (lib/admin-desk) and the blocked-units
// walk of Guesty's calendar. Both are kept as one saved copy, rebuilt by /api/cron/desk-sync at
// 6 AM, noon and 5 PM Eastern, and by the Sync button on the page. Opening the desk only reads it.
import 'server-only'
import { revalidateTag, unstable_cache } from 'next/cache'
import { blockedUnits } from './blocked-units'
import { buildAdminDesk, ADMIN_DESK_CACHE_TAG, DESK_SYNC_SECONDS } from './admin-desk'
import { deskCopyFixes } from './desk-extras'

/** Its own tag, so a small desk change (a fee marked "not needed") does not re-walk the calendar. */
export const DESK_BLOCKED_TAG = 'admin-desk-blocked'
export const DESK_BLOCKED_DAYS = 14

/** The blocked-units report the desk shows, saved until the next sync. A failed walk throws and is never saved. */
export const deskBlocked = unstable_cache(
  async (days: number) => ({ ...(await blockedUnits(days)), asOf: new Date().toISOString() }),
  ['blocked-units-desk-v1'],
  { tags: [DESK_BLOCKED_TAG], revalidate: DESK_SYNC_SECONDS },
)

/** Mark both saved copies stale. Call inside a request; the next read rebuilds. */
export function expireDesk() {
  revalidateTag(ADMIN_DESK_CACHE_TAG)
  revalidateTag(DESK_BLOCKED_TAG)
}

/** Rebuild both now, so the next person to open the desk reads a fresh copy at once. */
export async function syncDesk() {
  expireDesk()
  const [desk, blocked, copy] = await Promise.allSettled([buildAdminDesk(), deskBlocked(DESK_BLOCKED_DAYS), deskCopyFixes()])
  return {
    desk: desk.status === 'fulfilled' ? { ok: true, at: desk.value.at, rows: desk.value.rows.length } : { ok: false, error: String((desk as any).reason?.message || (desk as any).reason).slice(0, 300) },
    copy: copy.status === 'fulfilled' ? { ok: true, at: copy.value.at } : { ok: false, error: String((copy as any).reason?.message || (copy as any).reason).slice(0, 300) },
    blocked: blocked.status === 'fulfilled' ? { ok: true, at: blocked.value.asOf } : { ok: false, error: String((blocked as any).reason?.message || (blocked as any).reason).slice(0, 300) },
  }
}
