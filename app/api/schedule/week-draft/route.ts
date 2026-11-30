// THE WEEK, DRAFTED (Jon, 2026-11-30: "a draft of the schedule based on the checkouts and the typical
// patterns of arrivals and departures … suggestions on who should work based on their historical working
// schedule. Use Breezeway, Homebase and Slack"). lib/eve/schedule-draft.
//
//   GET  ?from=YYYY-MM-DD[&market=Miami|Broward]   → the draft: each day's cleans and people needed, each
//                                                    person's days with the reason for every one
//   POST { from, rows: [{ name, market, cells: { date: 'W' | 'W?' | 'OFF' } }] }
//                                                  → the pop-up's choices saved to the Week plan roster
//
// Nothing is written to Homebase or Breezeway by either.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { draftWeekSchedule, saveWeekToRoster } from '@/lib/eve/schedule-draft'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  try { return NextResponse.json(await draftWeekSchedule(sp.get('from'), sp.get('market'))) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 240) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const b = await req.json().catch(() => ({} as any))
  const rows = Array.isArray(b?.rows) ? b.rows.slice(0, 80).map((r: any) => ({ name: String(r?.name || '').slice(0, 80), market: r?.market ? String(r.market) : null, cells: r?.cells && typeof r.cells === 'object' ? r.cells : {} })) : []
  try {
    const r = await saveWeekToRoster(String(b?.from || ''), rows, String(gate.access.email || 'unknown'))
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 240) }, { status: 500 }) }
}
