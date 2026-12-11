// CUSTOMER SERVICE REVIEW (lib/cs-review). Two kinds of caller:
//   · the Customer Service agent, with an APP key that names 'cs-review' (lib/cs-review-server csKeyGate):
//       GET  ?queue=1                  what is waiting on a review or an override
//       GET  ?type=claim|glitch&id=    the review, plus the claim (with items) or glitch to write it from
//       POST { action:'review', type, id, brief?, verdict?, reasons?, checklist? }
//       POST { action:'note', type, id, body }   a chat line on the record, as Customer Service
//     It never changes a claim's stage, a glitch's status or a refund.
//   · a signed-in teammate: GET the same reads (view on Claims or Glitches), and
//       POST { action:'override', type, id, reason }   edit on Claims or Glitches; needs a one-line reason
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { isCsEntity, csQueueKinds, type CsEntity } from '@/lib/cs-review'
import { csKeyGate, csSend, rowsOf, csQueue, getReview, saveReview, postNote, overrideReview, CS_AUTHOR } from '@/lib/cs-review-server'

export const dynamic = 'force-dynamic'
const area = (t: CsEntity) => (t === 'claim' ? 'claims' : 'glitches')
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const MONEY_CLAIM = ['amount_sought', 'amount_paid', 'deposit_held']
const MONEY_GLITCH = ['refund_recommended', 'refund_approved', 'refund_reasoning']

async function entity(type: CsEntity, id: string, canMoney: boolean) {
  const db = supabaseAdmin()
  if (type === 'claim') {
    const { data: c } = await db.from('claims').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
    if (!c) return null
    const { data: items } = await db.from('claim_items').select('*').eq('claim_id', id).order('position', { ascending: true })
    const claim: any = { ...c }; delete claim.history
    const list = ((items || []) as any[]).map(i => { const x = { ...i }; if (!canMoney) delete x.cost; return x })
    if (!canMoney) MONEY_CLAIM.forEach(k => delete claim[k])
    return { claim, items: list }
  }
  const { data: g } = await db.from('glitches').select('*').eq('id', id).maybeSingle()
  if (!g) return null
  const glitch: any = { ...g }; delete glitch.history
  if (!canMoney) MONEY_GLITCH.forEach(k => delete glitch[k])
  return { glitch }
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const k = await csKeyGate(req)
  if (k && !k.ok) return bad(k.error, k.status)
  const type = sp.get('type'), id = String(sp.get('id') || '').trim()
  if (sp.get('queue')) {
    // Signed in: claim rows only with view on Claims, glitch rows only with view on Glitches (Vic 12-11).
    let only: CsEntity[] | undefined
    if (!k) {
      const [a, b] = await Promise.all([requireLevel('claims', 'view'), requireLevel('glitches', 'view')])
      if (!a.ok && !b.ok) return a.res
      only = csQueueKinds(a.ok, b.ok)
    }
    const q = await csQueue(200, only)
    const res = NextResponse.json({ ok: true, ...q })
    return k ? csSend(k.log, res, rowsOf(q)) : res
  }
  if (!isCsEntity(type) || !id) return k ? csSend(k.log, bad('type (claim or glitch) and id are required')) : bad('type (claim or glitch) and id are required')
  if (!k) {
    const g = await requireLevel(area(type), 'view'); if (!g.ok) return g.res
    const edit = (await requireLevel(area(type), 'edit')).ok
    const requireReceipts = type === 'claim' ? (await getSetting<any>('cs_claims_require_receipts', { on: false }))?.on === true : false
    return NextResponse.json({ ok: true, review: await getReview(type, id), canOverride: edit, requireReceipts })
  }
  const e = await entity(type, id, k.canMoney)
  if (!e) return csSend(k.log, bad(`no ${type} ${id}`, 404))
  return csSend(k.log, NextResponse.json({ ok: true, review: await getReview(type, id), ...e }), 1)
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  const type = b?.type, id = String(b?.id || '').trim(), action = String(b?.action || '')
  const k = await csKeyGate(req)
  if (k && !k.ok) return bad(k.error, k.status)
  if (!isCsEntity(type) || !id) return k ? csSend(k.log, bad('type (claim or glitch) and id are required')) : bad('type (claim or glitch) and id are required')
  if (k) {
    if (action === 'review') { const r = await saveReview(type, id, b); return csSend(k.log, NextResponse.json(r, { status: r.ok ? 200 : 400 })) }
    if (action === 'note') { const r = await postNote(type, id, CS_AUTHOR, String(b.body || '')); return csSend(k.log, NextResponse.json(r, { status: r.ok ? 200 : 400 })) }
    return csSend(k.log, bad('The Customer Service key may only send review or note.'))
  }
  if (action !== 'override') return bad('Signed in, the only action here is override.')
  const g = await requireLevel(area(type), 'edit'); if (!g.ok) return g.res
  const by = String(g.access.email || '').toLowerCase()
  if (!by) return bad('unauthorized', 401)
  const r = await overrideReview(type, id, by, String(b.reason || ''))
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
