// Portfolio — the single entry point for buildings AND units. Three views:
//   Buildings  — rolled-up Optimize Score, guest rating and open ops work per building (unchanged)
//   All units  — every unit, searchable/sortable/filterable, with occupancy, ADR and RevPAR
//   Fix next   — the score turned into a ranked worklist, deep-linked to the panel that fixes it
//   Health     — the weighted Health Score board (was its own /health tab until the September audit)
//   Bulk copy  — Other notes across whole properties (canEdit only; was a button above Buildings)
//
// "All units" and "Fix next" were added 2026-08-21. /listings was retired on 2026-08-11 and
// redirects here, which left no way to reach one of 233 units without first knowing its building —
// and no money anywhere on the page. Scores come from the shared lib/optimize-score; money comes
// from lib/unit-revenue, which uses the same conventions as the Revenue page and the Botanica report.
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { RememberTab } from '@/components/RememberTab'
import { SummaryLine } from '@/components/SummaryLine'
import Link from 'next/link'
import { unstable_cache } from 'next/cache'
import { createClient } from '@/lib/supabase-server'
import { getAccess, canSeeMoney } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { Shell } from '@/components/Shell'
import { BuildingGrid } from '@/components/BuildingGrid'
import { BulkListingCopy } from '@/components/BulkListingCopy'
import { UnitTable } from '@/components/UnitTable'
import { FixNext } from '@/components/FixNext'
import { getPortfolioData } from '@/lib/portfolio-data'
import { HealthBoard } from '@/components/HealthBoard'
import { unitRevenue, REV_WINDOWS, windowFor, windowRange, DEFAULT_BASIS } from '@/lib/unit-revenue'
import { BASES, BASIS_SHORT, BASIS_NOTE, type Basis } from '@/lib/basis'
import { LeanHead, Pill, LeanEmpty } from '@/components/lean'
import { AlertTriangle, Plus, ChevronDown } from 'lucide-react'
import { SyncListingsButton } from '@/components/SyncListingsButton'

export const dynamic = 'force-dynamic'

// Guest-rating windows for the "rating in the period selected" column (Jon 2026-08-06).
// `days: null` = all time. Kept to a few presets on purpose: each one is its own cache entry.
const PERIODS = [
  { key: '30', label: '30 days', days: 30 },
  { key: '90', label: '90 days', days: 90 },
  { key: '365', label: '12 months', days: 365 },
  { key: 'all', label: 'All time', days: null as number | null },
]
const DEFAULT_PERIOD = '90'
function periodFor(v?: string) { return PERIODS.find(p => p.key === v) || PERIODS.find(p => p.key === DEFAULT_PERIOD)! }

type View = 'buildings' | 'units' | 'fix' | 'health' | 'copy'
function viewFor(v?: string): View { return v === 'units' || v === 'fix' || v === 'health' || v === 'copy' ? v : 'buildings' }

// Money is a separate, heavier read (every live reservation in the window) so it gets its own,
// longer cache and only runs for the views that show it.
const getRevenue = unstable_cache(
  async (from: string, to: string, basis: Basis) => unitRevenue(from, to, basis),
  ['portfolio-revenue-v3'], { revalidate: 300 },
)

