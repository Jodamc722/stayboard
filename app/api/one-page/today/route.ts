// ONE-PAGE DESK · OPS TODAY extras (Jon 2026-12-18: "the ops view of today"). The day's tasks come from
// /api/command-center; this adds what that route doesn't carry, for one market:
//   arrivals   listingId → check-in time for today's arrivals (Guesty default check-in on the listing, 4 PM if unset)
//   issues     open maintenance / safety glitches on a unit that departs or arrives today: unit + category only
//              (no guest name, no overview text, no refund or service rows)
//   openClose  today's open / close record (who opened, who closed)
// Read-only. Gate = the schedule view, the same as /api/command-center. Rules: lib/one-page-today-rules.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { FIELD_CATEGORY, type TodayExtra } from '@/lib/one-page-today-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
// A display name gives its first word; an email (or anything with digits) gives no name at all, so a personal
// address's local part never shows as a "first name" (Vic, PR 489).
const first = (s: string | null | undefined) => { const v = str(s).trim(); if (!v || /[@\d]/.test(v)) return null; return v.split(/\s+/)[0].slice(0, 24) || null }

export async function GET(req: Request) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  const market = new URL(req.url).searchParams.get('market') || 'All'
  if (!['All', 'Miami', 'Broward', 'North'].includes(market)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const day = todayET()
  try {
    const db = supabaseAdmin()
    const [units, arr, dep, oc, inh] = await Promise.all([
      liveListings(),
      db.from('guesty_reservations').select('listing_id').gte('check_in', day).lte('check_in', day + 'T23:59:59').in('status', ['confirmed', 'checked_in']).limit(1000),
      db.from('guesty_reservations').select('listing_id').gte('check_out', day).lte('check_out', day + 'T23:59:59').in('status', ['confirmed', 'checked_in', 'checked_out']).limit(1000),
      db.from('oc_days').select('opened_by,opened_at,closed_by,closed_at').eq('day', day).maybeSingle(),
      // In house tonight (ops thread 12-21 red rule): a stay that began on or before today and ends after today.
      db.from('guesty_reservations').select('listing_id').lte('check_in', day + 'T23:59:59').gt('check_out', day + 'T23:59:59').in('status', ['confirmed', 'checked_in']).limit(2000),
    ])
    const mk: Record<string, string> = {}
    for (const u of units) mk[u.listingId] = u.market
    const mine = (lid: string) => !!mk[lid] && (market === 'All' || mk[lid] === market)
    const arrIds = Array.from(new Set(((arr.data || []) as any[]).map(r => str(r.listing_id)).filter(mine)))
    const depIds = ((dep.data || []) as any[]).map(r => str(r.listing_id)).filter(mine)
    const times: Record<string, string> = {}
    if (arrIds.length) {
      const { data } = await db.from('guesty_listings').select('id,ci:raw->>defaultCheckInTime').in('id', arrIds)
      for (const l of (data || []) as any[]) times[str(l.id)] = str(l.ci) || '16:00'
    }
    const arrivals: Record<string, string> = {}
    for (const id of arrIds) arrivals[id] = times[id] || '16:00'
    const turning = Array.from(new Set([...arrIds, ...depIds]))
    let issues: TodayExtra['issues'] = []
    if (turning.length) {
      const { data } = await db.from('glitches').select('id,unit,listing_id,category,created_at,status').in('listing_id', turning)
        .not('status', 'in', '("done","resolved","closed")').limit(200)
      issues = ((data || []) as any[]).filter(x => FIELD_CATEGORY.test(str(x.category)))
        .map(x => ({ id: str(x.id), unit: str(x.unit) || 'Unit', listingId: str(x.listing_id) || null, category: str(x.category).replace(/^Maintenance\s*-\s*/i, ''), since: str(x.created_at).slice(0, 10) }))
    }
    const o: any = oc.data || null
    const openClose = { opened: !!o?.opened_at, closed: !!o?.closed_at, openedBy: o?.opened_at ? first(o.opened_by) : null, closedBy: o?.closed_at ? first(o.closed_by) : null }
    const occupied = Array.from(new Set(((inh.data || []) as any[]).map(r => str(r.listing_id)).filter(mine)))
    const out: TodayExtra = { arrivals, issues, openClose, occupied }
    return NextResponse.json({ ok: true, day, market, ...out })
  } catch (e: any) {
    console.error('one-page today', e)
    return NextResponse.json({ ok: false, error: 'Could not read the day.' }, { status: 500 })
  }
}
