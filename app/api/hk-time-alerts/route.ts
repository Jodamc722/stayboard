// HOUSEKEEPING TIME ALERTS: dry run (lib/hk-time-alerts). Admins only. Never calls Slack, never writes.
//   GET           → mode, recipients masked, what would send now and what is held (with the reason and the inputs)
//   GET ?hours=1  → the same, with the 1 PM hours check run as if now were its slot
// There is no switch here on purpose: the mode (app_settings hk_time_alerts) changes only on Jon's yes.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { htaSettings, htaDryRun } from '@/lib/hk-time-alerts'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const mask = (id: string | null) => (id ? id.slice(0, 3) + '…' + id.slice(-2) : null)

export async function GET(req: NextRequest) {
  const g = await requireAdmin(); if (!g.ok) return g.res
  const s = await htaSettings()
  try {
    const dry = await htaDryRun(Date.now(), { forceHours: req.nextUrl.searchParams.get('hours') === '1' })
    return NextResponse.json({ ...dry, settings: { mode: s.mode, jon: mask(s.jon), miami: mask(s.miami), broward: mask(s.broward) } })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not read Breezeway, Homebase or Eric\'s feed. Nothing would send.' }, { status: 502 })
  }
}
