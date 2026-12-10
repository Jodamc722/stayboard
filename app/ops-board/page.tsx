// THE OPS BOARD (Jon, 2026-12-10). Phase 1: the ownership matrix, today's duties to tick, reminders (off until Jon).
import { redirect } from 'next/navigation'
import { getAccess, isSuperadmin } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { Shell } from '@/components/Shell'
import { OpsBoard } from '@/components/OpsBoard'

export const dynamic = 'force-dynamic'

export default async function OpsBoardPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!access.allowed) redirect('/no-access')
  if (!atLeast(access.levels['ops-board'], 'view')) redirect(access.landing || '/no-access')
  const owner = isSuperadmin(access.email)
  return <Shell><OpsBoard canTick={atLeast(access.levels['ops-board'], 'edit')} canEdit={owner || access.role === 'admin'} isOwner={owner} /></Shell>
}
