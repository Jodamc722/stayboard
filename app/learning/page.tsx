// LEARNING (Learning PR 2, Jon approved the plan 2026-12-10): what the agents learned from the team's edits.
// Proposed rules wait here for the person lib/learning/rules approverFor names; live rules can be retired; the
// scoreboard shows, per agent, how often drafts go out as written and how much people change them.
// Jon and the named teachers only (lib/learning/board viewerOf); the API checks the same.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { LearningPage } from '@/components/LearningPage'
import { getAccess } from '@/lib/access'
import { viewerOf } from '@/lib/learning/board'

export const dynamic = 'force-dynamic'

export default async function Learning() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const viewer = await viewerOf(access)
  if (!viewer) redirect('/no-access')
  return (
    <Shell>
      <LearningPage isJon={viewer.tier === 'jon'} />
    </Shell>
  )
}
