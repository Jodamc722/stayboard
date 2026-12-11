// NEW-UNIT PHOTO IMPORT, v1 (Jon, 2026-12-10). Paste a SwiftPix/Aryeo delivery link, pick the unit, untick what you
// don't want, add the building's amenity photos from a sibling, push. Launch checks beside it, yes/no only.
// Covered by the Photo library's access (/photos); the push needs edit on Listings or the Optimizer.
import { redirect } from 'next/navigation'
import { getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { Shell } from '@/components/Shell'
import { PhotoImport } from '@/components/PhotoImport'

export const dynamic = 'force-dynamic'

export default async function PhotoImportPage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  if (!access.allowed) redirect('/no-access')
  if (!atLeast(access.levels['photo-library'], 'view')) redirect(access.landing || '/no-access')
  const canPush = atLeast(access.levels['listings'], 'edit') || atLeast(access.levels['optimize'], 'edit')
  return <Shell><PhotoImport canPush={canPush} /></Shell>
}
