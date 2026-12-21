// /api/weekly/staffing?markets=Miami,Broward,North — the weekly meeting's "Staffing needs" slide (Jon, 2026-12-21:
// "we're gonna discuss staffing needs this first meeting"). Who is working in each market now, by role, from the
// staffing feed (lib/staffing-derived: Homebase schedules + Breezeway assignments, the same rows Eric's DRR reads),
// with the week ahead's planned hours and the last 30 days of departure cleans per housekeeper.
// Weekly meeting view only. First name and last initial only; no wages, phones or emails leave here.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { getStaffing } from '@/lib/staffing-derived'
import { staffingView, MARKET_KEYS } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  const asked = String(req.nextUrl.searchParams.get('markets') || '').split(',').map(s => s.trim()).filter(m => MARKET_KEYS.indexOf(m) >= 0)
  const markets = asked.length ? Array.from(new Set(asked)) : MARKET_KEYS
  try {
    const s = await getStaffing()
    const byMarket: Record<string, ReturnType<typeof staffingView>> = {}
    for (const m of markets) byMarket[m] = staffingView(s.rows as any, [m])
    return NextResponse.json({ ok: true, from: s.from, to: s.to, builtAt: s.builtAt, complete: s.complete, byMarket }, { headers: NO_STORE })
  } catch (e: any) {
    console.error('weekly staffing', e)
    return NextResponse.json({ ok: false, error: 'Could not read staffing.' }, { status: 500, headers: NO_STORE })
  }
}
