// THE MARKET BOARD (Jon, 2026-12-08: "create a market dashboard, should have KPI, should have overall key
// measurement and each supervisor should manage… track when schedule is completed… inspections, units
// onboarded, guest satisfaction (smart based on properties)… look at upkeep"). Everything is read in the
// browser from /api/markets (lib/market-board.ts) and the Upkeep board's own summary.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { Shell } from '@/components/Shell'
import { MarketBoard } from '@/components/MarketBoard'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Market board' }

export default async function MarketsPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  return (
    <Shell>
      <MarketBoard />
    </Shell>
  )
}
