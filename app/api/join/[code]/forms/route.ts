// The owner's own copies of their W-9 and ACH authorization (?doc=w9|ach), from their portal. Only for the
// owner signed in with their password or emailed link: a link that has no sign-in set up never serves these.
import { NextRequest, NextResponse } from 'next/server'
import { readRecord, saveRecord } from '@/lib/owner-onboard-server'
import { whoSignedIn, isProtected, account } from '@/lib/owner-onboard-auth'
import { w9Pdf, achPdf } from '@/lib/owner-onboard-forms'
import { entityPayouts } from '@/lib/owner-onboard'

export const dynamic = 'force-dynamic'
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const r = await readRecord(params.code)
  // ?entity= picks one of the owner's LLCs (several LLCs, Jon 2026-12-08); none = the first
  const ent = r && !r.archived ? (entityPayouts(r).find(e => e.id === req.nextUrl.searchParams.get('entity')) || entityPayouts(r)[0]) : null
  if (!r || !ent?.payout) return NextResponse.json({ ok: false, error: 'Nothing on file.' }, { status: 404 })
  const pay = ent.payout
  const id = isProtected(r) ? whoSignedIn(req, r) : null
  if (!id) return NextResponse.json({ ok: false, error: 'Sign in to your onboarding page first.' }, { status: 401 })
  // these carry a tax ID and bank numbers: only the owner who sent them gets copies, not the other owners on the link
  if ((pay.by || 'p') !== id) return NextResponse.json({ ok: false, error: 'These forms were sent by another owner on this home. Only they can download their copies.' }, { status: 403 })
  const doc = req.nextUrl.searchParams.get('doc') === 'ach' ? 'ach' : 'w9'
  try {
    const bytes = doc === 'ach' ? await achPdf(r, pay, ent.name) : await w9Pdf(r, pay)
    // every download is on the record (who, which form, when)
    r.payoutLog = [{ at: new Date().toISOString(), by: 'owner' + (account(r, id)?.name ? ': ' + account(r, id)!.name : ''), doc: doc as 'w9' | 'ach' }, ...(r.payoutLog || [])].slice(0, 200)
    await saveRecord(r, 'owner').catch(() => null)
    return new NextResponse(Buffer.from(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${doc === 'ach' ? 'ACH-authorization' : 'W-9'}${ent.name ? '-' + ent.name.replace(/[^a-z0-9]+/gi, '-') : ''}.pdf"`, 'Cache-Control': 'no-store, private' } })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
