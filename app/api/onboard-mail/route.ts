// ONBOARDING BY EMAIL — the team's side (lib/onboard-mail).
//   GET                              → the switch, the address and the last emails handled
//   POST { op: 'on' | 'off' }        → turn it on or off
//   POST { op: 'check' }             → run one pass now
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { onboardState, setOnboardOn, scanOnboardMail } from '@/lib/onboard-mail'
import { ONBOARD_ADDRESS } from '@/lib/onboard-mail-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  const s = await onboardState()
  return NextResponse.json({ ok: true, address: ONBOARD_ADDRESS, on: s.on, lastRun: s.lastRun, lastError: s.lastError, handled: s.handled.slice(0, 30) })
}
export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-onboarding', 'edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const who = String(g.access.email || 'team')
  if (b.op === 'on' || b.op === 'off') { const s = await setOnboardOn(b.op === 'on', who); return NextResponse.json({ ok: true, on: s.on }) }
  if (b.op === 'check') { const r = await scanOnboardMail({ force: true, by: who, budgetMs: 150_000, origin: req.nextUrl.origin }); return NextResponse.json(r) }
  return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
}
