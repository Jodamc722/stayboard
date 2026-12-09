// AUTO ARRIVAL INSPECTIONS — cron runner + signed-in preview.
//
//   GET                → run: create + assign inspections for firing arrivals (cron or signed-in)
//   GET ?preview=1     → dry run: list what WOULD fire, touch nothing (signed-in)
//
// Runs hourly-ish via vercel.json; exactly-once is enforced by auto_inspections.reservation_id,
// so the schedule can be aggressive without ever double-tasking an inspector. See
// lib/auto-inspections.ts for the rules (big arrival / VIP / owner stay / arrival into a unit with a
// bad review / a new low review) and who gets assigned.
import { NextRequest, NextResponse } from 'next/server'
import { runAutoInspections, runArrivalFeedbackInspections, runLowReviewInspections, retireArrivalInspections, retireNoServiceInspections, runDeepCleanInspections, backfillInspectionTemplates } from '@/lib/auto-inspections'
import { runTrainingInspections } from '@/lib/training-inspections'
import { runPmRecurrence, pmRecurrenceRanWithin } from '@/lib/pm-recurrence'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt, recordRun } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// RECEIPT (2026-09-28): one row per real run (a preview writes none), counting inspections created.
const receipted = withRouteReceipt<NextRequest>('auto-inspections', run, {
  skipWhen: (req) => new URL(req.url).searchParams.get('preview') === '1',
  // Every inspection this run filed, whichever rule filed it (low-review and deep-clean were left out before).
  count: (b) => (typeof b.created === 'number' ? b.created + (Number(b.arrivalFeedback?.created) || 0) + (Number(b.lowReviews?.created) || 0) + (Number(b.deepCleanInspections?.created) || 0) + (Number(b.trainingInspections?.created) || 0) : undefined),
})
export async function GET(req: NextRequest) { return receipted(req) }

