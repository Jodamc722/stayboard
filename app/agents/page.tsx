// JON'S AGENT DESK (Jon, 2026-12-09: "a page where I can manage all my tasks in Lighthouse, this is
// for me, gives me access to all agents"). Every task across Jon and his Claude agents in four lists
// (Needs you · In progress · Coming up · Done), one chat link per agent. Owner only.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { AgentDeskView } from '@/components/AgentDeskView'
import { getAccess, canReadAll } from '@/lib/access'

export const dynamic = 'force-dynamic'

export default async function AgentsPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!canReadAll(access)) redirect('/no-access')  // owner, or read_all (view only; writes stay owner-only)
  return (
    <Shell>
      <AgentDeskView />
    </Shell>
  )
}
