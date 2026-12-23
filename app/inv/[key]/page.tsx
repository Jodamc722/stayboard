// THE CREW LINK TO A WALKTHROUGH COUNT SHEET (Vic 12-18). Public: the walk key in the link is the pass, checked by
// /api/inv/<key>. Unlike /join/<code>/walk it carries no owner onboarding code.
import { OwnerWalk } from '@/components/OwnerWalk'
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Walkthrough · Stay Hospitality', robots: { index: false, follow: false } }
export default function InvPage({ params }: { params: { key: string } }) {
  return <OwnerWalk api={'/api/inv/' + encodeURIComponent(String(params.key || ''))} />
}
