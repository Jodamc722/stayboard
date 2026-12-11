// CS REVIEW QUEUE (lib/cs-review): every claim and glitch Customer Service has not reviewed yet, and every Flag or Deny
// nobody has overridden. Follows Claims for access until a role sets it (lib/features LEVEL_FALLBACK).
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { CsReviewQueue } from '@/components/CsReviewQueue'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'

export default async function CsReviewPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!atLeast(access.levels['cs-review'], 'view')) redirect('/no-access')
  return (
    <Shell>
      <CsReviewQueue />
    </Shell>
  )
}
