// Today → Cancellations (Jon, 2026-12-23). Read-only: the stays the cancellation watch caught recently.
import { NextRequest, NextResponse } from 'next/server'
import { requireVrUser } from '@/lib/vr-gate'
import { recentCancellations } from '@/lib/cancel-watch'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const days = Math.min(30, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 7))
  try { return NextResponse.json({ ok: true, days, rows: await recentCancellations(days) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
