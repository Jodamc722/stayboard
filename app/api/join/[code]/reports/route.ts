// THE REPORTS TAB OF AN OWNER'S PORTAL (Jon, 2026-12-29). Approved reports for this owner only: titles, dates and the
// link to read each. Same sign-in as the rest of the page (/api/join). A draft, a report waiting for approval, one that
// was sent back or one that was taken down never appears here, for an owner or for a teammate previewing the page.
import { NextRequest, NextResponse } from 'next/server'
import { readRecord } from '@/lib/owner-onboard-server'
import { signedIn as ownerSignedIn, isProtected } from '@/lib/owner-onboard-auth'
import { requireLevel } from '@/lib/access'
import { approvedReports } from '@/lib/onboarding-reports'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const r = await readRecord(params.code)
  if (!r || r.archived) return NextResponse.json({ ok: false, error: 'This link is not active.' }, { status: 404, headers: NO_STORE })
  // a link with no email has no sign-in, so whoever holds it is not known to be the owner: no reports there
  if (!(isProtected(r) && ownerSignedIn(req, r))) {
    let team = false
    try { team = (await requireLevel('owner-onboarding', 'view')).ok } catch { /* not a teammate */ }
    if (!team) return isProtected(r) ? NextResponse.json({ ok: false, need: 'signin' }, { status: 401, headers: NO_STORE }) : NextResponse.json({ ok: true, reports: [] }, { headers: NO_STORE })
  }
  return NextResponse.json({ ok: true, reports: await approvedReports(r.code) }, { headers: NO_STORE })
}
