// EXPECTED HOURS (Jon 12-30): a read-only page per market and day, the link the supervisors get in Slack.
import { Shell } from '@/components/Shell'
import { ExpectedHours } from '@/components/ExpectedHours'

export const dynamic = 'force-dynamic'

export default function ExpectedHoursPage() {
  return (
    <Shell>
      <div className="stay-strict hidden" />
      <ExpectedHours />
    </Shell>
  )
}
