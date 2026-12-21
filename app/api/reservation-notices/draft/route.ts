// ADD TO GMAIL DRAFTS — front-desk notices (Jon, 2026-08-17). One click puts the notice email into
// support@stay-hospitality.com's Drafts folder, addressed and written, so the desk attaches the
// registration form and hits send from Gmail. The draft is created from the fields the board is
// showing RIGHT NOW (to/cc/subject/body), so what you previewed is exactly what lands in Drafts.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { createGmailDraft, type GmailAttachment } from '@/lib/gmail-send'
import { watchSupportDraft, checkSupportDrafts, sweepSentInGmail, sweepGuestyFlag, closePastArrivals } from '@/lib/support-drafts'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { RESERVATION_EMAILS_KEY, mergeProperties, portalIds } from '@/lib/reservation-emails'

export const dynamic = 'force-dynamic'
// The reconcile asks Gmail once per unsent notice; the platform default cut it off mid-sweep.
export const maxDuration = 60

// The mailbox the desk actually works out of. Its Google connection must hold the drafts scope.
const SUPPORT_FROM = 'support@stay-hospitality.com'

export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (access.role !== 'admin') return NextResponse.json({ error: 'admins only' }, { status: 403 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const b = await req.json().catch(() => ({} as any))
  const to = String(b?.to || '').split(/[,;]+/).map((x: string) => x.trim()).filter(Boolean)
  const cc = String(b?.cc || '').split(/[,;]+/).map((x: string) => x.trim()).filter(Boolean)
  const subject = String(b?.subject || '').slice(0, 300)
  const body = String(b?.body || '')
  if (!to.length) return NextResponse.json({ error: 'No recipient — add one in Settings first.' }, { status: 400 })
  if (!subject || !body) return NextResponse.json({ error: 'Draft has no subject or body.' }, { status: 400 })
  // The notice body is plain text; Gmail drafts carry HTML. Escape, then keep the line breaks.
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;white-space:pre-wrap">' + esc(body) + '</div>'
  // ATTACH THE FILED REGISTRATION FORM (Jon, 2026-08-17: "draft worked but did not attach the pdf
  // form"). If the notice has a form filed in the private reservation-docs bucket, it rides inside
  // the draft — so the desk sends from Gmail without hunting for the file. No form filed yet →
  // the draft is still created, and the response says the form is missing so the button can warn
  // "hit Build form first" instead of silently sending a bare email.
  const noticeId = String(b?.noticeId || '').trim()
  // Whether this building's notice is SUPPOSED to carry a form comes from the client (the board
  // computes it from the building config) — `attach` is NOT a column on the notices table, and
  // selecting it made the whole lookup silently return nothing, which is exactly the bug the
  // first version shipped with: draft created, form never attached, no warning. Tested, caught,
  // and the select now names only real columns.
  const wantsForm = b?.wantsForm === true
  const attachments: GmailAttachment[] = []
  let attachedName = ''
  let formMissing = false
  if (noticeId) {
    // A portal building does not take these by email any more; the server says so too.
    const { data: at } = await supabaseAdmin().from('reservation_notices').select('property_id').eq('id', noticeId).maybeSingle()
    const portals = portalIds(mergeProperties(await getSetting<any>(RESERVATION_EMAILS_KEY, null).catch(() => null)))
    if (at && portals.has(String((at as any).property_id))) return NextResponse.json({ error: 'This building is registered on its portal, not by email.' }, { status: 400 })
    try {
      const db = supabaseAdmin()
      const { data: notice, error: nErr } = await db.from('reservation_notices')
        .select('doc_path, doc_name').eq('id', noticeId).is('deleted_at', null).maybeSingle()
      if (nErr) throw nErr
      const path = notice && (notice as any).doc_path ? String((notice as any).doc_path) : ''
      if (path) {
        const dl = await db.storage.from('reservation-docs').download(path)
        if (dl.data) {
          const buf = Buffer.from(await dl.data.arrayBuffer())
          attachedName = String((notice as any).doc_name || 'registration-form.pdf')
          attachments.push({ filename: attachedName, content: buf, contentType: 'application/pdf' })
        } else if (wantsForm) formMissing = true
      } else if (wantsForm) formMissing = true
    } catch { if (wantsForm) formMissing = true }
  }
  const r = await createGmailDraft({ fromEmail: SUPPORT_FROM, to, cc, subject, html, attachments: attachments.length ? attachments : undefined })
  if (!r.ok) return NextResponse.json({ error: r.error || 'Could not create the draft.' }, { status: 502 })
  // Remember the draft so the board can notice it being SENT from Gmail and mark the notice sent
  // automatically (Jon, 2026-08-17: "if the email is sent it should mark sent in app").
  if (noticeId && r.id) {
    await watchSupportDraft({ nid: noticeId, draftId: r.id, at: new Date().toISOString(), to: to.join(', '), cc: cc.join(', '), subject, body }).catch(() => null)
  }
  return NextResponse.json({ ok: true, from: SUPPORT_FROM, watching: !!(noticeId && r.id), attached: attachedName || null, formMissing })
}

// GET ?check=1 — reconcile Gmail with the app. The board calls this on load, so opening the page
// is what closes the loop; nothing needs a human to remember it.
//
// TWO PASSES, and the second is the one that matters (Jon, 2026-09-22: "If the email is marked
// sent in the inbox for the Elser or Front Desk notices, please mark it sent"):
//   1. the watched drafts — closes out notices WE filed, on "the draft left Drafts".
//   2. the Sent folder — closes out every notice whose subject is actually sitting in support@'s
//      Sent, however it got there, including ones typed and sent by hand.
// Neither can un-send anything, and an inconclusive Gmail answer changes nothing.
export async function GET(req: NextRequest) {
  // Anyone who can see the desk may trigger the reconcile (2026-10-01): it reads support@'s own
  // Gmail and Guesty with the app's credentials and can only ever mark things SENT — before, the
  // front desk (not admins) opened the page all day and the loop never closed for them.
  const access = await getAccess()
  if (!access.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isVrLogin(access)) return hotelOnlyRes()
  const u = new URL(req.url)
  const back = Number(u.searchParams.get('backDays') || '') || undefined
  const o = back ? { backDays: back } : {}
  // EVIDENCE FIRST, THEN HOUSEKEEPING. The order matters: anything Guesty or Gmail can prove is
  // closed on that proof and stamped with it, so only rows nobody can account for fall through to
  // the past-arrival pass, which closes them WITHOUT claiming they were sent.
  // The mailbox is the evidence that matters most and the slowest to ask, so it goes first, on a
  // budget that leaves room for the other two inside this route's 60s (2026-10-02).
  const sent = await sweepSentInGmail({ ...o, budgetMs: 35_000 }).catch(() => null)
  const res = await checkSupportDrafts()
  const guesty = await sweepGuestyFlag(o).catch(() => null)
  const past = u.searchParams.get('past') === '0' ? null : await closePastArrivals().catch(() => null)
  return NextResponse.json({ ok: true, ...res, guestySweep: guesty, sentSweep: sent, pastArrivals: past })
}
