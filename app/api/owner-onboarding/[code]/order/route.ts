// The order list for one onboarding (lib/owner-onboard OOOrder).
//   POST { action: 'build' }          → a first list from Stay's catalog, sized to the units (replaces a draft)
//   POST { action: 'save', lines, note } → the team's edits
//   POST { action: 'preview' }        → the email the owner would get: who it goes to, the subject and the message (nothing is sent or saved)
//   POST { action: 'send', subject?, message? } → shows it on the owner's page for review and emails them a link to it, with the team's edited subject and message
//   POST { action: 'unsend' }         → back to a draft
//   POST { action: 'faq' }            → adds what is approved (and the Wi-Fi, parking, laundry) to the attached listing's FAQ
//   POST { action: 'shop', reset?, off? } → makes the shopping list link (app/join/<code>/shop), clears its ticks, or retires it
//   GET  ?format=pdf | xlsx           → the list for OUR team to buy from (Jon, 2026-11-17: "have a pdf format / printout
//                                       and excel for team to download if we are ordering for owner"): a printout with a
//                                       tick box per line, or a spreadsheet with the links, to track what has been ordered
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { readRecord, saveRecord, buildOrder, cleanOrderLines, ensureShop, hasCatalogLines } from '@/lib/owner-onboard-server'
import { emailMagicLink, emailAccounts, orderEmailPreview } from '@/lib/owner-onboard-auth'
import { teamView, unitsOf } from '@/lib/owner-onboard'
import { orderDoc } from '@/lib/owner-onboard-order-doc'
import { syncFaq } from '@/lib/owner-onboard-faq'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireLevel('owner-onboarding', 'edit'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404 })
  const b = await req.json().catch(() => ({} as any))
  let note = ''
  if (b.action === 'preview') return NextResponse.json({ ok: true, email: await orderEmailPreview(r) })
  if (b.action === 'build') {
    if (!r.home) return NextResponse.json({ ok: false, error: 'Fill in the home first.' }, { status: 400 })
    r.order = buildOrder(r)
  } else if (b.action === 'save' && r.order) {
    r.order = { ...r.order, lines: cleanOrderLines(b.lines, unitsOf(r).length), note: String(b.note || '').slice(0, 1000) }
  } else if (b.action === 'send' && r.order) {
    if (!r.order.lines.length) return NextResponse.json({ ok: false, error: 'The list is empty.' }, { status: 400 })
    // the catalog is not ready for owners: a list built from it has to be rebuilt as what is needed before it goes out
    if (hasCatalogLines(r.order)) return NextResponse.json({ ok: false, error: 'This list was built from the catalog, which is not ready to show owners. Click “Rebuild from the supplies list” first, then send it.' }, { status: 400 })
    r.order = { ...r.order, status: 'sent', sentAt: new Date().toISOString(), review: undefined }
    // every owner on the link with an email gets their own link to the list
    const to = emailAccounts(r).filter(a => a.email)   // one email per inbox (lib/owner-onboard-remind onePerEmail)
    if (to.length) { let sent = 0; for (const a of to) { const m = await emailMagicLink(r, siteOrigin(req.nextUrl.origin), 'order', a.id, undefined, { subject: typeof b.subject === 'string' ? b.subject : '', message: typeof b.message === 'string' ? b.message : '' }).catch(() => ({ ok: false })); if (m.ok) sent++ } note = sent === to.length ? (to.length > 1 ? `All ${to.length} owners were emailed a link to review it.` : 'The owner was emailed a link to review it.') : sent ? `It is on the owners’ page; ${sent} of ${to.length} emails sent.` : 'It is on the owner’s page, but the email did not send.' }
    else note = 'It is on the owner’s page. There is no owner email, so send them the link yourself.'
  } else if (b.action === 'unsend' && r.order) {
    r.order = { ...r.order, status: 'draft' }
  } else if (b.action === 'shop' && r.order) {
    // the shopping list link for whoever is buying; 'reset' clears the ticks, 'off' retires the link
    if (b.off) r.shop = null
    else { const sh = ensureShop(r); if (b.reset) sh.got = {} }
    note = b.off ? 'The shopping link is switched off.' : b.reset ? 'The ticks are cleared.' : 'The shopping link is ready.'
  } else if (b.action === 'faq') {
    const f = await syncFaq(r, g.access.email || null)
    if (!f.ok) return NextResponse.json({ ok: false, error: f.error }, { status: 400 })
    note = f.added ? `${f.added} ${f.added === 1 ? 'entry' : 'entries'} added to the unit’s FAQ.` : 'The FAQ already has everything.'
  } else return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  await saveRecord(r, g.access.email || null)
  return NextResponse.json({ ok: true, note, record: teamView(r) })
}

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404 })
  const d = await orderDoc(r, req.nextUrl.searchParams.get('format') === 'xlsx' ? 'xlsx' : 'pdf')
  if (!d.ok) return NextResponse.json({ ok: false, error: d.error }, { status: 400 })
  return new NextResponse(d.buf as any, { headers: { 'Content-Type': d.type, 'Content-Disposition': `attachment; filename="${d.name}"`, 'Cache-Control': 'no-store' } })
}
