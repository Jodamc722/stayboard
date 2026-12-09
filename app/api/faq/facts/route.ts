// PROPERTY FAQ — unit facts (migration 192; lib/unit-faq, lib/code-share). Signed-in VR logins with view on
// the FAQ (or listings) read; the owner builds, sends checks and manages who may be given a code.
//   GET                      buildings + units (no secrets)
//   GET ?listingId=          one unit: facts, which secrets exist, the last five codes of each kind (no values), its checks
//   GET ?view=checks         (owner) the "Unit facts check" drafts: unit + only the questions it is missing
//   GET ?view=sharing        (owner) the code-sharing allowlist, whether it is enforced, and the latest shares
//   POST { action }
//     reveal { listingId, kind | historyId, code?, reason? }   Direct + vault PIN (or open vault window); logged
//     build { dryRun? }                                       (owner) rebuild from Guesty, inspections and Breezeway
//     checks.create { listingIds[], confirm: true }           (owner) creates the Breezeway inspections picked
//     checks.sync                                             (owner) reads answers on finished checks into the FAQ
//     share.add { name, email, phone, slack_id, access_role, scope, building, note } · share.revoke { id } · share.enforce { on }   (owner)
//   MISSING-FACT FLOW v2 (lib/fact-asks):
//   GET ?view=questions      the questions put to me (owner: everyone's), "Questions for you"
//   GET ?view=asking         (owner) Jon's switch, today's batch as it would go out, and the Breezeway candidates (dry run)
//     answer { askId, answer, dontKnow?, photos? }            a responder answers in Lighthouse
//     ask.settings { asking?, tasks?, sendHour?, perDay?, weeklyTasks? }   (owner) Jon's switch
//     ask.send { confirm: true }                              (owner) send today's batch now (Slack + inbox)
//     ask.read                                                (owner) read Slack replies now
//     ask.escalate { confirm: true }                          (owner) create the Breezeway checks now (switch must be on)
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyLevel, isSuperadmin, doorCodePolicy } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { UNLOCK_COOKIE } from '@/lib/vault'
import { faqIndex, faqUnit, buildFaq, revealSecret, draftFactsChecks, createFactsChecks, syncFactsChecks } from '@/lib/unit-faq'
import { allowlist, enforced, setEnforced, addAllow, revokeAllow, recentShares } from '@/lib/code-share'
import { askSettings, saveAskSettings, planToday, escalate, myQuestions, answerAsk, sendBatch, readSlackReplies, factsFor } from '@/lib/fact-asks'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ipOf = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null

export async function GET(req: NextRequest) {
  const gate = await requireAnyLevel(['faq', 'listings'], 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const sp = req.nextUrl.searchParams
  const owner = isSuperadmin(gate.access.email)
  const policy = doorCodePolicy(gate.access)
  try {
    const view = sp.get('view')
    const isCs = String(gate.access.accessRole || '').toLowerCase() === 'cs'
    if (view === 'questions') return NextResponse.json({ ok: true, owner, ...(await myQuestions({ email: gate.access.email || '', owner, isCs })) })
    if (view === 'asking') {
      if (!owner) return NextResponse.json({ ok: false, error: 'Owner only.' }, { status: 403 })
      const [settings, plan, esc] = await Promise.all([askSettings(), planToday(), escalate(gate.access.email || '', { dryRun: true })])
      return NextResponse.json({ ok: true, settings, ready: plan.ready, error: plan.error, open: plan.open, busy: plan.busy, batches: plan.batches, escalate: { candidates: esc.candidates, cap: esc.cap, thisWeek: esc.thisWeek } })
    }
    if (view === 'checks' || view === 'sharing') {
      if (!owner) return NextResponse.json({ ok: false, error: 'Owner only.' }, { status: 403 })
      if (view === 'checks') return NextResponse.json({ ok: true, ...(await draftFactsChecks()) })
      const [list, on, log] = await Promise.all([allowlist(true), enforced(), recentShares(40)])
      return NextResponse.json({ ok: true, ready: list.ready, rows: list.rows, enforced: on, log })
    }
    const id = sp.get('listingId')
    if (id) {
      const [u, facts] = await Promise.all([faqUnit(id), factsFor(id).catch(() => ({ unit: [], building: [] }))])
      return NextResponse.json({ ok: true, owner, canReveal: policy === 'direct', ...u, facts })
    }
    return NextResponse.json({ ok: true, owner, canReveal: policy === 'direct', ...(await faqIndex()) })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const gate = await requireAnyLevel(['faq', 'listings'], 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const me = String(gate.access.email || '')
  const owner = isSuperadmin(me)
  const b = await req.json().catch(() => ({} as any))
  const action = String(b?.action || '')
  const ownerOnly = () => NextResponse.json({ ok: false, error: 'Owner only.' }, { status: 403 })
  try {
    if (action === 'reveal') {
      const r = await revealSecret({
        listingId: String(b.listingId || ''), kind: b.kind ? String(b.kind) : undefined, historyId: b.historyId ? String(b.historyId) : undefined,
        email: me, isSuperadmin: owner, policy: doorCodePolicy(gate.access), code: typeof b.code === 'string' ? b.code : '',
        unlockCookie: req.cookies.get(UNLOCK_COOKIE)?.value || null, ip: ipOf(req), reason: String(b.reason || '').slice(0, 200),
      })
      return new NextResponse(JSON.stringify(r), { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' } })
    }
    if (action === 'answer') {
      const r = await answerAsk({
        askId: String(b.askId || ''), answer: String(b.answer || '').slice(0, 2000), dontKnow: b.dontKnow === true,
        photos: Array.isArray(b.photos) ? b.photos.map(String).filter((p: string) => p.startsWith('asks/' + String(b.askId || '') + '/')).slice(0, 8) : [],
        email: me, name: String(gate.access.profile?.name || gate.access.profile?.full_name || '') || null, owner, isCs: String(gate.access.accessRole || '').toLowerCase() === 'cs',
      })
      return NextResponse.json(r, { status: r.ok ? 200 : 400 })
    }
    if (!owner) return ownerOnly()
    let r: any
    switch (action) {
      case 'build': r = await buildFaq({ dryRun: b.dryRun === true, by: me }); break
      case 'checks.create':
        if (b.confirm !== true) { r = { ok: false, error: 'Confirm first.' }; break }
        r = await createFactsChecks(Array.isArray(b.listingIds) ? b.listingIds.map(String).slice(0, 250) : [], me); break
      case 'checks.sync': r = await syncFactsChecks(me); break
      case 'ask.settings': r = await saveAskSettings({ asking: b.asking, tasks: b.tasks, sendHour: b.sendHour, perDay: b.perDay, weeklyTasks: b.weeklyTasks }, me); break
      case 'ask.send':
        if (b.confirm !== true) { r = { ok: false, error: 'Confirm first.' }; break }
        r = await sendBatch(me, { force: true }); break
      case 'ask.read': r = { ok: true, ...(await readSlackReplies()) }; break
      case 'ask.escalate':
        if (b.confirm !== true) { r = { ok: false, error: 'Confirm first.' }; break }
        r = await escalate(me); break
      case 'share.add': r = await addAllow(b, me); break
      case 'share.revoke': r = await revokeAllow(String(b.id || ''), me); break
      case 'share.enforce': r = await setEnforced(b.on === true, me); break
      default: r = { ok: false, error: 'Unknown action.' }
    }
    return NextResponse.json(r, { status: r.ok === false ? 400 : 200 })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
