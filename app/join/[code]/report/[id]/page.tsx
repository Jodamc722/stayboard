// AN APPROVED ONBOARDING REPORT, IN THE OWNER'S PORTAL (Jon, 2026-12-29). The same deck as /r/<code>, read-only, drawn
// from the copy that was approved (lib/onboarding-reports approvedReport), for the owner whose onboarding it belongs to,
// signed in. Anyone else is sent to the portal's sign-in, or gets "not found": the page never says a report exists.
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import nextDynamic from 'next/dynamic'
import { readRecord } from '@/lib/owner-onboard-server'
import { signedIn, isProtected } from '@/lib/owner-onboard-auth'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { approvedReport } from '@/lib/onboarding-reports'
import { reportGallery } from '@/lib/report-gallery'
import { picsAsUrls } from '@/lib/pic-url'
import { etToday } from '@/lib/owner-report'
const ReportView = nextDynamic(() => import('@/components/ReportView').then(m => m.ReportView))

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Your onboarding report · Stay Hospitality', robots: { index: false, follow: false } }

export default async function OwnerReportPage({ params }: { params: { code: string; id: string } }) {
  const code = String(params.code || '')
  const r = await readRecord(code)
  if (!r || r.archived) notFound()
  const owner = isProtected(r) && signedIn({ cookies: cookies() }, r)
  let team = false
  if (!owner) { try { const a = await getAccess(); team = !!a.allowed && atLeast(a.levels['owner-onboarding'], 'view') } catch { /* not a teammate */ } }
  if (!owner && !team) redirect('/join/' + r.code)
  const rep = await approvedReport(r.code, params.id)
  if (!rep) notFound()
  rep.content = picsAsUrls(rep.content)
  const gallery = await reportGallery(rep).catch(() => [] as string[])
  return (
    <>
      <a href={'/join/' + r.code + '?tab=reports'} className="sb-noprint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: '12px 16px', font: '600 13.5px Inter,system-ui,sans-serif', color: '#121316', textDecoration: 'none' }}>← Your owner portal</a>
      <ReportView initial={rep} canEdit={false} isTeam={false} gallery={gallery} listingTable={null} recs={null} delta={null} buildingSplit={null} today={etToday()} />
    </>
  )
}
