// SUPPLIES ADMIN (Jon 2026-12-15). Admin only: the API refuses everyone else too.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { Shell } from '@/components/Shell'
import { SuppliesAdmin } from '@/components/SuppliesAdmin'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Supplies by building — Lighthouse' }

export default async function Page() {
  const { data } = await createClient().auth.getUser()
  if (!data.user) redirect('/login')
  const access = await getAccess()
  if (!isSuperadmin(access.email) && access.role !== 'admin') redirect('/no-access')
  return <Shell><SuppliesAdmin tab="buildings" /></Shell>
}
