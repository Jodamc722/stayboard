// Today in Ops — v2 (Jon, 2026-08-14: "complete revamp", then "feels a bit busy, love the push
// section" on the first draft).
//
// 2026-09-02 (Jon: "Grid + Staffing only"): the board is the page; "what needs a person" is the
// Command Center's Do-next list now. The heavy lifting lives in OpsV2.
//
// What left this page and where it went:
//   • The 3-day improvement plan → the Push tab → RETIRED 2026-09-02 (its route, /api/ops-plan/daily,
//     was deleted 2026-09-28).
//   • LaborStrip — cost numbers are a report, not a landing-page instrument; it sits at the bottom.
//   • AuditFollowUps renders nothing when nothing is outstanding; when it renders it IS an exception.
//
// LEAN PASS (2026-09-22): the header (title, day sheet, day pager, Add task) is ONE line inside
// OpsV2, so this shell no longer prints its own title row.
import { Shell } from '@/components/Shell'
import { OpsV2 } from '@/components/OpsV2'
import { LaborStrip } from '@/components/LaborStrip'
import { AuditFollowUps } from '@/components/AuditFollowUps'
import { PlanHome } from '@/components/PlanHome'
import { OnePageDesk } from '@/components/OnePageDesk'
import { getAccess, isSuperadmin } from '@/lib/access'
import { getSettingFresh } from '@/lib/app-settings'
import { DASH_V2_KEY, mergeDashV2 } from '@/lib/dispatch-rules'
import { MARKET_HEADS_KEY, cleanHeads, marketsFor } from '@/lib/market-heads-rules'
import type { OpMarket, OpTab } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'

export default async function OpsPlanPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  // THE ONE-PAGE OPS DESK (Jon, 2026-12-17), behind market_dash_v2 or ?v2=1. Flag off: the classic board, unchanged.
  // While the flag is off, ?v2=1 is an owner-only preview; everyone else gets the classic board.
  const flagOn = mergeDashV2(await getSettingFresh<unknown>(DASH_V2_KEY, null).catch(() => null)).on
  const a = await getAccess()
  // Owners, and anyone handed the preview (app_users.features.ops_desk_preview: Karla, Jon 2026-12-21).
  const v2 = flagOn || (searchParams?.v2 === '1' && (isSuperadmin(a.email) || (a.features as any)?.ops_desk_preview === true))
  if (v2) {
    // A market head opens on their own market; everyone else on All. No access changes: the same people see /plan.
    const heads = cleanHeads(await getSettingFresh<unknown>(MARKET_HEADS_KEY, null).catch(() => null))
    const { markets, mine } = marketsFor(a.email, heads, a.accessRole === 'admin')
    const own = mine && markets.length ? markets : []
    const def: OpMarket = own.length === 1 ? (own[0] === 'Miami' ? 'Miami' : 'North') : own.length && own.every(x => x !== 'Miami') ? 'North' : 'All'
    // CUSTOMER SERVICE OPENS ON TODAY (Jon 2026-12-21: "all customer service agents should default to the today page"):
    // the cs roles land on the desk's Today (the classic list under All markets), not the ops Dashboard.
    const tab: OpTab = a.accessRole === 'cs' || a.accessRole === 'cs_manager' ? 'today' : 'dashboard'
    return <Shell><OnePageDesk defaultMarket={def} defaultTab={tab} /></Shell>
  }
  return (
    <Shell>
      {/* CONSOLIDATED (2026-09-22): audit follow-ups sit under the Units list and the team/labor strip
          under the People list — each on the view it belongs to, instead of stacked below the board. */}
      <PlanHome board={<OpsV2 unitsFooter={<AuditFollowUps />} peopleFooter={<LaborStrip />} />} />
    </Shell>
  )
}
