// THE MONDAY EXPECTATIONS DESK, ON ITS OWN RUN (Dana's check 2026-12-14): split out of /api/cron/eve-review, which
// ran out of its 300 s before reaching it (see app/api/cron/eve-quality). BARE PATH ON PURPOSE (query-string crons
// never fire). Cron (bearer) or a signed-in admin (Eve gate); without a secret, once every six hours.
import { NextRequest, NextResponse } from 'next/server'
import { cronAllowed, tooSoon } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { runExpectationsDesk } from '@/lib/eve/expectations'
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
    else { const skip = await tooSoon('expectations', 6 * 60); if (skip) return NextResponse.json({ ok: true, ...skip }) }
  }
  const e0 = Date.now()
  let expectations: any
  try { expectations = await runExpectationsDesk({ by: human || 'cron:expectations' }) } catch (e: any) { expectations = { ok: false, error: String(e?.message || e).slice(0, 160) } }
  await recordRun({ name: 'expectations', ok: !!expectations?.ok, itemCount: expectations?.ok ? expectations.written : 0, error: expectations?.ok ? undefined : expectations?.error, detail: expectations?.ok ? { reopened: expectations.reopened, model: expectations.model, pack: expectations.pack, buildings: expectations.buildings } : { pack: expectations?.pack }, ms: Date.now() - e0 })
  return NextResponse.json(expectations, { status: expectations?.ok ? 200 : 500 })
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
