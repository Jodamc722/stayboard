// OWNER ONBOARDING, THE OWNER'S SIDE (lib/owner-onboard), /join/<code>. Public: the code in the link is the key, checked on
// every call. GET → what the owner sees (no team notes) and the item list; PATCH { home?, marks?, ownerNotes?,
// submit? } → saves as they go. The timeline moves on its own: the home saved → "Your home" done; submitted →
// "Supplies check" done, and the team is told.
import { syncFaq } from '@/lib/owner-onboard-faq'
import { greetingName } from '@/lib/onboard-intake-review'
import { NextRequest, NextResponse } from 'next/server'
import { pinHomes } from '@/lib/geo'
import { readRecord, saveRecord, itemsFor as allItems, ownerItems, cleanMore, mergeCounts } from '@/lib/owner-onboard-server'
const itemsFor = async (r: any) => ownerItems(await allItems(r))
import { cleanHome, ownerView, routingOk, entityPayouts, OO_TAX_CLASS, type OOPayout, type OOHome } from '@/lib/owner-onboard'
import { cleanEntities, entityProblem, withOwnerEmail, assignHomes } from '@/lib/owner-onboard-entities'
import { keepListings } from '@/lib/owner-onboard-listings'
import { encryptSecret, maskHint, vaultKeyReady } from '@/lib/vault'
import { sendHandoff } from '@/lib/owner-onboard-mail'
import { notify } from '@/lib/notify'
import { signedIn as ownerSignedIn, whoSignedIn, account as acctOf, accounts, emailAccounts, emailHint, isProtected } from '@/lib/owner-onboard-auth'
import { requireLevel } from '@/lib/access'
import { siteOrigin } from '@/lib/site-origin'

/** The owner signed in, or a teammate looking at the owner's view (Owner onboarding access). */
async function signedIn(req: NextRequest, r: any): Promise<boolean> {
  if (ownerSignedIn(req, r)) return true
  try { return (await requireLevel('owner-onboarding', 'view')).ok } catch { return false }
}

/** What a locked link may say: who it greets, whether a password exists, where a sign-in link would go. */
const locked = (r: any) => NextResponse.json({ ok: false, need: 'signin', multi: emailAccounts(r).length > 1, hasPassword: accounts(r).some(a => !!a.auth?.pass), emailHint: emailHint(r.custom.ownerEmail), firstName: (n => (n === 'there' ? '' : n))(greetingName(String(r.custom.ownerName || ''))) }, { status: 401, headers: { 'Cache-Control': 'no-store' } })

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }
const hits = new Map<string, number[]>()
const limited = (k: string) => { const now = Date.now(), w = (hits.get(k) || []).filter(t => now - t < 60_000); w.push(now); hits.set(k, w); if (hits.size > 5000) hits.clear(); return w.length > 90 }

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const r = await readRecord(params.code)
  if (!r || r.archived) return NextResponse.json({ ok: false, error: 'This onboarding link is not active. Ask your Stay Hospitality contact for a new one.' }, { status: 404, headers: NO_STORE })
  if (!(await signedIn(req, r))) return locked(r)
  const items = await itemsFor(r)
  // WHO IS LOOKING: a signed-in teammate previewing the page, or the owner. The owner's first visit has them
  // create their password (Jon, 2026-11-13: "they click link and create password and live as an owner user").
  let team = false
  try { team = (await requireLevel('owner-onboarding', 'view')).ok } catch { /* not a teammate */ }
  const viewer = team && !(isProtected(r) && ownerSignedIn(req, r)) ? 'team' : 'owner'
  // WHICH OWNER: each owner on the link has their own account; the page is told whose it is and whether THEY have a
  // password yet. Only the owner who sent the tax and bank forms can download their own copies.
  const id = whoSignedIn(req, r) || 'p', me = acctOf(r, id)
  const rec = { ...ownerView(r), hasPassword: !!me?.auth?.pass, me: { id, name: me?.name || '' }, coOwners: accounts(r).filter(a => a.id !== id).map(a => a.name).filter(Boolean), payoutMine: !r.payout || (r.payout.by || 'p') === id, entityMine: Object.fromEntries((r.entities || []).map((e, i) => { const p = i === 0 ? r.payout : e.payout; return [e.id, !p || (p.by || 'p') === id] })) }
  return NextResponse.json({ ok: true, record: rec, items, viewer }, { headers: NO_STORE })
}

