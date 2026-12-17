// ADD TEAM MEMBER (Jon, 2026-12-17): market managers add their own housekeepers, handymen and supervisors and send
// them the Team portal. No feature key on purpose: the API (app/api/team-add) decides who may use it and for which market.
import { Shell } from '@/components/Shell'
import { TeamAddDesk } from '@/components/TeamAddDesk'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Add team member — Lighthouse' }

export default function TeamAddPage() {
  return <Shell><TeamAddDesk /></Shell>
}
