// Live rules (Learning PR 2): GET the list; POST { op: retire | unretire, id }. Retire takes a rule out of every prompt
// from today (nothing deleted); the same person can undo it the same day.
import { NextRequest, NextResponse } from 'next/server'
import { learningGate } from '../_gate'
import { listLiveRules, retireRule } from '@/lib/learning/board'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await learningGate()
  if (!g.ok) return g.res
  try { return NextResponse.json({ ok: true, rules: await listLiveRules(g.viewer) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const g = await learningGate({ write: true })
  if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const op = String(b?.op || '')
  if (op !== 'retire' && op !== 'unretire') return NextResponse.json({ ok: false, error: 'op must be retire or unretire' }, { status: 400 })
  const r = await retireRule(String(b?.id || ''), g.viewer, op === 'unretire')
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
