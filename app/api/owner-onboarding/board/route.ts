// THE ONBOARDING BOARD (lib/onboard-board).
//   GET                                       → { rows, syncedAt }: every home being set up and where each step stands
//   POST { code, unit, step, state, note? }   → mark one step; state null clears the mark
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { boardRows, setMark } from '@/lib/onboard-board'
import { isMark, isStep } from '@/lib/onboard-board-rules'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  try { return NextResponse.json({ ok: true, ...(await boardRows()) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-onboarding', 'edit'); if (!g.ok) return g.res
  const b: any = await req.json().catch(() => ({}))
  if (!isStep(b?.step) || !(b.state === null || isMark(b.state))) return NextResponse.json({ ok: false, error: 'Unknown step or state.' }, { status: 400 })
  const r = await setMark({ code: String(b.code || ''), unit: String(b.unit || ''), step: b.step, state: b.state, note: String(b.note || '').trim().slice(0, 300), by: String(g.access.email || 'the team') })
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
