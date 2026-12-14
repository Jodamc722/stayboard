// THE MONDAY QUALITY AUDIT, ON ITS OWN RUN (Dana's check 2026-12-14). It used to ride inside /api/cron/eve-review;
// on Dec 14 the review, learning run and scorecard used the whole 300 s and the function was killed before the
// quality audit, the expectations desk or the review's own receipt were written. Each now has its own invocation.
// BARE PATH ON PURPOSE: a Vercel cron pointed at a path with a query string never fires.
// Cron (bearer) or a signed-in admin (Eve gate). Without a secret the run ledger keeps it to once every six hours.
import { NextRequest, NextResponse } from 'next/server'
import { cronAllowed, tooSoon } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { runQualityAudit } from '@/lib/eve/quality-audit'
import { eveGate } from '../../agent/route'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const allowed = cronAllowed(req)
  let human: string | null = null
  if (!allowed.viaSecret) {
    const gate = await eveGate()
    if (gate.ok) human = String(gate.access.email || '')
    else if (!allowed.ok) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
    else { const skip = await tooSoon('quality-audit', 6 * 60); if (skip) return NextResponse.json({ ok: true, ...skip }) }
  }
  const q0 = Date.now()
  let quality: any
  try { quality = await runQualityAudit({ by: human || 'cron:quality-audit' }) } catch (e: any) { quality = { ok: false, error: String(e?.message || e).slice(0, 160) } }
  await recordRun({ name: 'quality-audit', ok: !!quality?.ok, itemCount: quality?.ok ? quality.findings.length : 0, error: quality?.ok ? undefined : quality?.error, detail: quality?.ok ? { headline: quality.headline, filed: quality.filed, posted: quality.posted, noSignal: quality.noSignal, model: quality.model, pack: quality.pack } : { pack: quality?.pack }, ms: Date.now() - q0 })
  return NextResponse.json(quality, { status: quality?.ok ? 200 : 500 })
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
