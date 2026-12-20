// THE OWNER'S OVERVIEW, /join/<code> once the home is live (lib/owner-portal-calendar; Jon, 2026-12-20: "keep that
// portal active … a more complete place for owners"; "Don't put the Owner statements at all"). Same sign-in as the rest
// of the owner's page (/api/join). GET → their units and the work coming up and lately done there (the page already has who to call); and
// their calendar only when Jon has switched it on for owners. A superadmin previewing the page always gets the calendar,
// marked as a preview. No statements, payouts or money, no guest details, no team notes.
// THE OVERVIEW ITSELF IS OFF FOR OWNERS (Jon, 2026-12-20: "Don't show them. Keep it off but built"): until the
// 'oo_portal_overview' switch is on, everyone but a superadmin gets { live: false } and the portal is unchanged.
//   ?from=YYYY-MM-DD&days=N  the calendar's month
import { NextRequest, NextResponse } from 'next/server'
import { readRecord } from '@/lib/owner-onboard-server'
import { signedIn as ownerSignedIn, isProtected } from '@/lib/owner-onboard-auth'
import { getAccess, requireLevel, isSuperadmin } from '@/lib/access'
import { isLiveOwner } from '@/lib/owner-portal-calendar-rules'
import { ownerCalendar, ownerWork, labeledUnits, calendarOpenToOwners, overviewOpenToOwners, todayET } from '@/lib/owner-portal-calendar'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const r = await readRecord(params.code)
  if (!r || r.archived) return NextResponse.json({ ok: false, error: 'This link is not active.' }, { status: 404, headers: NO_STORE })
  // WHO IS LOOKING: the owner (their own session on this link), or a teammate with Owner onboarding access
  let team = false
  try { team = (await requireLevel('owner-onboarding', 'view')).ok } catch { /* not a teammate */ }
  if (!ownerSignedIn(req, r) && !team) return NextResponse.json({ ok: false, need: 'signin' }, { status: 401, headers: NO_STORE })
  // the same rule as /api/join: a teammate is previewing unless the owner's own session is on this browser
  const viewingAsTeam = team && !(isProtected(r) && ownerSignedIn(req, r))
  const superadmin = viewingAsTeam && isSuperadmin((await getAccess().catch(() => null))?.email)

  const live = isLiveOwner(r as any)
  // THE OVERVIEW IS OFF FOR OWNERS until Jon switches it on: an owner, or any teammate but a superadmin, gets live:false
  // and the portal stays exactly as it was. Jon previews it, marked as a preview.
  const ovOpen = await overviewOpenToOwners()
  if (!ovOpen && !superadmin) return NextResponse.json({ ok: true, live: false }, { headers: NO_STORE })
  const units = (await labeledUnits(r)).map(u => ({ label: u.label, linked: !!u.listingId }))
  const out: any = { ok: true, live, units, preview: !ovOpen }
  if (!live && !viewingAsTeam) return NextResponse.json(out, { headers: NO_STORE })

  try { out.work = await ownerWork(r) } catch { out.work = { upcoming: [], recent: [] } }

  // THE CALENDAR: owners only once it is switched on; Jon always, as a preview
  const open = await calendarOpenToOwners()
  if (open || superadmin) {
    const fromQ = String(req.nextUrl.searchParams.get('from') || '')
    const start = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? fromQ : todayET().slice(0, 8) + '01'
    const n = Math.min(Math.max(Number(req.nextUrl.searchParams.get('days')) || 31, 7), 62)
    try { out.calendar = { ...(await ownerCalendar(r, start, n)), preview: !open } } catch { out.calendar = null }
  }
  return NextResponse.json(out, { headers: NO_STORE })
}
