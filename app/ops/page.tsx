// OPS BOARD v3.3 · owner-only preview (Jon 2026-12-19 14:40Z). Everyone else goes to the team's desk at /plan.
import { redirect } from 'next/navigation'
import { getAccess, isSuperadmin } from '@/lib/access'
import { Shell } from '@/components/Shell'
import { OpsV3 } from '@/components/OpsV3'

export const dynamic = 'force-dynamic'

export default async function OpsV3Page() {
  const a = await getAccess()
  if (!a.user) redirect('/login')
  if (!isSuperadmin(a.email)) redirect('/plan')
  return <Shell><OpsV3 /></Shell>
}
