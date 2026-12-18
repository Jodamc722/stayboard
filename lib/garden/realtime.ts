// CLOUDBEDS → LIGHTHOUSE IN REAL TIME. Cloudbeds posts an event (a booking, a cancellation, a
// payment, a room turning dirty) to /api/garden/cloudbeds/webhook; Lighthouse runs the incremental
// sync for it, at most once a minute however many events land together. The 20-minute poll stays as
// the safety net. Subscribing is one button on Cloudbeds & feeds (postWebhook, API v1.3).
import 'server-only'
import { randomBytes } from 'crypto'
import { getSetting, setSetting } from '../app-settings'
import { supabaseAdmin } from '../supabase-admin'
import { cbGetV, cbPostV, cbDeleteV } from './cloudbeds'

export const WEBHOOK_EVENTS: [string, string][] = [
  ['reservation', 'created'], ['reservation', 'status_changed'], ['reservation', 'dates_changed'], ['reservation', 'accommodation_changed'],
  ['reservation', 'deleted'], ['reservation', 'notes_changed'], ['guest', 'details_changed'],
  ['accounting', 'transaction'], ['housekeeping', 'room_condition_changed'], ['roomblock', 'created'], ['roomblock', 'removed'], ['roomblock', 'details_changed'],
]
type Hook = { token: string; lastEventAt?: string | null; lastSyncAt?: string | null; events?: number; subscribedAt?: string | null }

/**
 * The webhook's token. A NEW one is made only when the row truly is not there.
 *
 * It used to be made whenever the read came back empty, and the settings reader answers "empty" when the database
 * hiccups. On 2026-12-05 04:38 that happened once: a fresh token was written over the real one, and from then on every
 * Cloudbeds message was turned away as "bad token" — two days of no Cloudbeds events, silently. A failed read now
 * fails the request (Cloudbeds sends the message again) and leaves the token alone.
 */
export async function hookState(): Promise<Hook> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value').eq('key', 'garden_cb_webhook').limit(1)
  if (error) throw new Error(`could not read the Cloudbeds webhook settings: ${error.message}`)
  const raw: any = data?.[0]?.value
  let h: any = raw && typeof raw === 'object' ? raw : null
  if (!h && typeof raw === 'string' && raw) { try { h = JSON.parse(raw) } catch { h = null } }
  if (h?.token) return h as Hook
  if (data?.[0]) throw new Error('the Cloudbeds webhook settings are there but could not be read')
  const fresh = { token: randomBytes(18).toString('hex'), events: 0 }
  await setSetting('garden_cb_webhook', fresh, 'realtime')
  return fresh
}

/**
 * Subscribe every event Lighthouse uses; returns what Cloudbeds now has on file.
 *
 * Cloudbeds keeps the token it was given when each subscription was made and never shows it back. If Lighthouse's
 * token is not the one those were made with (no "subscribed at" on our side, or no message has got through since),
 * the old subscriptions are taken off and made again with the token Lighthouse has now.
 */
export async function subscribe(origin: string): Promise<{ added: string[]; failed: string[]; existing: number; renewed: number }> {
  const h = await hookState()
  const url = `${origin}/api/garden/cloudbeds/webhook`
  const have = await cbGetV<any[]>('v1.3', 'getWebhooks')
  const list = Array.isArray(have.data) ? have.data : []
  const ours = list.filter((w: any) => String(w?.subscriptionData?.endpoint || w?.endpointUrl || w?.url || '').startsWith(url))
  const stale = !h.subscribedAt || !h.lastEventAt || Date.parse(h.lastEventAt) < Date.parse(h.subscribedAt)
  let renewed = 0
  const kept = new Set<string>()
  for (const w of ours) {
    const k = `${w?.event?.entity || w?.object}/${w?.event?.action || w?.action}`, id = String(w?.id || w?.subscriptionID || w?.subscriptionId || '')
    if (stale && id) { try { await cbDeleteV('v1.3', 'deleteWebhook', { subscriptionID: id }); renewed++; continue } catch { /* left as it is */ } }
    kept.add(k)
  }
  const added: string[] = [], failed: string[] = []
  for (const [object, action] of WEBHOOK_EVENTS) {
    const k = `${object}/${action}`
    if (kept.has(k)) continue
    try { await cbPostV('v1.3', 'postWebhook', { endpointUrl: url, object, action, authHeaderName: 'X-Garden-Token', authHeaderValue: h.token }); added.push(k) }
    catch (e: any) { failed.push(`${k}: ${String(e?.message || e).replace(/^Cloudbeds \w+: /, '').slice(0, 80)}`) }
  }
  if (added.length || kept.size) await setSetting('garden_cb_webhook', { ...(await hookState()), subscribedAt: new Date().toISOString() }, 'realtime').catch(() => {})
  return { added, failed, existing: kept.size, renewed }
}

/**
 * A Cloudbeds event arrived: note it, nothing more. The webhook calls this one (automation audit, 2026-12-18): a full
 * syncGarden takes 7-23 minutes and the webhook function gets 120 seconds, so the event-driven sync was killed on
 * nearly every event (303 timeouts in one day) and never finished. The half-hourly ride on breezeway-tasks does the
 * full sync; the webhook keeps the fast calendar-link check.
 */
export async function noteEvent(): Promise<void> {
  const h = await hookState()
  await setSetting('garden_cb_webhook', { ...h, lastEventAt: new Date().toISOString(), events: (h.events || 0) + 1 }, 'realtime')
}

/** A Cloudbeds event arrived: note it, and sync if the last event-driven sync was over a minute ago. Not called by the webhook any more (see noteEvent). */
export async function onEvent(): Promise<{ synced: boolean }> {
  const h = await hookState()
  const now = Date.now()
  const due = !h.lastSyncAt || now - Date.parse(h.lastSyncAt) > 60_000
  await setSetting('garden_cb_webhook', { ...h, lastEventAt: new Date(now).toISOString(), events: (h.events || 0) + 1, ...(due ? { lastSyncAt: new Date(now).toISOString() } : {}) }, 'realtime')
  if (!due) return { synced: false }
  const { syncGarden } = await import('./sync')
  await syncGarden()
  return { synced: true }
}
