// THE UNIT WALKTHROUGH COUNT SHEET. Public: the key in the emailed link is the pass, checked by /api/join/<code>/walk.
// Crew links use /inv/<key> instead (no owner code).
import { OwnerWalk } from '@/components/OwnerWalk'
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walkthrough · Stay Hospitality', robots: { index: false, follow: false } }
export default function WalkPage({ params, searchParams }: { params: { code: string }; searchParams: { k?: string } }) {
  return <OwnerWalk api={'/api/join/' + encodeURIComponent(String(params.code || '')) + '/walk'} k={String(searchParams?.k || '')} />
}
