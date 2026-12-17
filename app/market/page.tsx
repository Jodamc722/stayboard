// THE MARKET DESK (Jon, 2026-12-17): one page per market head — today's work, the schedule and the brief for the
// markets they run. Yoslenis: Miami. Guillermo: Broward and North. Oscar floats over all three. Admins see every market.
import { redirect } from 'next/navigation'
import { getAccess } from '@/lib/access'
import { getSettingFresh } from '@/lib/app-settings'
import { Shell } from '@/components/Shell'
import { MarketDesk } from '@/components/MarketDesk'
import { DASH_V2_KEY, mergeDashV2 } from '@/lib/dispatch-rules'
import { MARKET_HEADS_KEY, cleanHeads, marketsFor, headsOf, DESK_MARKETS } from '@/lib/market-heads-rules'

export const dynamic = 'force-dynamic'
const NAMES: Record<string, string> = { 'rhyosenis575@gmail.com': 'Yoslenis', 'guillermo.stayhospitality@gmail.com': 'Guillermo', 'oscararciniegasu@gmail.com': 'Oscar' }

export default async function MarketDeskPage() {
  const a = await getAccess()
  if (!a.user) redirect('/login')
  const heads = cleanHeads(await getSettingFresh<unknown>(MARKET_HEADS_KEY, null).catch(() => null))
  const { markets, mine } = marketsFor(a.email, heads, a.accessRole === 'admin')
  const who: Record<string, string[]> = {}
  for (const m of DESK_MARKETS) who[m] = headsOf(m, heads, NAMES)
  // THE NEW MARKET DASHBOARD (market dashboards PR 2): on with app_settings market_dash_v2, or ?v2=1 to preview.
  const v2 = mergeDashV2(await getSettingFresh<unknown>(DASH_V2_KEY, null).catch(() => null)).on
  const name = String(a.profile?.name || a.profile?.full_name || NAMES[String(a.email || '').toLowerCase()] || '')
  return (
    <Shell>
      <MarketDesk markets={markets} mine={mine} heads={who} v2={v2} name={name} />
    </Shell>
  )
}
