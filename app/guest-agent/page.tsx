// CUSTOMER SERVICE AGENTS (Jon, 2026-12-23): messages, coordination and the manager, in practice. What each would have
// done beside what the team did. Admins until a role is given it. Rules: lib/guest-agent-rules, lib/cs-desk-rules.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { GuestAgents } from '@/components/GuestAgents'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'

export default async function GuestAgentPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!atLeast(access.levels['guest-agent'], 'view')) redirect('/no-access')
  return (
    <Shell>
      <GuestAgents />
    </Shell>
  )
}
