// OWNER CONTACTS (Jon, 2026-12-10: "have a owner contact page with all owner details, please pull from
// guesty, like vendor"). Every owner on file in Guesty: name, company, phone, email, mailing address and
// their units. Personal details, so it follows Billing's level until a role sets 'owners'
// (lib/features LEVEL_FALLBACK); the API checks the same level again.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { OwnerContacts } from '@/components/OwnerContacts'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Owner contacts — Lighthouse' }

export default async function OwnersPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const level = String(access.levels?.owners || (access.role === 'admin' ? 'full' : 'off'))
  if (level === 'off' || !level) redirect('/command')
  return (
    <Shell>
      <OwnerContacts canEdit={level === 'edit' || level === 'full'} />
    </Shell>
  )
}
