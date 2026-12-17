// ONE-PAGE DESK RAIL (Jon, 2026-12-17): today's and tomorrow's big, VIP and owner stays for one market.
// Read-only. Source = the auto-inspection log (lib/auto-inspections), which already decides big / VIP /
// owner per arrival and tags its market — the same rows the morning brief reads.
import { NextResponse } from 'next/server'
import { upcomingAutoInspections } from '@/lib/auto-inspections'
import { requireVrUser } from '@/lib/vr-gate'
import { railStays } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const m = new URL(req.url).searchParams.get('market') || 'All'
  try {
    const rows = await upcomingAutoInspections(1)
    return NextResponse.json({ ok: true, stays: railStays(rows, m) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
