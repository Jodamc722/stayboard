// THE DBPR INSPECTION CHECKLIST, ON ITS OWN PAGE (Jon, 2026-12-02). The link the Breezeway task
// carries: /upkeep/dbpr?place=eden. Gated by the 'dbpr' key (view reads, edit marks lines, full runs
// the list), so the people doing the inspection do not need the rest of Upkeep. The same checklist is
// a tab on Upkeep for those who have it.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ClipboardCheck, BadgeCheck } from 'lucide-react'
import { Shell } from '@/components/Shell'
import { LeanHead } from '@/components/lean'
import { DbprInspection } from '@/components/DbprInspection'
import { LicensesBoard } from '@/components/LicensesBoard'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'DBPR inspection — Lighthouse' }

// THE LICENSES TAB beside the checklist (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in
// Lighthouse that's easily accessible."): ?tab=licenses. Shown to whoever may open Licenses (its own key, which follows
// Properties); the same list is /licenses.
export default async function DbprPage({ searchParams }: { searchParams?: { place?: string; tab?: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const canLicenses = atLeast(access.levels?.licenses, 'view')
  const tab = searchParams?.tab === 'licenses' && canLicenses ? 'licenses' : 'checklist'
  const tabCls = (on: boolean) => 'h-9 px-3 -mb-px shrink-0 inline-flex items-center gap-1.5 text-[13px] font-semibold border-b-2 ' + (on ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink')
  return (
    <Shell>
      <LeanHead title="DBPR inspection" icon={<ClipboardCheck size={20} className="text-brand-600" />} sub={tab === 'licenses' ? 'Every building license: expired first, units, inspections, what is due' : 'The physical-inspection checklist, building by building'} />
      {canLicenses ? (
        <div className="flex items-center gap-1 border-b border-line mb-3">
          <Link href="/upkeep/dbpr" className={tabCls(tab === 'checklist')}><ClipboardCheck size={14} /> Checklist</Link>
          <Link href="/upkeep/dbpr?tab=licenses" className={tabCls(tab === 'licenses')}><BadgeCheck size={14} /> Licenses</Link>
        </div>
      ) : null}
      {tab === 'licenses' ? <LicensesBoard /> : <DbprInspection focus={searchParams?.place || null} />}
    </Shell>
  )
}
