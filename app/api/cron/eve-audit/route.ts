// The standing audit, once a day. Runs the checks and updates the tab. It no longer says anything
// in Slack (Jon, 2026-09-15: "kill those and have a tab in the app").
//
// IT USED TO POST, AND THE RESTRAINT WAS MEANT TO BE THE FEATURE: newly-opened findings only, never
// the whole open list, because an alert that repeats trains people to mute the channel. That was the
// right instinct applied to the wrong medium. This is the app auditing ITSELF — sync freshness,
// unanswered reviews, guests stuck in the pipeline — and none of it is information the field crew in
// #vr-ops can act on. It was pushing app-health noise into the channels where operational
// information lives, which is the same way a channel gets muted, just slower.
//
// So it reports to /system-health, where a finding stays open until somebody deals with it and is
// still there next week if nobody did. That is strictly better than an alert nobody can act on:
// nothing expires, nothing scrolls away, and the count is visible whenever you go looking.
//
// It also drops from hourly to once a day. The checks read sync timestamps, review backlogs and
// pipeline counts — things that move on the scale of days. Twenty-four runs a day to notice a
// thing that changes weekly was never buying anything. Run it by hand from the tab when you have
// just fixed something and want to know whether it took.
import { NextRequest, NextResponse } from 'next/server'
import { runAudit } from '@/lib/eve/audit'
import { eveGate } from '../../agent/route'
import { recordRun } from '@/lib/automation-runs'
import { requireCron, tooSoon } from '@/lib/cron-auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: NextRequest) { return run(req) }
export async function GET(req: NextRequest) { return run(req) }


async function run(req: NextRequest) {
  // AUTH: the scheduler's bearer, or an Eve admin running it from the tab (lib/cron-auth).
  const gate = await requireCron(req, { fallback: eveGate })
  if (!gate.ok) return gate.res
  const viaCron = gate.viaSecret
  if (!viaCron && !gate.access) {
    // Local dev without a secret: the scheduled cadence and no more.
    const skip = await tooSoon('eve-audit', 45)
    if (skip) return NextResponse.json({ ok: true, ...skip })
  }

  const res = await runAudit()

  // LEARNING UPKEEP (Learning system PR 1, Jon approved 2026-12-10). Each step fails open on its own.
  //   · fade-out: unconfirmed memories nothing ever drew on, over 30 days old (undo on Settings → Eve → Memory)
  //   · the learning ledger keeps a year
  //   · the trainer proposes rules from repeated edits (Learning PR 2; learning_caps.trainer = 0 stops it)
  let learning: Record<string, any> = {}
  try { const { fadeUnusedPending } = await import('@/lib/eve/memory-audit'); const f = await fadeUnusedPending('eve-audit nightly'); learning.faded = f.faded; if (f.error) learning.fadeError = f.error } catch (e: any) { learning.fadeError = String(e?.message || e).slice(0, 160) }
  try {
    const { supabaseAdmin } = await import('@/lib/supabase-admin')
    const { count, error } = await supabaseAdmin().from('learning_events').delete({ count: 'exact' }).lt('at', new Date(Date.now() - 365 * 864e5).toISOString())
    learning.trimmed = error ? 0 : (count || 0)
  } catch { learning.trimmed = 0 }
  // Learning PR 2: rule proposals from the last 14 days of edits, after the fade. Pending until a person approves on /learning.
  try { const { nightlyProposals } = await import('@/lib/learning/trainer'); learning.trainer = await nightlyProposals() } catch (e: any) { learning.trainer = { ok: false, error: String(e?.message || e).slice(0, 160) } }

  // RED ONLY (restart plan, Jon 2026-12-17): newly opened critical findings go to the owning agent's desk feed.
  // Off unless app_settings audit_red_ping.on; fails open.
  let red: Record<string, any> = {}
  try { const { redPing } = await import('@/lib/eve/audit-red'); red = await redPing((res as any)?.opened || []) } catch (e: any) { red = { error: String(e?.message || e).slice(0, 160) } }

  // NO SLACK. The findings live on /system-health. `posted` stays in the response shape so the
  // automation-runs record and anything reading this endpoint keep the same contract.
  const posted: string | null = null

  recordRun({ name: 'eve-audit', ok: true, itemCount: (res as any)?.open?.length ?? (res as any)?.found ?? undefined, detail: { posted, resolved: (res as any)?.resolved?.length } })
  return NextResponse.json({ ...res, learning, red, ranBy: viaCron ? 'cron' : 'admin', posted, reportsTo: '/system-health' })
}
