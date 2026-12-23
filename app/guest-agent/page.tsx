// GUEST AGENT (Jon, 2026-12-23): what the guest message agent would have answered, beside what the team sent. Admins
// until a role is given it. lib/guest-agent-rules says what it may and may not touch.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { GuestAgentPanel } from '@/components/GuestAgentPanel'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'

export default async function GuestAgentPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!atLeast(access.levels['guest-agent'], 'view')) redirect('/no-access')
  return (
    <Shell>
      <GuestAgentPanel />
    </Shell>
  )
}
