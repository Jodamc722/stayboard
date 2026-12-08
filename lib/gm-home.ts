// GM HOME — the reads (Jon, 2026-12-07: "the GM page should be high level KPI… Verify if listing
// live, how long from created… manage important things, track high level KPI and be able to manage
// workflows from there").
//
// The page (components/GmHome.tsx) reads the boards that already exist for their own numbers —
// /api/kpi, /api/revenue/sales, /api/reviews/kpi, /api/scorecards, /api/command/day — so a figure on
// the GM home is the same figure as on the page built for it, by construction. THIS file adds only
// what no board had in one place:
//   - every listing with whether a guest can book it, how long since it was created and how long to
//     its first booking (the rules are lib/gm-home-core.ts)
//   - the owner onboardings: where each stands, its live date, what it still owes
//   - the queues that wait on a decision: Eve's asks, the task board, statement items, unpaid stays
//
// Read-only. Each read stands alone: one that fails is named in `degraded` and its block is null —
// never a zero. Cached five minutes for everyone who may open the page (admins; app/api/gm).
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from './supabase-admin'
import { buildAdminDesk } from './admin-desk'
import { getSettingFresh } from './app-settings'
import { OO_INDEX } from './owner-onboard'
import { CHANNEL_LABEL } from './channel-types'
import { listingRow, listingBoard, onboardBoard, type ListingRow, type ListingSummary, type OnboardBoard, type OnboardIn } from './gm-home-core'

export const GM_HOME_TAG = 'gm-home'
/** A listing is "new" for this many days after it was created in Guesty. */
export const NEW_LISTING_DAYS = 90
const TZ = 'America/New_York'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const str = (v: any) => (v == null ? '' : String(v))

export type GmQueue = {
  /** Eve's proposals still waiting for a yes. */
  eveAsks: number | null
  tasks: { open: number; overdue: number; dueThisWeek: number; offline: number } | null
  /** Owner-statement items a reviewer flagged for another look. */
  statements: { review: number; action: number } | null
  unpaid: { count: number; inHouse: number; today: number; week: number } | null
}

export type GmHome = {
  ok: true
  at: string
  today: string
  degraded: string[]
  /** Every listing with its live state and age. The dashboard counts and lists them itself (lib/gm-home-core
   *  listingBoard) so the market and building filter apply; `summary` is the whole portfolio, for anything
   *  that only wants the counts. */
  listings: { rows: ListingRow[]; summary: ListingSummary; windowDays: number } | null
  onboarding: OnboardBoard | null
  queue: GmQueue
}

const withTimeout = <T,>(p: Promise<T>, msLimit: number, what: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(what + ' took too long')), msLimit))])

async function readListings(now: string): Promise<GmHome['listings']> {
  const db = supabaseAdmin()
  const [desk, created] = await Promise.all([
    buildAdminDesk(),
    (async () => {
      const out: Record<string, string> = {}
      for (let from = 0; from < 5000; from += 1000) {
        const { data, error } = await db.from('guesty_listings').select('id, created:raw->>createdAt').order('id').range(from, from + 999)
        if (error) throw new Error('guesty_listings: ' + error.message)
        for (const r of (data || []) as any[]) out[str(r.id)] = str(r.created)
        if (!data || data.length < 1000) break
      }
      return out
    })(),
  ])
  // First confirmed booking, for the listings young enough to be on the new-listing table.
  const cutoff = Date.parse(now) - (NEW_LISTING_DAYS + 1) * 86400000
  const young = desk.rows.map(r => r.id).filter(id => { const t = Date.parse(created[id] || ''); return Number.isFinite(t) && t >= cutoff })
  const first: Record<string, string> = {}
  for (let i = 0; i < young.length; i += 100) {
    const ids = young.slice(i, i + 100)
    for (let from = 0; from < 6000; from += 1000) {
      const { data, error } = await db.from('guesty_reservations').select('listing_id, created_at')
        .in('listing_id', ids).in('status', ['confirmed', 'reserved']).order('created_at', { ascending: true }).range(from, from + 999)
      if (error) throw new Error('guesty_reservations: ' + error.message)
      for (const r of (data || []) as any[]) { const k = str(r.listing_id); if (k && !first[k]) first[k] = str(r.created_at) }
      if (!data || data.length < 1000) break
    }
  }
  const rows = desk.rows.map(r => listingRow({
    id: r.id, name: r.name, building: r.building, market: r.market, active: r.active, listed: r.listed,
    cells: r.channels as any, createdAt: created[r.id] || null, firstBookingAt: first[r.id] || null,
  }, now, CHANNEL_LABEL))
  return { rows, summary: listingBoard(rows, NEW_LISTING_DAYS).summary, windowDays: NEW_LISTING_DAYS }
}

