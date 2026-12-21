// THE WEEKLY MEETING (Jon, 2026-12-21: "We need to build a team report I can create every Monday for our weekly
// meeting… review last week's KPIs, bills, pending items"). One page that is ready every Monday: last week's numbers
// from the boards that own them, who has a lot of hours against very few tasks, the bills to go over, what is
// pending, the standing topics and the action items. Rules: lib/weekly-meeting-rules.ts. Data: app/api/weekly.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { Shell } from '@/components/Shell'
import { WeeklyMeeting } from '@/components/WeeklyMeeting'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Weekly meeting' }

export default async function WeeklyPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  return (
    <Shell>
      <WeeklyMeeting />
    </Shell>
  )
}
