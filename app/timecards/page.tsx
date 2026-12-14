// DAILY TIME CARD REVIEW (lib/timecard-review). The API lets in an admin or a market's manager only.
import { Shell } from '@/components/Shell'
import { TimecardReview } from '@/components/TimecardReview'
export const dynamic = 'force-dynamic'
export default function TimecardsPage() { return <Shell><TimecardReview /></Shell> }