async function readOnboarding(today: string): Promise<OnboardBoard> {
  // The team's own list (lib/owner-onboard-server listRecords reads this same index); read as it is,
  // without the rebuild that page does for old rows — this page writes nothing.
  const idx = await getSettingFresh<OnboardIn[]>(OO_INDEX, [])
  return onboardBoard(Array.isArray(idx) ? idx : [], today)
}

async function readQueue(today: string, degraded: string[]): Promise<GmQueue> {
  const db = supabaseAdmin()
  const nowIso = new Date().toISOString()
  const count = async (q: any, what: string): Promise<number> => {
    const { count: n, error } = await q
    if (error) throw new Error(what + ': ' + error.message)
    return n || 0
  }
  const week = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.parse(today + 'T12:00:00Z') + 7 * 86400000))
  const [eve, tasks, statements, unpaid] = await Promise.allSettled([
    count(db.from('eve_actions').select('id', { count: 'exact', head: true }).eq('status', 'proposed').or(`expires_at.is.null,expires_at.gt.${nowIso}`), 'eve_actions'),
    (async () => {
      const base = () => db.from('board_items').select('id', { count: 'exact', head: true }).eq('status', 'open')
      const [open, overdue, soon, offline] = await Promise.all([
        count(base(), 'board_items'),
        count(base().lt('due_on', today), 'board_items'),
        count(base().gte('due_on', today).lte('due_on', week), 'board_items'),
        count(base().eq('lane', 'Offline listings'), 'board_items'),
      ])
      return { open, overdue, dueThisWeek: soon, offline }
    })(),
    (async () => {
      const [review, action] = await Promise.all([
        count(db.from('owner_audit_reviews').select('item_key', { count: 'exact', head: true }).eq('status', 'review'), 'owner_audit_reviews'),
        count(db.from('owner_audit_reviews').select('item_key', { count: 'exact', head: true }).eq('status', 'action'), 'owner_audit_reviews'),
      ])
      return { review, action }
    })(),
    (async () => {
      const { loadUnpaid } = await import('./unpaid')
      const r = await withTimeout(loadUnpaid(), 12_000, 'unpaid stays')
      const live = r.rows.filter(x => !x.channelPays && !x.inGrace && x.tracking.status !== 'waived')
      return { count: live.length, inHouse: live.filter(x => x.bucket === 'in_house').length, today: live.filter(x => x.bucket === 'today').length, week: live.filter(x => x.bucket === 'week').length }
    })(),
  ])
  const take = <T,>(r: PromiseSettledResult<T>, what: string): T | null => {
    if (r.status === 'fulfilled') return r.value
    degraded.push(what + ': ' + str(r.reason?.message || r.reason).slice(0, 120))
    return null
  }
  return { eveAsks: take(eve, 'Eve asks'), tasks: take(tasks, 'Tasks & Projects'), statements: take(statements, 'Statements'), unpaid: take(unpaid, 'Unpaid stays') }
}

async function assemble(): Promise<GmHome> {
  const at = new Date().toISOString()
  const today = todayET()
  const degraded: string[] = []
  const [listings, onboarding, queue] = await Promise.all([
    readListings(at).catch(e => { degraded.push('Listings: ' + str(e?.message || e).slice(0, 120)); return null }),
    readOnboarding(today).catch(e => { degraded.push('Owner onboarding: ' + str(e?.message || e).slice(0, 120)); return null }),
    readQueue(today, degraded),
  ])
  return { ok: true, at, today, degraded, listings, onboarding, queue }
}

export const buildGmHome = unstable_cache(assemble, ['gm-home-v2'], { tags: [GM_HOME_TAG], revalidate: 300 })
