// THE DBPR INSPECTION CHECKLIST, ON ITS OWN PAGE (Jon, 2026-12-02). The link the Breezeway task
// carries: /upkeep/dbpr?place=eden. Gated by the 'dbpr' key (view reads, edit marks lines, full runs
// the list), so the people doing the inspection do not need the rest of Upkeep. The same checklist is
// a tab on Upkeep for those who have it.
import { redirect } from 'next/navigation'
import { ClipboardCheck } from 'lucide-react'
import { Shell } from '@/components/Shell'
import { LeanHead } from '@/components/lean'
import { DbprInspection } from '@/components/DbprInspection'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'DBPR inspection — Lighthouse' }

export default async function DbprPage({ searchParams }: { searchParams?: { place?: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  return (
    <Shell>
      <LeanHead title="DBPR inspection" icon={<ClipboardCheck size={20} className="text-brand-600" />} sub="The physical-inspection checklist, building by building" />
      <DbprInspection focus={searchParams?.place || null} />
    </Shell>
  )
}
