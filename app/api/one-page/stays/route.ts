// ONE-PAGE DESK RAIL (Jon, 2026-12-17): today's and tomorrow's big, VIP and owner stays for one market.
// Read-only. Source = the auto-inspection log (lib/auto-inspections), which already decides big / VIP /
// owner per arrival and tags its market — the same rows the morning brief reads.
import { NextResponse } from 'next/server'
import { upcomingAutoInspections } from '@/lib/auto-inspections'
import { requireLevel } from '@/lib/access'
import { railStays } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  // Who arrives as an owner or VIP, where and when, is the plan page's to see, not every login (Vic).
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const q = new URL(req.url).searchParams.get('market') || 'All'
  if (!['All', 'Miami', 'Broward', 'North', 'NorthAll'].includes(q)) return NextResponse.json({ ok: true, stays: [] })
  const m = q
  try {
    const rows = await upcomingAutoInspections(1)
    return NextResponse.json({ ok: true, stays: railStays(rows, m) })
  } catch (e: any) {
    console.error('one-page stays', e)
    return NextResponse.json({ ok: false, error: 'Could not load stays.' }, { status: 500 })
  }
}
