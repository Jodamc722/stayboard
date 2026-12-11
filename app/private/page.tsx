// JON'S PRIVATE TAB (Jon 12-11). Owner only, like the Agent desk: anyone else is sent to /no-access, and the sidebar
// row is drawn for the owner only (components/Shell). Data: app/api/private (lib/private-tracker).
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { PrivateView } from '@/components/PrivateView'
import { getAccess, isSuperadmin } from '@/lib/access'

export const dynamic = 'force-dynamic'

export default async function PrivatePage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!isSuperadmin(access.email)) redirect('/no-access')
  return (
    <Shell>
      <PrivateView />
    </Shell>
  )
}
