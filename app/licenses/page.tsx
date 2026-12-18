// THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). Properties on the sidebar; also a tab beside the DBPR checklist and linked from each building
// page as /licenses?building=<name>. Gated by the 'licenses' key (view reads, edit adds and changes; follows Properties).
import { redirect } from 'next/navigation'
import { BadgeCheck } from 'lucide-react'
import { Shell } from '@/components/Shell'
import { LeanHead } from '@/components/lean'
import { LicensesBoard } from '@/components/LicensesBoard'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Licenses — Lighthouse' }

export default async function LicensesPage({ searchParams }: { searchParams?: { building?: string } }) {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  return (
    <Shell>
      <LeanHead title="Licenses" icon={<BadgeCheck size={20} className="text-brand-600" />} sub="Every building license: expired first, units licensed vs operated, inspections, what is due and who renews it" />
      <LicensesBoard building={String(searchParams?.building || '').slice(0, 120)} />
    </Shell>
  )
}
