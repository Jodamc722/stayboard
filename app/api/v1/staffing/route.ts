// STAFFING FEED (Jon 2026-12-18 22:54Z: "use my staffing to teach his"). Who the housekeeping KPI applies to, derived
// from where people are scheduled (Homebase) and assigned (Breezeway): home market, role, KPI applies + why, start/end,
// planned hours per day (next 7 days). For Eric's DRR to read with its existing key. No wages, phones or emails.
// Rules: lib/staffing-rules. `complete: false` means a Homebase week or shift day failed; read it as partial.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { getStaffing } from '@/lib/staffing-derived'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'schedule'); if (!g.ok) return g.res
  try {
    const s = await getStaffing()
    const market = String(req.nextUrl.searchParams.get('market') || '')
    const rows = market ? s.rows.filter(r => r.homeMarket.toLowerCase() === market.toLowerCase()) : s.rows
    return g.send(rows, { count: rows.length, builtAt: s.builtAt, from: s.from, to: s.to, complete: s.complete })
  } catch (e) {
    console.error('v1 staffing', e)
    return g.refuse(NextResponse.json({ ok: false, error: 'Could not build staffing.' }, { status: 500 }))
  }
}
