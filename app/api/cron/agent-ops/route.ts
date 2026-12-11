// AGENT OPS QUEUE (Jon 2026-12-11): every 5 minutes, runs the queued rows of agent_ops (migration 208) once each.
// See lib/agent-ops.ts. Leaves an automation_runs row named 'agent-ops' only when a row was taken.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { runAgentOps } from '@/lib/agent-ops'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req, { fallback: async () => { const { requireAdmin } = await import('@/lib/access'); return requireAdmin('owner') } })
  if (!gate.ok) return gate.res
  const t0 = Date.now()
  let r: Awaited<ReturnType<typeof runAgentOps>>
  try { r = await runAgentOps() }
  catch (e: any) { r = { ok: false, taken: 0, ran: 0, refused: 0, errors: [String(e?.message || e)] } }
  if (r.taken || !r.ok) await recordRun({ name: 'agent-ops', ok: r.ok, itemCount: r.ran, detail: { taken: r.taken, ran: r.ran, refused: r.refused }, ms: Date.now() - t0, error: r.errors.join('; ').slice(0, 500) || null })
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
export const GET = run
export const POST = run
