// VENDORS (Jon, 2026-12-02: "create a vendor list in Lighthouse and have Eve learn. Make sure everyone
// gets access"). Who to call, by trade and area. Every login reads it (EVERYONE_VIEW_PAGES in
// lib/features.ts); adding and changing a vendor takes edit on the 'vendors' key, which follows Work
// Orders until a role sets it. Eve reads the same list (vendor_directory).
import { redirect } from 'next/navigation'
import { Shell } from '@/components/Shell'
import { VendorList } from '@/components/VendorList'
import { getAccess } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Vendors — Lighthouse' }

export default async function VendorsPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const level = String(access.levels?.vendors || (access.role === 'admin' ? 'full' : 'view'))
  return (
    <Shell>
      <VendorList canEdit={level === 'edit' || level === 'full'} canRun={level === 'full'} />
    </Shell>
  )
}
