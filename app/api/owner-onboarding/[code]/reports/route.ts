// ONE OWNER'S ONBOARDING REPORTS, FOR THE TEAM (Jon, 2026-12-29; lib/onboarding-reports). The card on the owner's
// onboarding page and the bar on the report itself both work from here.
//   GET   → the reports connected to this onboarding, where each stands, and reports about its units not connected yet
//   POST  { action, id, seen?, note? }
//     refresh    put the onboarding's latest progress into the report            Owner onboarding + Reports, edit
//     connect    this report belongs to this onboarding                          "
//     submit     ask Jon to approve it (a bell in Lighthouse, nothing else)      "
//     approve    freeze this copy and show it in the owner's portal              Jon only
//     sendback   back to whoever made it, with a note                            Jon only
//     takedown   out of the owner's portal                                       Jon only
// `seen` is the report's updated_at as the person saw it: an approval never covers an edit they did not look at.
// NOTHING HERE EMAILS OR MESSAGES AN OWNER.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { readRecord } from '@/lib/owner-onboard-server'
import { DEFAULT_GM } from '@/lib/owner-onboard'
import { homeWhere } from '@/lib/owner-onboard-where'
import { actionBlocked, type ReportAction } from '@/lib/onboarding-progress'
import { teamReports, reportRow, isOnboardingReport, wrongUnits, portalBlocked, putProgress, approveReport, setApproval, takeDown } from '@/lib/onboarding-reports'
import { notify } from '@/lib/notify'

export const dynamic = 'force-dynamic'
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function GET(_: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return bad('No such onboarding link.', 404)
  return NextResponse.json({ ok: true, ...(await teamReports(r)), canApprove: isSuperadmin(g.access.email), blocked: portalBlocked(r) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireLevel('owner-onboarding', 'edit'); if (!g.ok) return g.res
  const g2 = await requireLevel('reports', 'edit'); if (!g2.ok) return g2.res
  const me = String(g.access.email || ''), jon = isSuperadmin(me)
  const r = await readRecord(params.code)
  if (!r) return bad('No such onboarding link.', 404)
  const b = await req.json().catch(() => ({} as any))
  const action = String(b?.action || '') as ReportAction | 'connect'
  if (!['refresh', 'connect', 'submit', 'approve', 'sendback', 'takedown'].includes(action)) return bad('Unknown action.')
  const row = await reportRow(String(b?.id || ''))
  if (!row || !isOnboardingReport(row)) return bad('No such onboarding report.', 404)
  const done = async (w: { ok: boolean; error?: string; changed?: boolean }) => (w.ok
    ? NextResponse.json({ ok: true, ...(await teamReports(r)), canApprove: jon, blocked: portalBlocked(r) })
    : NextResponse.json({ ok: false, error: w.error, changed: !!w.changed }, { status: w.changed ? 409 : 500 }))

  if (action === 'connect') {
    if (row.oo_code) return bad(row.oo_code === r.code ? 'This report is already connected.' : 'This report is connected to another owner’s onboarding.')
    if (!row.listing_ids?.length) return bad('This report has no unit on it, so it cannot be matched to this owner. Make a new one from here.')
    const w = wrongUnits(row, r); if (w) return bad(w)
    return done(await putProgress(row, r, true))
  }
  // everything else is about a report that is already THIS owner's
  if (row.oo_code !== r.code) return bad('That report is not connected to this onboarding.', 404)
  const no = actionBlocked(action, row, jon); if (no) return bad(no, 403)

  if (action === 'refresh') return done(await putProgress(row, r))
  if (action === 'takedown') return done(await takeDown(row, me))
  const what = (r.custom.ownerName || 'the owner') + (homeWhere(r).where ? ' · ' + homeWhere(r).where : '')
  if (action === 'submit') {
    const w = await setApproval(row, 'waiting', me)
    if (w.ok) await notify([DEFAULT_GM.email], { kind: 'owner_onboarding', title: 'Onboarding report to approve: ' + what, body: 'It shows in the owner’s portal once you approve it.', link: '/r/' + row.code, actor: me }).catch(() => null)
    return done(w)
  }
  if (action === 'sendback') {
    const note = String(b?.note || '').trim().slice(0, 1000)
    if (!note) return bad('Say what needs changing.')
    const w = await setApproval(row, 'changes', me, note)
    if (w.ok) await notify([row.approval === 'waiting' && row.approval_by ? row.approval_by : row.created_by].filter(Boolean), { kind: 'owner_onboarding', title: 'Onboarding report sent back: ' + what, body: note, link: '/r/' + row.code, actor: me }).catch(() => null)
    return done(w)
  }
  // approve
  const p = portalBlocked(r) || wrongUnits(row, r); if (p) return bad(p)
  if (!b?.seen || Date.parse(String(b.seen)) !== Date.parse(row.updated_at)) return NextResponse.json({ ok: false, changed: true, error: 'The report was changed since you opened it. Reload the page, look it over, then approve.' }, { status: 409 })
  return done(await approveReport(row, me))
}
