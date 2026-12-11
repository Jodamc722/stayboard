// NIGHTLY FAQ REBUILD (Properties/Hank, 2026-12-11): the same build as the owner's "Rebuild from Guesty" button on /faq,
// once a night at ~3 AM ET, so /faq follows Guesty without anyone pressing it. buildFaq keeps what people wrote
// (unit_faq.quirks, property_faq quirks/contacts/owners) and only deletes buildings that have none of that.
// Each run leaves an automation_runs row named 'faq-rebuild' with the counts.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { buildFaq } from '@/lib/unit-faq'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const t0 = Date.now()
  let r: Awaited<ReturnType<typeof buildFaq>>
  try { r = await buildFaq({ by: 'cron:faq-rebuild' }) }
  catch (e: any) { r = { ok: false, ready: false, units: 0, buildings: 0, secrets: 0, codeChanges: 0, withQuestions: 0, error: String(e?.message || e) } }
  await recordRun({ name: 'faq-rebuild', ok: r.ok, itemCount: r.units, detail: { units: r.units, buildings: r.buildings, codeChanges: r.codeChanges, withQuestions: r.withQuestions }, ms: Date.now() - t0, error: r.error || null })
  // Counts only: the secrets count is a number, never a value.
  return NextResponse.json({ ok: r.ok, units: r.units, buildings: r.buildings, codeChanges: r.codeChanges, withQuestions: r.withQuestions, error: r.error }, { status: r.ok ? 200 : 500 })
}
export const GET = run
export const POST = run
