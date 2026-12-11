// Proposed rules (Learning PR 2): GET the list (?snoozed=1 for the snoozed ones); POST a decision
// { op: approve | edit | reject | snooze | unsnooze | undo, id, text?, reason? }. Who may decide is lib/learning/rules approverFor.
import { NextRequest, NextResponse } from 'next/server'
import { learningGate } from '../_gate'
import { listProposals, decide } from '@/lib/learning/board'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await learningGate()
  if (!g.ok) return g.res
  try {
    const snoozed = req.nextUrl.searchParams.get('snoozed') === '1'
    const r = await listProposals(g.viewer, { snoozed })
    return NextResponse.json({ ok: true, me: { name: g.viewer.name, tier: g.viewer.tier, team: g.viewer.team }, ...r })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const g = await learningGate({ write: true })
  if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const op = String(b?.op || '')
  if (!['approve', 'edit', 'reject', 'snooze', 'unsnooze', 'undo'].includes(op)) return NextResponse.json({ ok: false, error: 'op must be approve, edit, reject, snooze, unsnooze or undo' }, { status: 400 })
  const r = await decide({ op: op as any, id: String(b?.id || ''), text: b?.text == null ? undefined : String(b.text), reason: b?.reason == null ? undefined : String(b.reason) }, g.viewer)
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
