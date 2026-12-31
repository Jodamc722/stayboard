// THE BUILDING'S STEPS FOR ONE HOME (lib/onboard-board, lib/building-steps). `row` is the board's opaque handle. Our team only:
// the owner's page never reads this.
//   GET ?row=                      → the steps in order, what is on file, and the first email to the building (nothing is sent)
//   POST { row, steps: [id], live? } → put those steps on the home's to-dos; one already there is skipped
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { addSteps, buildingSteps } from '@/lib/onboard-board'
import { cleanDay } from '@/lib/onboard-board-rules'

export const dynamic = 'force-dynamic'
const broke = (e: any) => { console.error('[building-steps]', e?.message || e); return NextResponse.json({ ok: false, error: 'The building steps could not be read or saved. Try again.' }, { status: 500 }) }

export async function GET(req: NextRequest) {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  if (!isVrLogin(g.access)) return hotelOnlyRes()
  try {
    const r = await buildingSteps(String(req.nextUrl.searchParams.get('row') || ''), atLeast(g.access.levels['owner-notes'], 'view'))
    return r ? NextResponse.json({ ok: true, ...r }) : NextResponse.json({ ok: false, error: 'That home is no longer on the board.' }, { status: 404 })
  } catch (e) { return broke(e) }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-notes', 'edit'); if (!g.ok) return g.res
  const v = await requireLevel('owner-onboarding', 'view'); if (!v.ok) return v.res   // only on homes they can see
  if (!isVrLogin(g.access)) return hotelOnlyRes()
  const b: any = await req.json().catch(() => ({}))
  const ids = Array.isArray(b?.steps) ? b.steps.filter((x: unknown): x is string => typeof x === 'string').slice(0, 100) : []
  if (!ids.length) return NextResponse.json({ ok: false, error: 'Pick a step.' }, { status: 400 })
  try { const r = await addSteps({ row: String(b?.row || ''), ids, live: cleanDay(b?.live) || null, by: g.access.email || null }); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) } catch (e) { return broke(e) }
}
