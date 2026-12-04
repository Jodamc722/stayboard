// Nightly: Eve practises on real cases, then checks what she is holding against what the team does.
//
// Jon, 2026-12-03: "We need Eve and agents to self learn through observations and training."
//
// Two passes on one line, both private (nothing reaches a guest, a task or a Slack room):
//   practice     lib/eve/practice.ts — she answers guest questions the team already answered, from
//                the thread as it stood then, and is compared with the reply the team sent.
//   corroborate  lib/eve/corroborate.ts — the lines waiting to be confirmed are put next to the real
//                replies on the same subject: confirmed as observed, flagged where the team does
//                otherwise, or left alone.
//   study        lib/eve/deep-study.ts — ?phase=study, on its own cron lines: six months of one slice of
//                the records (a building's replies on a subject, its guest issues, the claims, a Slack
//                room, its reviews) read whole, each line kept only with the records behind it.
// An admin can run any by hand: ?phase=practice|corroborate|study, ?limit=N.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { runGuestPractice } from '@/lib/eve/practice'
import { runCorroborate } from '@/lib/eve/corroborate'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: NextRequest) { return run(req) }
export async function GET(req: NextRequest) { return run(req) }

async function run(req: NextRequest) {
  const allowed = await requireCron(req)
  if (!allowed.ok) return allowed.res
  const human = !!allowed.access
  if (!allowed.viaSecret && !human) {
    const skip = await tooSoon(new URL(req.url).searchParams.get('phase') === 'study' ? 'eve-deep-study' : new URL(req.url).searchParams.get('phase') === 'outside' ? 'eve-outside-study' : new URL(req.url).searchParams.get('phase') === 'weekly' ? 'eve-weekly-recs' : 'eve-practice', 50)
    if (skip) return NextResponse.json({ ok: true, ...skip })
  }
  const sp = new URL(req.url).searchParams
  const phase = String(sp.get('phase') || '')
  const limit = Number(sp.get('limit')) || undefined
  const hours = Number(sp.get('hours')) || undefined
  const t0 = Date.now()
  const out: any = { ok: true }
  // THE STUDY OF THE HISTORY rides its own cron lines (?phase=study): one slice of the records at a time.
  if (phase === 'study') {
    const st = await (await import('@/lib/eve/deep-study')).runDeepStudy({ limit, deadline: t0 + 270_000, only: String(sp.get('only') || '') || undefined })
    recordRun({ name: 'eve-deep-study', ok: st.ok, itemCount: st.learned.rules + st.learned.insights, detail: st, error: st.error || null, ms: st.ms } as any)
    return NextResponse.json({ ok: st.ok, study: st, ms: Date.now() - t0 })
  }
  // MONDAY'S RECOMMENDATIONS (?phase=weekly): one plain email to Jon (lib/eve/weekly-recs.ts). No model call.
  if (phase === 'weekly') {
    const w = await (await import('@/lib/eve/weekly-recs')).runWeeklyRecs(new URL(req.url).origin, { preview: sp.get('preview') === '1', test: human && sp.get('test') === '1' })
    recordRun({ name: 'eve-weekly-recs', ok: w.ok, itemCount: w.recs.length, detail: { skipped: w.skipped || null, to: w.to, recs: w.recs.map(r => r.what) }, error: w.error || null, ms: Date.now() - t0 } as any)
    return NextResponse.json({ ok: w.ok, weekly: { ...w, html: sp.get('preview') === '1' ? w.html : undefined }, ms: Date.now() - t0 })
  }
  // HER OUTSIDE READING (?phase=outside): the next subjects on the reading list, searched on the web.
  if (phase === 'outside') {
    const o = await (await import('@/lib/eve/outside-study')).runOutsideStudy({ limit, deadline: t0 + 270_000, only: String(sp.get('only') || '') || undefined })
    // She also reads Lighthouse's own logs once a day (lib/eve/app-study.ts): no model call.
    const app = await (await import('@/lib/eve/app-study')).runAppStudy().catch(() => null)
    if (app) recordRun({ name: 'eve-app-study', ok: app.ok, itemCount: app.broken.length, detail: { broken: app.broken.map(b => b.name), quiet: app.quiet.length }, error: app.error || null, ms: 0 } as any)
    // Tonight's quiz questions, written from the newest things she learned (lib/eve/quiz-feed.ts).
    const quiz = await (await import('@/lib/eve/quiz-feed')).runQuizFeed().catch(() => null)
    if (quiz) recordRun({ name: 'eve-quiz-feed', ok: quiz.ok, itemCount: quiz.written, detail: quiz, error: quiz.error || null, ms: 0 } as any)
    recordRun({ name: 'eve-outside-study', ok: o.ok, itemCount: o.kept, detail: o, error: o.error || null, ms: o.ms } as any)
    return NextResponse.json({ ok: o.ok, outside: o, ms: Date.now() - t0 })
  }
  if (phase !== 'corroborate') {
    const p = await runGuestPractice({ limit, hours, deadline: t0 + (phase === 'practice' ? 270_000 : 150_000), force: human && sp.get('force') === '1' })
    out.practice = p
    recordRun({ name: 'eve-practice', ok: p.ok, itemCount: p.graded, detail: p, error: p.error || null, ms: p.ms } as any)
  }
  if (phase !== 'practice') {
    const c = await runCorroborate({ limit, deadline: t0 + 275_000 })
    out.corroborate = c
    recordRun({ name: 'eve-corroborate', ok: c.ok, itemCount: c.checked, detail: c, error: c.error || null, ms: c.ms } as any)
  }
  out.ms = Date.now() - t0
  return NextResponse.json(out)
}
