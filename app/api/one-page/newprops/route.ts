// ONE-PAGE DESK · NEW PROPERTIES (Jon 2026-12-18: the desk shows "any new properties coming online"). GET ?market=
// → homes still onboarding in that market: name, go-live date, stage, status, next step, owner's first name (owner-onboarding:view only).
// Rows carry an opaque key, never the onboarding code (it opens the owner's page). Read-only; no emails, addresses, notes, fees or links to the owner's page. Gate = plan:view (the desk).
// Rules: lib/one-page-tabs-rules (newPropsFor).
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { listWithNext } from '@/lib/owner-onboard-list'
import { readRow, isComplete } from '@/lib/owner-onboard-next'
import { marketKnown } from '@/lib/segments'
import { newPropsFor, planAdjust, type NewPropIn } from '@/lib/one-page-tabs-rules'
import { rosterUnits } from '@/lib/drr-feeds'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET(req: Request) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  const market = new URL(req.url).searchParams.get('market') || 'All'
  if (!['All', 'Miami', 'Broward', 'North', 'NorthAll'].includes(market)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  try {
    // Eric's plan: the DRR unit roster's `since` month per Guesty listing (one row, synced by the revenue cron).
    const [rows, roster] = await Promise.all([listWithNext(), supabaseAdmin().from('rev_feed_row').select('row').eq('feed', 'unit-roster').eq('month', '').order('synced_at', { ascending: false }).limit(1)
      .then(({ data }) => rosterUnits(((data || []) as any[])[0]?.row), () => new Map())])
    const planOf = new Map<string, string>(), liveOf = new Set<string>()
    for (const u of Array.from(roster.values())) { if (u.listingId && u.since) planOf.set(u.listingId, u.since); if (u.listingId && /^live$/i.test(u.status || '')) liveOf.add(u.listingId) }
    const today = todayET(), now = Date.now()
    // Already taking guests: a stay began on the row's own listing (not only for rows past their live date, which is all
    // lib/owner-onboard-list checks). Dana 12-21: Arya 906/1 live since Nov 25 still showed as coming online.
    const lids = Array.from(new Set(rows.filter(r => !r.archived && r.listingId).map(r => String(r.listingId))))
    const firstStay = new Map<string, string>()
    if (lids.length) {
      const { data } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in').in('listing_id', lids).lte('check_in', today)
        .in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').limit(2000)
      for (const x of (data || []) as any[]) { const l = String(x.listing_id), d = String(x.check_in || '').slice(0, 10); if (d && !firstStay.has(l)) firstStay.set(l, d) }
    }
    const ins: NewPropIn[] = rows.filter(r => !r.archived).map(r => {
      const x = readRow(r, today, now)
      return { code: r.code, name: [r.property, r.unitLabel].filter(Boolean).join(' · '), liveDate: r.liveSince ? undefined : r.liveDate, stage: r.stage, status: x.status, next: x.next, complete: isComplete(x),
        ownerName: r.ownerName, market: marketKnown(r.property, r.address, r.unitLabel), units: r.units, steps: r.steps, listingId: r.listingId,
        liveSince: r.liveSince || (r.listingId ? firstStay.get(String(r.listingId)) : undefined) || undefined, planSince: r.listingId ? planOf.get(String(r.listingId)) || null : null, planLive: !!r.listingId && liveOf.has(String(r.listingId)) }
    })
    return NextResponse.json({ ok: true, market, today, rows: newPropsFor(planAdjust(ins, today), market, atLeast(g.access.levels['owner-onboarding'], 'view')) })
  } catch (e: any) {
    console.error('one-page newprops', e)
    return NextResponse.json({ ok: false, error: 'Could not read onboarding.' }, { status: 500 })
  }
}
