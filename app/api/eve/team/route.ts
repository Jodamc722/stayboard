// HER TEAM (lib/eve/team.ts) — the six specialists behind Eve: stage, practice score, what each holds.
//   GET                                   → the snapshot (anyone signed in on the VR side)
//   POST { op: 'stage', key, stage }       → move a specialist's stage (admins)
//   POST { op: 'owner', key, email }       → name the person who stands behind it (admins)
//   POST { op: 'practice', value }         → { on, perNight, lessonsPerNight } (admins)
//   POST { op: 'run', phase, limit }       → run a small practice or records check now (admins)
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, isSuperadmin } from '@/lib/access'
import { isVrLogin } from '@/lib/vr-gate'
import { teamSnapshot, setStage, setOwner, setPractice } from '@/lib/eve/team'
import { recordRun } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const g = await requireUser()
  if (!g.ok) return g.res
  if (!isVrLogin(g.access)) return NextResponse.json({ ok: false, error: 'Not available for this login.' }, { status: 403 })
  const snap = await teamSnapshot()
  const admin = g.access.role === 'admin' || isSuperadmin(g.access.email)
  // Her private attempts quote guests and teammates: the cases are for admins; everyone sees the scores.
  if (!admin && snap.guest) snap.guest = { ...snap.guest, recent: [] }
  return NextResponse.json({ ...snap, admin })
}

export async function POST(req: NextRequest) {
  const g = await requireUser()
  if (!g.ok) return g.res
  if (!(g.access.role === 'admin' || isSuperadmin(g.access.email))) return NextResponse.json({ ok: false, error: 'Admins only.' }, { status: 403 })
  const body = await req.json().catch(() => ({} as any))
  const op = String(body?.op || '')
  const by = String(g.access.email || 'admin')
  if (op === 'stage') { const r = await setStage(String(body?.key || ''), String(body?.stage || ''), by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'owner') { const r = await setOwner(String(body?.key || ''), String(body?.email || ''), by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'practice') { const r = await setPractice(body?.value, by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'run') {
    const limit = Math.max(1, Math.min(30, Number(body?.limit) || 12))
    const t0 = Date.now()
    if (String(body?.phase) === 'corroborate') {
      const c = await (await import('@/lib/eve/corroborate')).runCorroborate({ limit, deadline: t0 + 240_000 })
      recordRun({ name: 'eve-corroborate', ok: c.ok, itemCount: c.checked, detail: { ...c, by }, error: c.error || null, ms: c.ms } as any)
      return NextResponse.json({ ok: c.ok, corroborate: c })
    }
    if (String(body?.phase) === 'weekly') {
      const w = await (await import('@/lib/eve/weekly-recs')).runWeeklyRecs(new URL(req.url).origin, { test: body?.send === true, preview: body?.send !== true })
      return NextResponse.json({ ok: w.ok, weekly: w })
    }
    if (String(body?.phase) === 'quiz') {
      const feed = await (await import('@/lib/eve/quiz-feed')).runQuizFeed({ limit: Math.max(1, Math.min(20, Number(body?.limit) || 10)), force: true })
      recordRun({ name: 'eve-quiz-feed', ok: feed.ok, itemCount: feed.written, detail: { ...feed, by }, error: feed.error || null, ms: Date.now() - t0 } as any)
      // Ask what is due now too (questions written tonight are due tomorrow).
      const audit: any = await (await import('@/lib/eve/learning-audit')).runLearningAudit({ kind: 'manual', limit: 10, by }).catch(() => null)
      return NextResponse.json({ ok: feed.ok, quiz: { ...feed, asked: audit?.run?.probes ?? 0, passed: audit?.run?.passed ?? 0 } })
    }
    if (String(body?.phase) === 'app') {
      const a = await (await import('@/lib/eve/app-study')).runAppStudy()
      recordRun({ name: 'eve-app-study', ok: a.ok, itemCount: a.broken.length, detail: { broken: a.broken.map(b => b.name), by }, error: a.error || null, ms: Date.now() - t0 } as any)
      return NextResponse.json({ ok: a.ok, app: a })
    }
    if (String(body?.phase) === 'outside') {
      const o = await (await import('@/lib/eve/outside-study')).runOutsideStudy({ limit: Math.max(1, Math.min(6, Number(body?.limit) || 3)), deadline: t0 + 240_000, only: body?.only ? String(body.only) : undefined, force: true })
      recordRun({ name: 'eve-outside-study', ok: o.ok, itemCount: o.kept, detail: { ...o, by }, error: o.error || null, ms: o.ms } as any)
      return NextResponse.json({ ok: o.ok, outside: o })
    }
    if (String(body?.phase) === 'study') {
      const st = await (await import('@/lib/eve/deep-study')).runDeepStudy({ limit: Math.max(2, Math.min(40, Number(body?.limit) || 30)), deadline: t0 + 240_000, only: body?.only ? String(body.only) : undefined, force: true })
      recordRun({ name: 'eve-deep-study', ok: st.ok, itemCount: st.learned.rules + st.learned.insights, detail: { ...st, by }, error: st.error || null, ms: st.ms } as any)
      return NextResponse.json({ ok: st.ok, study: st })
    }
    const p = await (await import('@/lib/eve/practice')).runGuestPractice({ limit, hours: Number(body?.hours) || undefined, deadline: t0 + 240_000, force: true })
    recordRun({ name: 'eve-practice', ok: p.ok, itemCount: p.graded, detail: { ...p, by }, error: p.error || null, ms: p.ms } as any)
    return NextResponse.json({ ok: p.ok, practice: p })
  }
  return NextResponse.json({ ok: false, error: 'op must be stage, owner, practice or run' }, { status: 400 })
}