async function run(req: NextRequest) {
  // The scheduler's bearer, or a signed-in admin (lib/cron-auth requireCron). The spoofable
  // `x-vercel-cron` leniency is gone.
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = new URL(req.url).searchParams
  const preview = sp.get('preview') === '1'

  // PREVIEW IS FOR SIGNED-IN HUMANS, FULL STOP. It returns guest names and reservation values.
  if (preview && !gate.access) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  try {
    const out = await runAutoInspections({ dryRun: preview })
    // Arrivals into a unit with a bad review (Jon, 2026-09-30: "quality inspection should be
    // auto-generated. It shouldn't be required or asked for"). AFTER the arrival inspections, so a
    // big/VIP/owner walk just filed for the same stay counts as the open inspection that covers it;
    // BEFORE the low-review rule, so a review this files is not filed a second time there. Own try.
    let arrivalFeedback: any = null
    try { arrivalFeedback = await runArrivalFeedbackInspections({ dryRun: preview }) } catch (e: any) { arrivalFeedback = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // Low-review inspections ride the same cron (Jon, 2026-08-25): bad reviews fire a quality
    // inspection on the unit's next checkout, and unfinished ones roll forward. Its own try —
    // a review hiccup never blocks the arrival inspections.
    let lowReviews: any = null
    try { lowReviews = await runLowReviewInspections({ dryRun: preview }) } catch (e: any) { lowReviews = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // Arrival inspections that were never walked are retired the morning after the arrival
    // (Jon, 2026-09-28: time-sensitive — "if not completed, delete the task"). Own try, same reason.
    let retired: any = null
    try { retired = await retireArrivalInspections({ dryRun: preview }) } catch (e: any) { retired = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // Open inspections at a no-inspection building (Botanica) are cancelled, not left on the
    // supervisors' lists (Jon, 2026-11-20). Own try.
    let noService: any = null
    try { noService = await retireNoServiceInspections({ dryRun: preview }) } catch (e: any) { noService = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // EVERY DEEP CLEAN GETS A SUPERVISOR INSPECTION (Jon, 2026-10-16): a deep clean that finished
    // files "Deep clean inspection — <unit>" for the market supervisor, with the Deep Clean
    // Inspection 1.0 checklist. Own try — reads the task mirror, not the reservations.
    let deepCleans: any = null
    try { deepCleans = await runDeepCleanInspections({ dryRun: preview }) } catch (e: any) { deepCleans = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // TRAINING INSPECTIONS (Jon, 2026-12-09): a new hire's first cleans (per their role path) each get a
    // supervisor inspection with the note TRAINING INSPECTION. Own try.
    let training: any = null
    try { training = await runTrainingInspections({ dryRun: preview }) } catch (e: any) { training = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // THE 1.0 TEMPLATES ON THE TASKS ALREADY OPEN (Jon, 2026-10-16: "start using big arrival
    // inspection immediately"): open inspections and deep cleans created before the templates
    // existed get theirs attached in place. Exactly once per task; verified on the first attach.
    let templates: any = null
    try { templates = await backfillInspectionTemplates({ dryRun: preview }) } catch (e: any) { templates = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    // PM RECURRENCE rides this line too (Jon, 2026-09-28: a completed cadence task books the next
    // one). Heavier than the rest — it reads a year of task history — so at most every six hours,
    // and never on a preview. Own try.
    let pm: any = null
    if (!preview) {
      try { pm = (await pmRecurrenceRanWithin(6)) ? { skipped: 'ran within 6h' } : await runPmRecurrence() } catch (e: any) { pm = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    }
    // ONE RECEIPT PER CREATOR (2026-11-09, Upkeep → Automations): the route's own receipt says the
    // cron ran; these say what each rule did, so the Automations tab can show "last run · made N" per
    // row. Counts only — no guest or unit names. Never on a preview; recordRun never throws.
    if (!preview) {
      const part = (name: string, r: any, extra: Record<string, any> = {}) => {
        if (!r) return Promise.resolve()
        const off = r.enabled === false
        return recordRun({
          name, ok: r.ok !== false && !r.error, itemCount: Number(r.created) || 0,
          detail: { ...(off ? { disabled: true } : {}), failed: Number(r.failed) || 0, ...extra },
          error: r.error ? String(r.error) : null,
        })
      }
      await Promise.all([
        part('insp-prearrival', out, { scanned: out.scanned, candidates: out.candidates.length, skippedNoBreezeway: out.skippedNoBreezeway, retired: retired ? (retired.retired || []).length : 0 }),
        part('insp-arrival-feedback', arrivalFeedback, { covered: Number(arrivalFeedback?.covered) || 0, movedForward: Number(arrivalFeedback?.movedForward) || 0 }),
        part('insp-low-review', lowReviews, { movedForward: Number(lowReviews?.movedForward) || 0, alreadyCovered: Number(lowReviews?.alreadyCovered) || 0, waitingForCheckout: Number(lowReviews?.waitingForCheckout) || 0 }),
        part('insp-deep-clean', deepCleans, { alreadyFiled: Number(deepCleans?.alreadyFiled) || 0 }),
        part('insp-training', training, { people: Number(training?.people) || 0 }),
        // Only when the pass actually ran (it is held to once every six hours).
        pm && !pm.skipped ? part('pm-recurrence', pm, { proposed: Number(pm.proposed) || 0, moved: Number(pm.moved) || 0, waiting: Number(pm.waiting) || 0, capped: Number(pm.capped) || 0 }) : Promise.resolve(),
      ])
    }
    // The cron's own response carries counts only — no guest data on the scheduler's path.
    if (!preview && !gate.access) {
      return NextResponse.json({
        ok: out.ok, enabled: out.enabled !== false, scanned: out.scanned, created: out.created, failed: out.failed, skippedNoBreezeway: out.skippedNoBreezeway, candidates: out.candidates.length,
        arrivalFeedback: arrivalFeedback ? { ok: arrivalFeedback.ok, created: arrivalFeedback.created, covered: arrivalFeedback.covered, movedForward: arrivalFeedback.movedForward, failed: arrivalFeedback.failed, error: arrivalFeedback.error } : null,
        lowReviews: lowReviews ? { ok: lowReviews.ok, created: lowReviews.created, movedForward: lowReviews.movedForward, alreadyCovered: lowReviews.alreadyCovered, waitingForCheckout: lowReviews.waitingForCheckout, failed: lowReviews.failed } : null,
        retiredArrivalInspections: retired ? { ok: retired.ok, found: retired.found, retired: (retired.retired || []).length, failed: (retired.failed || []).length } : null,
        retiredNoService: noService ? { ok: noService.ok, found: noService.found, retired: (noService.retired || []).length, failed: (noService.failed || []).length, error: noService.error } : null,
        deepCleanInspections: deepCleans ? { ok: deepCleans.ok, enabled: deepCleans.enabled, scanned: deepCleans.scanned, created: deepCleans.created, failed: deepCleans.failed, alreadyFiled: deepCleans.alreadyFiled, notOurs: deepCleans.notOurs, error: deepCleans.error } : null,
        templateBackfill: templates ? { ok: templates.ok, scanned: templates.scanned, attached: (templates.attached || []).length, alreadyTemplated: templates.alreadyTemplated, failed: (templates.failed || []).length, verified: templates.verified, stopped: templates.stopped, error: templates.error } : null,
        trainingInspections: training ? { ok: training.ok, people: training.people, created: training.created, failed: training.failed, error: training.error } : null,
        pmRecurrence: pm ? { ok: pm.ok, skipped: pm.skipped, created: pm.created, proposed: pm.proposed, moved: pm.moved, error: pm.error } : null,
      })
    }
    return NextResponse.json({ ...out, arrivalFeedback, lowReviews, retiredArrivalInspections: retired, retiredNoService: noService, deepCleanInspections: deepCleans, trainingInspections: training, templateBackfill: templates, pmRecurrence: pm })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
