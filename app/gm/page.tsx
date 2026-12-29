// GM HOME — the general manager's page (Jon, 2026-12-07: "build a full app homepage for GM… high
// level KPI. Revenue, Admin, Review scores… team, onboarding owners… Verify if listing live, how long
// from created… manage important things, track high level KPI and be able to manage workflows from there").
//
// A thin signed-in shell: every number is read in the browser from the boards that own it, plus
// /api/gm (admins only) for the listings, the owner onboardings and the decision queues. The old KPI
// board (/kpi) was parked on 2026-09-09 "until it is rebuilt on the shared numbers"; this is that page.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { Shell } from '@/components/Shell'
import { GmHome } from '@/components/GmHome'
import { isSuperadmin } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'GM home' }

export default async function GmPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' })
  return (
    <Shell>
      {/* The Desk tab is Jon's alone: shown only for the owner's login, and /api/gm/desk checks it again. */}
      <GmHome dateLabel={dateLabel} desk={isSuperadmin(user.email)} mailbox={isSuperadmin(user.email) ? String(user.email || '').toLowerCase() : ''} />
    </Shell>
  )
}
