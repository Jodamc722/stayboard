// CLOUDBEDS HEALTH FOR ADAM (Adam, 2026-12-09: his report on /mnt/…/cloudbeds-health was assembled by hand from
// five tables). One read-only answer: every feed with its last error, the totals feed's rate-limit rest, the
// ported Guesty bookings (rate plan, payout against balance), how many Guesty Botanica bookings Cloudbeds holds
// (matched by the channel's code), stays with no room revenue, and the calendar audit's counts. Writes nothing.
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { pageRows } from '../db-page'
import { getSettingFresh } from '../app-settings'
import { codeKey } from './calendar-link'
import { cbByCode } from './port-match'

const LIVE = ['confirmed', 'not_confirmed', 'checked_in', 'checked_out']
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const num = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : null }

export async function cloudbedsHealth() {
  const db = supabaseAdmin(), today = todayET()
  const [{ data: st }, backoff, cursor, portRow, gy, cb, audit] = await Promise.all([
    db.from('garden_sync_status').select('entity,last_sync_at,last_error,count').order('entity'),
    getSettingFresh<any>('garden_totals_backoff', null).catch(() => null),
    getSettingFresh<any>('garden_totals_cursor', null).catch(() => null),
    db.from('app_settings').select('value').eq('key', 'garden_port').maybeSingle(),
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,confirmation_code,status,check_in,check_out').ilike('listing_name', '%botanica%').gte('check_out', today).order('id').range(a, b), 10),
    pageRows<any>((a, b) => db.from('garden_reservations').select('id,status,check_in,check_out,total,room_revenue,raw->>thirdPartyIdentifier').gte('check_out', '2026-09-01').order('id').range(a, b), 20),
    getSettingFresh<any>('garden_calendar_link', null).then(v => v?.audit || null).catch(() => null),
  ])

  const feeds = ((st || []) as any[]).map(r => ({ feed: r.entity, lastSync: r.last_sync_at, minutesAgo: r.last_sync_at ? Math.round((Date.now() - Date.parse(r.last_sync_at)) / 60000) : null, rows: r.count, error: r.last_error || null }))

  // The port ledger (lib/garden/port): one row per Guesty booking re-entered in Cloudbeds.
  const pv: any = portRow.data?.value, po = typeof pv === 'string' ? (() => { try { return JSON.parse(pv) } catch { return null } })() : pv
  const done = Object.entries((po?.done || {}) as Record<string, any>).map(([guestyId, r]) => ({ guestyId, ...r }))
  const port = {
    ported: done.length,
    onBaseRate: done.filter(r => /base rate|rate plan refused/i.test(String(r.notes || ''))).map(r => r.cloudbedsId),
    balanceAbovePayout: done.filter(r => num(r.balance) != null && num(r.payout) != null && (num(r.balance)! - num(r.payout)!) > 1).map(r => ({ cloudbeds: r.cloudbedsId, balance: num(r.balance), payout: num(r.payout) })),
    payoutNotApplied: done.filter(r => /payout not|not (paid|applied)|rate limit/i.test(String(r.notes || ''))).map(r => ({ cloudbeds: r.cloudbedsId, notes: String(r.notes || '').slice(0, 160) })),
  }

  // Guesty Botanica bookings still to come, and how many Cloudbeds holds under the same channel code.
  // A code Cloudbeds holds only as canceled is "check the channel" (Guesty no longer syncs Botanica cancellations), not missing.
  const byCode = cbByCode(cb.rows.map(r => ({ id: String(r.id), status: String(r.status || ''), code: String(r.thirdPartyIdentifier || '') })), k => { const c = codeKey(k); return c.length >= 5 ? c : '' })
  const gyLive = gy.rows.filter(r => !/cancel|declin|expired|inquiry/i.test(String(r.status)) && codeKey(r.confirmation_code).length >= 5)
  const notLive = gyLive.filter(r => !byCode.live[codeKey(r.confirmation_code)])
  const checkChannel = notLive.filter(r => byCode.canceled[codeKey(r.confirmation_code)])
  const missing = notLive.filter(r => !byCode.canceled[codeKey(r.confirmation_code)])
  const row = (r: any) => ({ code: r.confirmation_code, from: String(r.check_in).slice(0, 10), to: String(r.check_out).slice(0, 10) })
  const counted = gyLive.length - checkChannel.length
  const match = { guestyBookings: gyLive.length, inCloudbeds: counted - missing.length, pct: counted ? Math.round(100 * (counted - missing.length) / counted) : null, missing: missing.slice(0, 30).map(row),
    checkChannel: checkChannel.slice(0, 30).map(r => ({ ...row(r), cloudbedsId: byCode.canceled[codeKey(r.confirmation_code)], label: 'check the channel' })) }

  // Active stays with no room revenue yet (the totals feed fills these).
  const active = cb.rows.filter(r => LIVE.includes(String(r.status)))
  const noRev = active.filter(r => !(num(r.room_revenue) || 0))
  const gap = (rs: any[]) => ({ stays: rs.length, totals: Math.round(rs.reduce((a, r) => a + (num(r.total) || 0), 0)) })
  const revenue = { activeSinceSep1: active.length, noRoomRevenue: { sinceSep1ToToday: gap(noRev.filter(r => r.check_in < today)), future: gap(noRev.filter(r => r.check_in >= today)) } }

  return {
    feeds, failing: feeds.filter(f => f.error).map(f => f.feed),
    totalsFeed: { restingUntil: backoff?.until && Date.parse(backoff.until) > Date.now() ? backoff.until : null, refusalsInARow: backoff?.tries || 0, resumesFromPage: cursor?.page || null },
    port, match, revenue,
    calendarAudit: audit ? { at: audit.at, nightsByKind: audit.counts, healthy: audit.ok } : null,
    partial: gy.truncated || cb.truncated,
    meaning: { same_guest: 'the same booking in both systems (codes match), not a double', match: 'Guesty Botanica bookings from today on that Cloudbeds holds under the same channel code', checkChannel: 'Cloudbeds has it canceled but Guesty still says confirmed (Guesty no longer syncs Botanica cancellations): check the channel, never re-port; not counted as missing', noRoomRevenue: 'stays whose room revenue the totals feed has not filled yet' },
  }
}
