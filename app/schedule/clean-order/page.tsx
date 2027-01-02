// CLEAN ORDER (Jon 12-30): each cleaner's cleans for one day. No order by default; a supervisor can set one.
import { Shell } from '@/components/Shell'
import { CleanOrder } from '@/components/CleanOrder'

export const dynamic = 'force-dynamic'

export default function CleanOrderPage() {
  return (
    <Shell>
      <div className="stay-strict hidden" />
      <CleanOrder />
    </Shell>
  )
}
