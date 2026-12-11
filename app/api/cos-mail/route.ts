// THE CHIEF OF STAFF EMAIL — the switch (lib/cos-mail). Owner only, like the Agent desk.
//   GET                              → the switch, the address and the last emails handled
//   POST { op: 'on' | 'off' }        → turn it on or off
//   POST { op: 'check' }             → run one pass now
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireOwnerRead } from '@/lib/access'
import { cosState, setCosOn, scanCosMail } from '@/lib/cos-mail'
import { COS_ADDRESS } from '@/lib/cos-mail-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const g = await requireOwnerRead(); if (!g.ok) return g.res
  const s = await cosState()
  return NextResponse.json({ ok: true, address: COS_ADDRESS, on: s.on, lastRun: s.lastRun, lastError: s.lastError, handled: s.handled.slice(0, 30) })
}
export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const who = String(g.access.email || 'team')
  if (b.op === 'on' || b.op === 'off') { const s = await setCosOn(b.op === 'on', who); return NextResponse.json({ ok: true, on: s.on }) }
  if (b.op === 'check') { const r = await scanCosMail({ force: true, by: who, budgetMs: 150_000 }); return NextResponse.json(r) }
  return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
}
