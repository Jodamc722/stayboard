// CHANNELS A UNIT IS OFF ON PURPOSE (Jon, 2026-12-18: "very simple and clear to be able to select
// which ones are off Airbnb in the tab. Same for Booking or Expedia").
//
// Some units are kept off a channel deliberately (a building that bans Airbnb, a unit only sold
// direct). Without a way to say so they sit in "not connected" forever and bury the ones that
// really need setting up. A person ticks them on the channel's tab; from then on that cell is
// "Off on purpose": not counted as a gap, not written to Audits, and still visible on its own list.
//
// app_settings 'channel_off_on_purpose' = { [listingId]: { [channelKey]: { by, at } } }
import 'server-only'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { CHANNELS } from './channel-types'
import type { OffMap } from './channel-types'

export const CHANNEL_OFF_KEY = 'channel_off_on_purpose'

export async function getChannelOff(fresh = false): Promise<OffMap> {
  const m = fresh ? await getSettingFresh<OffMap>(CHANNEL_OFF_KEY, {}) : await getSetting<OffMap>(CHANNEL_OFF_KEY, {})
  return m && typeof m === 'object' ? m : {}
}

export function isOff(m: OffMap, listingId: string, channel: string): boolean {
  return !!(m[listingId] && m[listingId][channel])
}

/** Mark (off=true) or clear (off=false) a channel for many listings at once. Read-modify-write on a fresh read. */
export async function setChannelOff(ids: string[], channel: string, off: boolean, by: string): Promise<{ ok: boolean; error?: string; map?: OffMap }> {
  if (!CHANNELS.some(c => c.key === channel)) return { ok: false, error: 'Unknown channel.' }
  const m = await getChannelOff(true)
  const at = new Date().toISOString()
  for (const id of ids) {
    if (!id) continue
    if (off) { (m[id] ||= {})[channel] = { by, at } }
    else if (m[id]) { delete m[id][channel]; if (!Object.keys(m[id]).length) delete m[id] }
  }
  const r = await setSetting(CHANNEL_OFF_KEY, m, by)
  return r.ok ? { ok: true, map: m } : { ok: false, error: r.error }
}