export default async function PortfolioPage({ searchParams }: { searchParams?: { d?: string; v?: string; rev?: string; b?: string } }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const period = periodFor(searchParams?.d)
  // THE FIRST SCREEN (Lighthouse revamp PR 5): the tab the person last used; the first time, Fix next for whoever can
  // edit listings (the listings team) and Buildings for everyone else. ?v= in the link always wins.
  const tabCookie = 'lh_props_v_' + String(user.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 8)
  const remembered = cookies().get(tabCookie)?.value
  const revWin = windowFor(searchParams?.rev)
  // Opens on Net + fees — the ADR Home and Revenue Center show (lib/unit-revenue DEFAULT_BASIS).
  const basis: Basis = (BASES as string[]).includes(String(searchParams?.b)) ? (searchParams!.b as Basis) : DEFAULT_BASIS

  const [{
    buildings, workByBuilding, totalUnits, portfolioAvg, units, fixes, syncedAt, testLeftOut, newDays,
    portfolioRating, portfolioReviews, portfolioRatingP, portfolioReviewsP,
  }, access] = await Promise.all([getPortfolioData(period.days), getAccess()])

  // Bulk AI runs cost real money and write drafts — same gate as the optimizer itself.
  const canEdit = atLeast(access.levels['optimize'], 'edit')
  let view: View = searchParams?.v ? viewFor(searchParams.v) : remembered ? viewFor(remembered) : canEdit ? 'fix' : 'buildings'
  // The Health view keeps the `health` permission key it had as a page: anyone who could open
  // /health sees the tab here, anyone who could not is shown Buildings instead of a blank.
  const canHealth = atLeast(access.levels['health'], 'view')
  // Adding a unit is a Properties action, not an optimizer one — its own key, its own level.
  const canAddUnit = atLeast(access.levels['buildings'], 'edit')
  if (view === 'health' && !canHealth) view = 'buildings'
  if (view === 'copy' && !canEdit) view = 'buildings'

  let unitsWithMoney = units
  let revenueNote: string | null = null
  if (view === 'units') {
    // TODAY IN EASTERN TIME (2026-09-28 audit, P1-4): the UTC date moved the window a day forward
    // every evening after 8pm ET.
    const { from, to } = windowRange(revWin.days, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()))
    try {
      const rev = await getRevenue(from, to, basis)
      // ADR / RevPAR are dollar amounts: canSeeMoney only (2026-09-18 audit). Occupancy is a
      // percentage and stays. Stripped HERE, server-side, so the amounts never reach the browser.
      const showMoney = canSeeMoney(access)
      unitsWithMoney = units.map(u => {
        const r = rev[u.id]
        return r ? { ...u, occupancy: r.occupancy, adr: showMoney ? r.adr : null, revpar: showMoney ? r.revpar : null } : u
      })
      const covered = units.filter(u => rev[u.id]).length
      if (covered === 0) revenueNote = 'No reservations in this window — money columns are empty, not zero.'
    } catch {
      revenueNote = 'Revenue did not load — quality columns are fine, money columns are blank.'
    }
  }

  const buildingNames = Array.from(new Set(units.map(u => u.building))).sort((a, b) => a.localeCompare(b))

  // Tabs are LINKS, not client state: the Units view is the only one that pays for the revenue
  // read above, so the view has to be in the URL for the server to know.
  const hrefFor = (v: View) => {
    const qs = new URLSearchParams()
    qs.set('v', v)   // always explicit, so a click on Buildings is not overridden by the remembered tab
    if (period.key !== DEFAULT_PERIOD) qs.set('d', period.key)
    if (v === 'units') { if (revWin.key !== '90') qs.set('rev', revWin.key); if (basis !== DEFAULT_BASIS) qs.set('b', basis) }
    return `/buildings${qs.toString() ? `?${qs}` : ''}`
  }
  const activeUnits = units.filter(u => !u.dead).length
  const inactiveUnits = totalUnits - activeUnits
  const activeBuildings = buildings.filter(b => b.active > 0).length
  const TABS: { key: View; label: string; n?: number | null; title?: string }[] = [
    { key: 'buildings', label: 'Buildings', n: activeBuildings, title: `${activeBuildings} buildings with an active unit${buildings.length > activeBuildings ? ` · ${buildings.length - activeBuildings} more with none, at the foot of the list` : ''}` },
    // THE COUNT'S RULE, ON HOVER (Lighthouse revamp PR 5): active Guesty listings, test listings left out.
    { key: 'units', label: 'Units', n: activeUnits, title: `${activeUnits} active units: Guesty listings not inactive, disabled, archived or deleted${testLeftOut > 0 ? `, and ${testLeftOut} test listing${testLeftOut === 1 ? '' : 's'} (nickname starting “!”) left out` : ''}${inactiveUnits > 0 ? ` · ${inactiveUnits} inactive in Guesty, under Filters` : ''}. “New” = created in Guesty in the last ${newDays} days with no review yet.` },
    // CLEAN-UP (Jon, 2026-11-20): this tab carried "265", the same number as Units, because nearly
    // every unit has some gap — a count that says nothing. It is a different list (one row per kind
    // of fix, the units inside), so it keeps its tab and loses the number.
    { key: 'fix', label: 'Fix next', title: 'Each unit with its weakest factor and the fix, biggest gain first' },
    // Health and Bulk copy moved into More (Lighthouse revamp PR 5); while one is open it shows here as a tab too.
    ...(view === 'health' ? [{ key: 'health' as View, label: 'Health', title: 'Weighted Health Score per unit' }] : []),
    ...(view === 'copy' ? [{ key: 'copy' as View, label: 'Bulk copy', title: 'Bulk edit Other notes across properties' }] : []),
  ]
  const periodHref = (k: string) => {
    const qs = new URLSearchParams()
    if (k !== DEFAULT_PERIOD) qs.set('d', k)
    qs.set('v', view)
    if (revWin.key !== '90') qs.set('rev', revWin.key)
    if (basis !== DEFAULT_BASIS) qs.set('b', basis)
    return `/buildings?${qs}`
  }
  const short = (k: string) => (k === 'all' ? 'All time' : k === '365' ? '12 months' : k + ' days')
  const asOf = syncedAt ? new Date(syncedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
  const menuCls = 'absolute right-0 mt-1 z-30 min-w-[200px] rounded-xl border border-line bg-white shadow-lg p-1 flex flex-col'
  const itemCls = 'text-left text-[12.5px] font-medium px-2.5 py-2 rounded-lg hover:bg-app text-ink'
  const seg = (on: boolean) => `px-2 py-1 rounded-lg text-[12px] font-semibold transition-colors ${on ? 'bg-brand-600 text-white' : 'text-muted hover:text-ink'}`

  return (
    <Shell>
      <RememberTab name={tabCookie} value={view} />
      {/* ONE HEADER ROW (Lighthouse revamp PR 5): title, as of the last listing sync, the score, the rating period as one
          menu (it was four chips), New unit, and More (Sync listings, Bulk copy, Health). */}
      <LeanHead title="Properties">
        {asOf && <span className="text-[12px] text-muted mr-1" title="The newest listing sync from Guesty. Sync listings (in More) pulls again now.">as of {asOf}</span>}
        {portfolioAvg != null && <Pill tone="brand" title={`Portfolio Optimize Score: average of the ${activeUnits} active units (all-time; the period below is for ratings only)`}>Score {portfolioAvg}</Pill>}
        <details className="relative">
          <summary className="list-none cursor-pointer inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12.5px] font-semibold text-ink" title={(portfolioRatingP != null ? `Guest rating over ${period.label.toLowerCase()} · ${portfolioReviewsP} reviews` : `No reviews in ${period.label.toLowerCase()}`) + (portfolioRating != null ? ` · all time ${portfolioRating.toFixed(2)}★ (${portfolioReviews})` : '')}>
            {portfolioRatingP != null ? `${portfolioRatingP.toFixed(2)}★` : 'No reviews'} · {short(period.key)} <ChevronDown size={13} />
          </summary>
          <div className={menuCls} role="menu" aria-label="Rating period">
            {PERIODS.map(p => <Link key={p.key} href={periodHref(p.key)} prefetch={false} role="menuitem" aria-current={p.key === period.key ? 'page' : undefined} className={itemCls + (p.key === period.key ? ' font-bold' : '')}>{p.label}</Link>)}
          </div>
        </details>
        {canAddUnit && (
          <Link href="/buildings/new" prefetch={false} title="Start a new unit: the go-live questions, the push to Guesty, and the channel checklist"
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 text-white px-2.5 py-1 text-[12.5px] font-semibold">
            <Plus size={14} /> New unit
          </Link>
        )}
        <details className="relative">
          <summary className="list-none cursor-pointer inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12.5px] font-semibold text-ink">More <ChevronDown size={13} /></summary>
          <div className={menuCls} role="menu">
            <div className="px-1 py-1"><SyncListingsButton /></div>
            {canEdit && <Link href={hrefFor('copy')} prefetch={false} role="menuitem" className={itemCls} title="Bulk edit Other notes across properties">Bulk copy</Link>}
            {canHealth && <Link href={hrefFor('health')} prefetch={false} role="menuitem" className={itemCls} title="Weighted Health Score per unit">Health</Link>}
          </div>
        </details>
      </LeanHead>
      {(view === 'fix' || view === 'buildings') && <SummaryLine src="/api/buildings/summary" />}

      <div className="lh-actions flex items-center gap-2 flex-wrap mb-3">
        <nav className="inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto" aria-label="Portfolio view">
          {TABS.map(t => {
            const on = t.key === view
            return (
              <Link key={t.key} href={hrefFor(t.key)} prefetch={false} title={t.title}
                aria-current={on ? 'page' : undefined}
                className={`px-2.5 sm:px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${on ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
                {t.label}{t.n ? <span className="ml-1 opacity-70 tabular-nums">{t.n}</span> : null}
              </Link>
            )
          })}
        </nav>

        {view === 'units' && (
          <div className="ml-auto flex items-center gap-2 flex-wrap">
            <nav className="inline-flex rounded-xl border border-line bg-white p-0.5" aria-label="Revenue window">
              {REV_WINDOWS.map(w => {
                const qs = new URLSearchParams({ v: 'units' })
                if (period.key !== DEFAULT_PERIOD) qs.set('d', period.key)
                if (w.key !== '90') qs.set('rev', w.key)
                if (basis !== DEFAULT_BASIS) qs.set('b', basis)
                return <Link key={w.key} href={`/buildings?${qs}`} prefetch={false} title="Window for occupancy, ADR and RevPAR" className={seg(w.key === revWin.key)}>{w.label}</Link>
              })}
            </nav>
            <nav className="inline-flex rounded-xl border border-line bg-white p-0.5" aria-label="Revenue basis">
              {BASES.map(bk => {
                const qs = new URLSearchParams({ v: 'units' })
                if (period.key !== DEFAULT_PERIOD) qs.set('d', period.key)
                if (revWin.key !== '90') qs.set('rev', revWin.key)
                if (bk !== DEFAULT_BASIS) qs.set('b', bk)
                return <Link key={bk} href={`/buildings?${qs}`} prefetch={false} title={BASIS_NOTE[bk]} className={seg(bk === basis)}>{BASIS_SHORT[bk]}</Link>
              })}
            </nav>
          </div>
        )}
      </div>

      {revenueNote && (
        <p className="mb-3 text-[12px] text-amber-800 flex items-center gap-1.5"><AlertTriangle size={12} className="shrink-0" /> {revenueNote}</p>
      )}

      {view === 'copy' && <BulkListingCopy scope="portfolio" defaultOpen />}

      {view === 'buildings' && (
        buildings.length === 0
          ? <LeanEmpty>No listings synced yet.</LeanEmpty>
          : <BuildingGrid buildings={buildings} workByBuilding={workByBuilding} periodLabel={period.label} />
      )}

      {view === 'units' && (
        <UnitTable
          units={unitsWithMoney}
          buildings={buildingNames}
          periodLabel={period.label.toLowerCase()}
          revLabel={revWin.label.toLowerCase()}
          basisLabel={BASIS_SHORT[basis]}
          canEdit={canEdit}
          showMoney={canSeeMoney(access)}
        />
      )}

      {view === 'fix' && <FixNext items={fixes} buildings={buildingNames} />}

      {view === 'health' && <HealthBoard />}
    </Shell>
  )
}
