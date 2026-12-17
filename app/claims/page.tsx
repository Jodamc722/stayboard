import { Shell } from '@/components/Shell'
import { ClaimsBoard } from '@/components/ClaimsBoard'
import { BoardKpis } from '@/components/BoardKpis'

export const dynamic = 'force-dynamic'

// The one-line header (title + totals) lives inside ClaimsBoard, because the totals do.
export default function ClaimsPage() {
  return (
    <Shell>
      <BoardKpis board="claims" />
      <ClaimsBoard />
    </Shell>
  )
}