export async function PATCH(req: NextRequest, { params }: { params: { code: string } }) {
  if (limited(params.code)) return NextResponse.json({ ok: false, error: 'Too many saves. Wait a moment.' }, { status: 429, headers: NO_STORE })
  const r = await readRecord(params.code)
  if (!r || r.archived) return NextResponse.json({ ok: false, error: 'This onboarding link is not active.' }, { status: 404, headers: NO_STORE })
  if (!(await signedIn(req, r))) return locked(r)
  const b = await req.json().catch(() => ({} as any))
  const step = (k: string) => r.steps.find(s => s.key === k)!
  const meId = whoSignedIn(req, r) || 'p'
  const today = new Date().toISOString().slice(0, 10)
  // SEVERAL LLCs (Jon, 2026-12-08): the LLC list comes with the homes; each LLC needs its own email for Guesty.
  if (Array.isArray(b.entities)) {
    const es = withOwnerEmail(cleanEntities(b.entities, r.entities || []), r.custom.ownerEmail)
    const bad = entityProblem(es, r.custom.ownerEmail)
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400, headers: NO_STORE })
    // the first LLC's W-9 and ACH live in r.payout; one LLC left means back to a single owner
    r.entities = es.length >= 2 ? es.map((e, i) => (i === 0 ? { ...e, payout: null } : e)) : []
  }
  if (b.home) {
    const before = [r.home, ...(r.more || [])].filter(Boolean) as OOHome[]
    r.home = cleanHome(b.home)
    if (Array.isArray(b.more)) r.more = cleanMore(b.more)
    // the owner never picks a Guesty listing: keep the team's per unit
    const kept = keepListings(before, [r.home, ...(r.more || [])])
    r.home = kept[0]; r.more = kept.slice(1)
    const all = assignHomes([r.home, ...(r.more || [])], r.entities || [])
    r.home = all[0]; r.more = all.slice(1)
    await pinHomes([r.home, ...(r.more || [])])
    if (step('details').status !== 'done') { step('details').status = 'done'; step('details').date = today }
    if (step('supplies').status === 'todo') step('supplies').status = 'doing'
  }
  if (b.marks && typeof b.marks === 'object') {
    let n = 0
    // "Don't want" is for recommended and optional items only: a must-have has to stay on the list (Jon, 2026-11-18)
    const tiers = Object.values(b.marks).some(v => v === 'skip') ? new Map((await allItems(r)).map(i => [i.key, i.linen ? 'must' : i.tier] as [string, string])) : null
    for (const [k, v] of Object.entries(b.marks)) { if (++n > 600) break; const key = String(k).slice(0, 120)
      if (v === 'have' || v === 'need' || v === '') r.marks[key] = v as any
      else if (v === 'skip' && tiers && (tiers.get(key) === 'recommended' || tiers.get(key) === 'optional')) { r.marks[key] = 'skip'; if (r.counts) delete r.counts[key] } }
  }
  if (b.counts && typeof b.counts === 'object') r.counts = mergeCounts(r.counts || {}, b.counts)
  const stockWas = r.stock || ''
  if (b.stock === 'none' || b.stock === 'full' || b.stock === '') r.stock = b.stock
  if (typeof b.ownerNotes === 'string') r.ownerNotes = b.ownerNotes.slice(0, 4000)
  // THE ORDER LIST, REVIEWED: lines the owner already has (skip), a note, and approve or ask for changes.
  let reviewed = ''
  if (b.orderReview && r.order && r.order.status !== 'draft') {
    const keys = new Set(r.order.lines.map(l => l.key))
    const skip = (Array.isArray(b.orderReview.skip) ? b.orderReview.skip : []).map((k: any) => String(k)).filter((k: string) => keys.has(k)).slice(0, 300)
    r.order = { ...r.order, status: b.orderReview.approve ? 'approved' : 'changes', review: { at: new Date().toISOString(), name: String(b.orderReview.name || acctOf(r, meId)?.name || r.custom.ownerName || '').slice(0, 120), skip, note: String(b.orderReview.note || '').slice(0, 2000) } }
    if (b.orderReview.approve && b.orderReview.self) r.order.review!.self = true
    reviewed = r.order.status
  }
  // ORDERING IT THEMSELVES: the owner ticks each line as it arrives (the same ticks the team's shopping link uses)
  if (b.orderGot && typeof b.orderGot === 'object' && r.order?.review?.self) {
    const keys = new Set(r.order.lines.map(l => l.key)), got = { ...(r.shop?.got || {}) }; let n = 0
    for (const [k, v] of Object.entries(b.orderGot)) { if (++n > 400) break; if (!keys.has(k)) continue; if (v) got[k] = got[k] || { at: new Date().toISOString(), by: 'owner' }; else delete got[k] }
    r.shop = { ...(r.shop || { key: '' }), got, by: 'the owner' }
  }
  // THE W-9 AND ACH: checked, then the tax ID and bank numbers are encrypted before anything is saved.
  let firstPayout = false
  if (b.payout) {
    // A PASSWORD FIRST (Jon, 2026-11-13): tax and bank details are only taken on a link the owner has locked with their own password.
    if (!acctOf(r, meId)?.auth?.pass) return NextResponse.json({ ok: false, need: 'password', error: 'Create your password first, so only you can open this page.' }, { status: 403, headers: NO_STORE })
    if (!vaultKeyReady()) return NextResponse.json({ ok: false, error: 'Secure storage is not set up yet. Please tell your Stay Hospitality contact.' }, { status: 503, headers: NO_STORE })
    const w = b.payout.w9 || {}, a = b.payout.ach || {}, sg = b.payout.sign || {}
    const s = (v: any, n: number) => String(v || '').trim().slice(0, n)
    const tin = String(w.tin || '').replace(/\D/g, ''), routing = String(a.routing || '').replace(/\D/g, ''), account = String(a.account || '').replace(/\D/g, '')
    const keepTin = !tin && r.payout?.w9.tinEnc, keepBank = !routing && !account && r.payout?.ach.routingEnc
    const bad = !s(w.name, 120) ? 'Enter the name as shown on your tax return.' : !keepTin && tin.length !== 9 ? 'The SSN or EIN must be 9 digits.' : !s(w.address, 200) || !s(w.cityStateZip, 120) ? 'Enter the address for the W-9.'
      : !keepBank && !routingOk(routing) ? 'That routing number does not match any US bank. Please check it against a check or your bank’s app.' : !keepBank && (routing !== String(a.routing2 || '').replace(/\D/g, '') || account !== String(a.account2 || '').replace(/\D/g, '')) ? 'The routing or account number does not match its confirmation. Please re-enter them.' : !keepBank && (account.length < 4 || account.length > 17) ? 'The account number should be 4 to 17 digits.'
      : !s(a.holder, 120) || !s(a.bank, 120) ? 'Enter the account holder and the bank.' : a.ownership !== 'personal' && a.ownership !== 'business' ? 'Say whether the bank account is personal or business.' : !s(sg.name, 120) || !sg.agree ? 'Type your full name and confirm, to sign.' : ''
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400, headers: NO_STORE })
    // WHICH LLC these forms are for: the first LLC's live in r.payout, every other LLC's on the LLC itself
    const ents = r.entities || []
    const ei = ents.length >= 2 ? Math.max(0, ents.findIndex(e => e.id === b.entity)) : 0
    const prev = ei === 0 ? r.payout : ents[ei].payout
    const p: OOPayout = {
      w9: { name: s(w.name, 120), business: s(w.business, 120), taxClass: OO_TAX_CLASS.some(c => c.key === w.taxClass) ? w.taxClass : 'individual', llcCode: s(w.llcCode, 1).toUpperCase(), other: s(w.other, 80), address: s(w.address, 200), cityStateZip: s(w.cityStateZip, 120),
        tinType: w.tinType === 'ein' ? 'ein' : 'ssn', tinEnc: keepTin ? prev!.w9.tinEnc : encryptSecret(tin), tinHint: keepTin ? prev!.w9.tinHint : maskHint(tin) },
      ach: { holder: s(a.holder, 120), bank: s(a.bank, 120), accountType: a.accountType === 'savings' ? 'savings' : 'checking', ownership: a.ownership === 'business' ? 'business' : 'personal',
        routingEnc: keepBank ? prev!.ach.routingEnc : encryptSecret(routing), routingHint: keepBank ? prev!.ach.routingHint : maskHint(routing),
        accountEnc: keepBank ? prev!.ach.accountEnc : encryptSecret(account), accountHint: keepBank ? prev!.ach.accountHint : maskHint(account) },
      sign: { name: s(sg.name, 120), at: new Date().toISOString(), ip: (req.headers.get('x-forwarded-for') || '').split(',')[0].trim().slice(0, 60) },
      by: meId,
    }
    if (ei === 0) r.payout = p; else ents[ei] = { ...ents[ei], payout: p }
    // A CHANGE TO PAPERWORK ALREADY IN (Jon, 2026-12-16: the weekly note to Bethany lists changed W-9 / ACH details).
    // Only that it changed and when; never a number. Team only (ownerView drops payoutChanges).
    if (prev) {
      const w9 = !!tin || prev.w9.name !== p.w9.name || prev.w9.business !== p.w9.business || prev.w9.tinType !== p.w9.tinType || prev.w9.taxClass !== p.w9.taxClass || prev.w9.address !== p.w9.address || prev.w9.cityStateZip !== p.w9.cityStateZip
      const ach = !!routing || !!account || prev.ach.bank !== p.ach.bank || prev.ach.holder !== p.ach.holder || prev.ach.accountType !== p.ach.accountType || (prev.ach.ownership || '') !== (p.ach.ownership || '')
      if (w9 || ach) r.payoutChanges = [{ at: p.sign.at, entity: ents.length >= 2 ? String(ents[ei]?.name || '').slice(0, 120) : '', w9, ach }, ...(r.payoutChanges || [])].slice(0, 50)
    }
    // paperwork is done once every LLC has sent theirs; the handoff to accounting goes then, once
    const allIn = entityPayouts(r).every(e => !!e.payout)
    firstPayout = allIn && !r.handoff
    if (allIn && step('paperwork')) { step('paperwork').status = 'done'; step('paperwork').date = today }
  }
  const firstSubmit = !!b.submit && !r.submittedAt
  if (b.submit) {
    r.submittedAt = r.submittedAt || new Date().toISOString()
    for (const k of ['details', 'supplies']) { if (step(k).status !== 'done') { step(k).status = 'done'; step(k).date = today } }
    if (step('photos').status === 'todo') step('photos').status = 'doing'
  }
  // Paperwork in → the handoff to accounting, once (the team can resend from the onboarding page).
  if (firstPayout) {
    const origin = siteOrigin(req.nextUrl.origin)
    const h = await sendHandoff(r, origin).catch((e: any) => ({ ok: false, error: String(e?.message || e), to: [] as string[], cc: [] as string[] }))
    r.handoff = { at: new Date().toISOString(), to: h.to, cc: h.cc, ...(h.ok ? {} : { error: String(h.error || 'not sent').slice(0, 200) }) }
  }
  // APPROVED ITEMS FEED THE UNIT'S FAQ (when the unit is already attached to its listing; otherwise on attach).
  if (reviewed === 'approved' && r.attach.listingId) await syncFaq(r, 'owner-onboarding').catch(() => null)
  const w = await saveRecord(r, 'owner:' + (r.custom.ownerEmail || r.code))
  if (!w.ok) return NextResponse.json(w, { status: 500, headers: NO_STORE })
  // THE OWNER'S ONE-TAP ANSWER STARTS THE WALKTHROUGH (Jon: "this would then auto trigger need to inspect unit, which we
  // need to do either way"): the team is told the moment the owner says fully stocked or nothing bought.
  if ((r.stock || '') !== stockWas && r.stock) {
    try { await notify([r.createdBy, r.custom.gm.email].filter(Boolean), { kind: 'owner_onboarding', title: `Walkthrough needed: ${r.custom.ownerName || 'the owner'} says ${r.stock === 'full' ? 'the home is fully stocked' : 'nothing has been bought yet'}`, body: [r.attach.property, r.attach.unitLabel].filter(Boolean).join(' · ') + ' — send the walkthrough to confirm the count before ordering.', link: '/owner-onboarding/' + r.code }) } catch { /* saved; the bell is a courtesy */ }
  }
  if (reviewed) {
    try { await notify([r.createdBy, r.custom.gm.email].filter(Boolean), { kind: 'owner_onboarding', title: `${r.custom.ownerName || 'An owner'} ${reviewed === 'approved' ? (r.order?.review?.self ? 'will order the list themselves' : 'approved the order list') : 'asked for changes to the order list'}`, body: r.order?.review?.note || [r.attach.property, r.attach.unitLabel].filter(Boolean).join(' · '), link: '/owner-onboarding/' + r.code }) } catch { /* */ }
  }
  if (firstSubmit) {
    try {
      const who = [r.createdBy, r.custom.gm.email].filter(Boolean)
      await notify(who, { kind: 'owner_onboarding', title: `${r.custom.ownerName || 'An owner'} finished the onboarding form`, body: [r.attach.property, r.attach.unitLabel].filter(Boolean).join(' · ') || 'Their home details and supplies check are in.', link: '/owner-onboarding/' + r.code })
    } catch { /* saved; the bell is a courtesy */ }
  }
  const items = await itemsFor(r)
  return NextResponse.json({ ok: true, record: ownerView(r), items }, { headers: NO_STORE })
}
