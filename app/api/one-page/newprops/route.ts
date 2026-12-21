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
import { newPropsFor, type NewPropIn } from '@/lib/one-page-tabs-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET(req: Request) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  const market = new URL(req.url).searchParams.get('market') || 'All'
  if (!['All', 'Miami', 'Broward', 'North', 'NorthAll'].includes(market)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  try {
    const rows = await listWithNext()
    const today = todayET(), now = Date.now()
    const ins: NewPropIn[] = rows.filter(r => !r.archived).map(r => {
      const x = readRow(r, today, now)
      return { code: r.code, name: [r.property, r.unitLabel].filter(Boolean).join(' · '), liveDate: r.liveSince ? undefined : r.liveDate, stage: r.stage, status: x.status, next: x.next, complete: isComplete(x),
        ownerName: r.ownerName, market: marketKnown(r.property, r.address, r.unitLabel), units: r.units, steps: r.steps, listingId: r.listingId }
    })
    return NextResponse.json({ ok: true, market, today, rows: newPropsFor(ins, market, atLeast(g.access.levels['owner-onboarding'], 'view')) })
  } catch (e: any) {
    console.error('one-page newprops', e)
    return NextResponse.json({ ok: false, error: 'Could not read onboarding.' }, { status: 500 })
  }
}
