// OWNER CONTACTS (Jon, 2026-12-11: "have a owner contact page with all owner details please pull from guesty like
// vendor"). Every Guesty owner, laid out like /vendors. Owner data is sensitive: the owners_contacts key is per
// person (lib/features PER_PERSON), so only admins and the people Jon names on /users open it.
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { OwnerContacts } from '@/components/OwnerContacts'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Owner contacts — Lighthouse' }

export default async function OwnersPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!atLeast(access.levels?.owners_contacts, 'view')) redirect('/no-access')
  return (
    <Shell>
      <OwnerContacts />
    </Shell>
  )
}
