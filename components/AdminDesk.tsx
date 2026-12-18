'use client'
// THE ADMIN DESK — the administrator's page (Jon, 2026-10-26: "a full admin dashboard page that
// directs our administrator": listing optimization, review management, photo captions, offline and
// online listings — suspended, removed, not live — blocked units, listings on Airbnb, which OTAs are
// live, last optimized, photo analysis; "think of the perfect dashboard for administrative staff";
// "a review tab, filters by date and window, stats, top issue, directional feedback").
//
// REVAMP (Jon, 2026-12-18: "cleaner … make more sense … easier to manage what's important and what's
// not. Being off Airbnb is the most important, and our best, highest profitable buildings should be on
// all OTAs, and all new buildings should be managed as well"). Five tabs: Desk, Listings, Channels,
// Reviews, and Tools (Base rates, Copy audit, Guidebooks behind one picker; old ?tab= links still work).
//   Desk      the three priorities, in his order: 1 off Airbnb · 2 top (High-income) buildings missing
//             a channel · 3 new buildings still being set up. Then money leaks (no cleaning fee, the
//             booking audit, other channels that stopped, Expedia promotions). Everything else — by
//             channel, Do now, all counts, admin projects, offline in Guesty — under one button.
//   Listings  one row per listing — channel chips, score, last optimized, photos, reviews, blocked —
//             with search, market / building / quick-view buttons
//   Copy audit  every listing's copy: over the channel limits, wrong facts, empty sections, Regenerate
//             pushes that did not stick — Check live re-reads Guesty (components/CopyAuditTab)
//   Reviews   the review report on the same engine as /reviews: window, market, building, channel;
//             stats, top issues, what guests praise, where it is heading
// Rules live in lib/admin-desk-shared.ts (tested); rows come from /api/admin-desk; blocks from
// /api/blocked-units; the report from /api/reviews/kpi. Clean rows and tags, buttons not menus, and
// every icon explains itself on hover (lib/lean rules).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ExternalLink, Home, Images, MessageSquareText, Radio, RefreshCw, Search, Wrench, ArrowUpRight, ArrowDownRight, Minus, Sparkles, CircleDollarSign } from 'lucide-react'
import { useCachedFetch, invalidateCache } from '@/lib/swr'
import { GuidebookWalk } from '@/components/GuidebookWalk'
import { ChannelConnections } from '@/components/ChannelConnections'
import { LeanHead, Pill, Tag, LeanTabs, LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, LeanPick, Tip, type Tone } from '@/components/lean'
import { TILES, tileCounts, rowInTile, worklist, channelCounts, rowWeight, optimizeState, photoFlags, performance, coverVerdict, agoShort, RULES, channelLabel, type AdminRow, type TileKey, type WorkItem, type Severity } from '@/lib/admin-desk-shared'
import { VERDICT_LABEL, type CellVerdict } from '@/lib/channel-types'
import { tierRank } from '@/lib/signal'
import { isMajorChannel, noCleaningFee, offAirbnbRows, topBuildingGaps, newBuildings } from '@/lib/admin-desk-shared'
import { CopyAuditTab } from '@/components/CopyAuditTab'
import { AdminBaseRates } from '@/components/AdminBaseRates'
import type { XStudy } from '@/lib/expedia-watch-rules'
import { usd, groupText, fixText, headline2, promoText, actions, settled, lineTitle, impactText, actionText, standing, standingText, KIND_WHY, KIND_NAME, VERDICT_NAME, FEE_DAYS, type FStudy, type FGroup, type Verdict } from '@/lib/fee-watch-rules'

type DeskRes = { ok: boolean; error?: string; at: string; today: string; rows: AdminRow[]; channels: { key: string; label: string; major: boolean }[]; channelCheckedAt: string | null; read: { listings: number; reviews: number }; expedia?: { study: XStudy; at: string | null } | null; fees?: { study: FStudy; at: string | null } | null }
type BlockedRes = { ok: boolean; error?: string; runs?: any[]; linkedRuns?: any[]; liveNow?: number }
type ProjectsRes = { ok?: boolean; projects?: any[] }

const DESK_URL = '/api/admin-desk'
const SEV_TONE: Record<Severity, Tone> = { high: 'rose', medium: 'amber', low: 'slate' }
const SEV_WORD: Record<Severity, string> = { high: 'Now', medium: 'This week', low: 'When you can' }
const VERDICT_TONE: Record<CellVerdict, Tone> = { delisted: 'roseSolid', suspended: 'roseSolid', failed: 'rose', disconnected: 'rose', missing: 'amber', unknown: 'amber', stale: 'sky', live: 'emerald' }
const CH_SHORT: Record<string, string> = { airbnb2: 'A', bookingCom: 'B', homeaway2: 'V', expedia: 'E', googleVacationRentals: 'G', hopper: 'H', bluegroundNestpick: 'Bg', whimstay: 'W', homesVillasByMarriott: 'M' }
const KIND_ICON: Record<WorkItem['kind'], any> = { channel: Radio, fee: CircleDollarSign, reply: MessageSquareText, refresh: Sparkles, optimize: Wrench, photos: Images, blocked: Home }
const KIND_WORD: Record<WorkItem['kind'], string> = { channel: 'Channel', fee: 'Cleaning fee', reply: 'Reviews', refresh: 'Refresh', optimize: 'Optimize', photos: 'Photos', blocked: 'Blocked' }
const KIND_HINT: Record<WorkItem['kind'], string> = { channel: 'A channel problem', fee: 'No cleaning fee on the listing in Guesty', reply: 'A review to answer', refresh: 'Performing poorly against its building — new cover, re-order, re-optimize', optimize: 'Listing copy, settings or score', photos: 'Photos, captions or the analysis', blocked: 'The Guesty calendar' }
const ADMIN_PROJECT_CATEGORIES = ['onboarding', 'offboarding', 'rollout']
// One name per thing on this page and in the morning email: "stopped selling", not also "not for sale".
const TILE_LABEL: Partial<Record<TileKey, string>> = { notForSale: 'Stopped selling' }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const agoText = (iso?: string | null) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago' }
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1 text-[12px] font-bold hover:opacity-90 shrink-0'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:border-ink/40 shrink-0'

// CLEAN-UP (Jon, 2026-11-20): one page, not two. /admin?tab=channels (and every other tab) is a real
// address, so the Channels page can live here: ?tab= picks the tab, ?show= the Listings filter, and
// the channel links on this desk open its own Channels tab with the same ?channel= / ?listing= /
// ?problems= the Channels page reads.
type TabKey = 'desk' | 'listings' | 'rates' | 'channels' | 'copy' | 'reviews' | 'guidebooks'
const TAB_KEYS: TabKey[] = ['desk', 'listings', 'rates', 'channels', 'copy', 'reviews', 'guidebooks']
const TOOL_TABS: TabKey[] = ['rates', 'copy', 'guidebooks']
const tabOf = (v: string | null): TabKey => (TAB_KEYS as string[]).indexOf(String(v || '')) >= 0 ? (v as TabKey) : 'desk'
const tileOf = (v: string | null): TileKey | null => v === 'all' || TILES.some(t => t.key === v) ? (v as TileKey) : null
const here = (href: string) => href === '/channels' ? '/admin?tab=channels' : href.indexOf('/channels?') === 0 ? '/admin?tab=channels&' + href.slice('/channels?'.length) : href
const shortDay = (iso?: string | null) => { const s = String(iso || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''; return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }
/** The stopped-selling lines and the standing "never connected" gap are drawn in their own sections. */
const isStopped = (w: WorkItem) => w.kind === 'channel' && w.severity === 'high' && !!w.listingId
const isChannelGap = (w: WorkItem) => w.kind === 'channel' && !isStopped(w)

export function AdminDesk({ canEdit }: { canEdit: boolean }) {
  const params = useSearchParams()
  const qs = params.toString()
  const [tab, setTabState] = useState<TabKey>(() => tabOf(params.get('tab')))
  const [tile, setTile] = useState<TileKey>(() => tileOf(params.get('show')) || 'all')
  // The address follows the tab (so a refresh, a shared link or Back lands on the same tab), and the
  // tab follows the address (so a link on this desk to /admin?tab=channels&listing=… switches it).
  const setTab = useCallback((k: TabKey, show?: TileKey) => {
    setTabState(k)
    try { window.history.replaceState(null, '', window.location.pathname + (k === 'desk' ? '' : '?tab=' + k + (show && show !== 'all' ? '&show=' + show : ''))) } catch { /* the tab still changed */ }
  }, [])
  useEffect(() => {
    const p = new URLSearchParams(qs)
    setTabState(tabOf(p.get('tab')))
    const t = tileOf(p.get('show')); if (t) setTile(t)
  }, [qs])
  const desk = useCachedFetch<DeskRes>(DESK_URL, { ttl: 300_000 })
  // Blocks walk Guesty's live calendar — slow, and a Guesty hiccup must never blank the rest.
  // SPEED (Jon, 2026-11-20): the calendar walk and the projects list feed the Desk and Listings tabs
  // only. Opening /admin?tab=channels (or Reviews, Copy audit, …) no longer starts them; they start
  // the first time one of those two tabs is shown, and stay loaded after that.
  const [wantLists, setWantLists] = useState(tab === 'desk' || tab === 'listings')
  useEffect(() => { if (tab === 'desk' || tab === 'listings') setWantLists(true) }, [tab])
  const blocked = useCachedFetch<BlockedRes>(wantLists ? '/api/blocked-units?days=14' : null, { ttl: 600_000 })
  const projects = useCachedFetch<ProjectsRes>(wantLists ? '/api/projects' : null, { ttl: 300_000 })
  const [refreshing, setRefreshing] = useState(false)
  const today = desk.data?.today || todayET()

  // The rows, with each unit's live block folded in (the tile and the Do-now line read it from the row).
  const rows = useMemo<AdminRow[]>(() => {
    const base = desk.data?.rows || []
    const byId: Record<string, AdminRow['blocked']> = {}
    const take = (runs: any[] | undefined, linked: boolean) => {
      for (const r of runs || []) {
        if (!r || !r.live) continue
        const id = String(r.listingId || '')
        if (!id || byId[id]) continue
        byId[id] = { nights: Number(r.nights) || 0, reason: String(r.guestyLabel || r.reason || 'Blocked'), openEnded: !!r.openEnded, from: String(r.blockStart || r.from || ''), linked }
      }
    }
    take(blocked.data?.runs, false)
    take(blocked.data?.linkedRuns, true)
    return base.map(r => ({ ...r, blocked: byId[r.id] || null }))
  }, [desk.data, blocked.data])

  const counts = useMemo(() => tileCounts(rows, today), [rows, today])
  const [lastTool, setLastTool] = useState<TabKey>(() => TOOL_TABS.indexOf(tabOf(params.get('tab'))) >= 0 ? tabOf(params.get('tab')) : 'rates')
  // The Desk tab's number is the three priorities: listings off Airbnb, top-building units missing a channel, new units not ready.
  const deskN = desk.data ? counts.offAirbnb + counts.topGap + counts.newSetup : 0
  const work = useMemo(() => worklist(rows, today), [rows, today])
  const strip = useMemo(() => channelCounts(rows, (desk.data?.channels || []).filter(c => c.major || c.key === 'googleVacationRentals').map(c => c.key)), [rows, desk.data])
  const offline = useMemo(() => rows.filter(r => !r.active), [rows])
  const adminProjects = useMemo(() => (projects.data?.projects || []).filter((p: any) => ADMIN_PROJECT_CATEGORIES.indexOf(String(p.category || '').toLowerCase()) >= 0 && !p.archived && p.stage !== 'done' && p.stage !== 'cancelled'), [projects.data])

  const openTile = (k: TileKey) => { setTile(k); setTab('listings', k) }
  // "Not needed": this listing has no cleaning fee on purpose. It leaves the red list and Eve stops naming it.
  const exemptFee = async (id: string, on = true) => {
    await fetch(DESK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'fee-exempt', id, on }) }).catch(() => null)
    invalidateCache(DESK_URL); await desk.refresh()
  }
  // The booking audit learns: a verdict on one line, or that it was fixed (lib/fee-watch learnFromDesk).
  const learnAudit = async (body: { key: string; verdict?: Verdict | null; note?: string; fixed?: boolean }) => {
    const r = await fetch(DESK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'audit-learn', ...body }) }).then(x => x.json()).catch(() => null)
    invalidateCache(DESK_URL); await desk.refresh()
    return !!(r && r.ok)
  }
  const refresh = async () => {
    setRefreshing(true)
    try { await fetch(DESK_URL + '?refresh=1', { cache: 'no-store' }); invalidateCache(DESK_URL); await desk.refresh() } finally { setRefreshing(false) }
  }

  return (
    <div>
      <LeanHead title="Listing desk" sub={desk.data ? `${counts.all - counts.offline} active listings · ${counts.offline} offline in Guesty · updated ${agoText(desk.data.at)}` : desk.error ? 'Could not load: ' + desk.error : 'Reading the portfolio…'}>
        {/* CLEAN-UP (Jon, 2026-11-20): the header carries the two counts with a clock on them, in the
            morning email's words. "Not connected", "never optimized" and "blocked" were here AND on the
            tiles below; they are standing work, so they stay on the tiles only. Nothing is printed
            before the rows arrive (it read "0 not for sale" in green while loading). */}
        {desk.data && <Pill tone={counts.offAirbnb ? 'rose' : 'emerald'} title={TILES.find(t => t.key === 'offAirbnb')!.hint} onClick={() => openTile('offAirbnb')}>{counts.offAirbnb} off Airbnb</Pill>}
        {/* NO CLEANING FEE (Jon, 2026-11-24: "that should be red urgent"). Only drawn when there is one. */}
        {desk.data && counts.noCleaningFee > 0 && <Pill tone="rose" title={TILES.find(t => t.key === 'noCleaningFee')!.hint} onClick={() => openTile('noCleaningFee')}>{counts.noCleaningFee} no cleaning fee</Pill>}
        {canEdit && <IconBtn title={refreshing ? 'Rebuilding…' : 'Rebuild the desk now (otherwise every 5 minutes)'} onClick={refresh} disabled={refreshing}><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /></IconBtn>}
      </LeanHead>

      {/* FOUR TABS AND A TOOLS SHELF (Jon, 2026-12-18: "cleaner … make more sense"): the daily work is
          Desk, Listings, Channels and Reviews. Base rates, Copy audit and Guidebooks are tools you open
          on purpose, so they share one tab with a picker. Every old address (?tab=rates, ?tab=copy,
          ?tab=guidebooks) still lands on the same view. */}
      <LeanTabs value={TOOL_TABS.indexOf(tab) >= 0 ? 'tools' : tab} onChange={(k: string) => setTab(k === 'tools' ? lastTool : k as TabKey)} tabs={[
        { key: 'desk', label: 'Desk', n: deskN || null },
        { key: 'listings', label: 'Listings', n: rows.length || null },
        { key: 'channels', label: 'Channels' },
        { key: 'reviews', label: 'Reviews' },
        { key: 'tools', label: 'Tools' },
      ]} />
      {TOOL_TABS.indexOf(tab) >= 0 && (
        <div className="mb-3 -mt-1">
          <LeanPick size="sm" value={tab} onPick={(k: TabKey) => { setLastTool(k); setTab(k) }} options={[
            { v: 'rates' as TabKey, label: 'Base rates', title: 'Base nightly rates by building and unit' },
            { v: 'copy' as TabKey, label: 'Copy audit', title: 'Every listing\'s title and description against the channel limits and the facts' },
            { v: 'guidebooks' as TabKey, label: 'Guidebooks', title: 'Approve guidebooks property by property' },
          ]} />
        </div>
      )}

      {tab === 'desk' && (
        <DeskTab today={today} work={work} rows={rows} counts={counts} strip={strip} offline={offline} projects={adminProjects} projectsLoading={projects.loading} loading={desk.loading && !desk.data} blockedState={blocked.error ? 'error' : blocked.data ? 'ok' : 'loading'} onTile={openTile} onChannels={() => setTab('channels')} channelCheckedAt={desk.data?.channelCheckedAt || null} onExemptFee={canEdit ? exemptFee : undefined} expedia={desk.data?.expedia?.study || null} fees={desk.data?.fees?.study || null} onLearn={canEdit ? learnAudit : undefined} />
      )}
      {tab === 'listings' && (
        <ListingsTab rows={rows} today={today} tile={tile} setTile={setTile} counts={counts} channels={(desk.data?.channels || []).filter(c => c.major || c.key === 'googleVacationRentals')} loading={desk.loading && !desk.data} />
      )}
      {/* CHANNELS (Jon, 2026-11-09): the channel page is the admin's standard channel view — same component. */}
      {tab === 'rates' && <AdminBaseRates canEdit={canEdit} />}
      {tab === 'channels' && <ChannelConnections canRun={canEdit} embedded />}
      {tab === 'copy' && <CopyAuditTab />}
      {tab === 'reviews' && <ReviewsTab />}
      {/* GUIDEBOOKS (Jon, 2026-11-06): approve them one by one, property by property, without opening each. */}
      {tab === 'guidebooks' && <GuidebookWalk />}
    </div>
  )
}

// ── DESK ────────────────────────────────────────────────────────────────────────────────────────
// SIGNAL (Jon, 2026-11-20): the desk opens on the listings that STOPPED SELLING on a channel, because
// each one is lost bookings today; the ones that were booking there come first. Then the per-channel
// picture (where "not connected" is the standing gap, in plain text), then the rest of the work, and
// only then the twelve counts. The order used to be: counts, one long list, channels.
function DeskTab({ today, work, rows, counts, strip, offline, projects, projectsLoading, loading, blockedState, onTile, onChannels, channelCheckedAt, onExemptFee, expedia, fees, onLearn }: {
  today: string; work: WorkItem[]; rows: AdminRow[]; counts: Record<TileKey, number>; strip: ReturnType<typeof channelCounts>; offline: AdminRow[]
  projects: any[]; projectsLoading: boolean; loading: boolean; blockedState: 'ok' | 'loading' | 'error'; onTile: (k: TileKey) => void; onChannels: () => void; channelCheckedAt: string | null; onExemptFee?: (id: string, on?: boolean) => Promise<void>; expedia?: XStudy | null; fees?: FStudy | null; onLearn?: (body: { key: string; verdict?: Verdict | null; note?: string; fixed?: boolean }) => Promise<boolean>
}) {
  // EXPEDIA (Jon, 2026-12-01): the buildings where Expedia bookings jumped, or carry a promotion, this week.
  const expLines = useMemo(() => (expedia?.buildings || []).filter(b => b.jump || b.onPromo > 0), [expedia])
  const [exempting, setExempting] = useState('')
  const noFee = useMemo(() => { const byId = new Map(rows.map(r => [r.id, r])); return work.filter(w => w.kind === 'fee').map(w => ({ w, r: byId.get(w.listingId) })) }, [work, rows])
  // Marked "not needed" and still without a fee: named under the list, so a wrong click can be undone.
  const feeExcused = useMemo(() => rows.filter(r => r.active && r.feeExempt && !(Number(r.cleaningFee) > 0)), [rows])
  const setExempt = async (id: string, on: boolean) => { if (!onExemptFee) return; setExempting(id); try { await onExemptFee(id, on) } finally { setExempting('') } }
  const [all, setAll] = useState(false)
  const [allStopped, setAllStopped] = useState(false)
  // STOPPED SELLING, ranked by what is being lost: bookings that channel sent this listing in the last
  // 90 days, then the building's tier (High first), then how recently it last booked there.
  const stopped = useMemo(() => {
    const byId = new Map(rows.map(r => [r.id, r]))
    return work.filter(isStopped).map(w => {
      const r = byId.get(w.listingId)
      const cell = r && w.channel ? r.channels[w.channel] : undefined
      return { w, cell, tier: r?.tier, url: (cell && cell.url) || (r && w.channel ? (r.links || {})[w.channel] : '') || '' }
    // SIGNAL (Jon, 2026-11-20: "delineate a low-income property versus a high-income property"): still
    // most bookings lost first; where two lost the same, the High-income building comes first.
    }).sort((a, b) => ((b.cell?.bookings90d || 0) - (a.cell?.bookings90d || 0))
      || tierRank(a.tier) - tierRank(b.tier)
      || String(b.cell?.lastBookingAt || '').localeCompare(String(a.cell?.lastBookingAt || ''))
      || a.w.building.localeCompare(b.w.building) || a.w.name.localeCompare(b.w.name, undefined, { numeric: true }))
  }, [work, rows])
  // Airbnb has its own section at the top (priority 1); this list is the other channels.
  // High-income buildings' gaps are priority 2 above, so this is the rest of the book.
  const stoppedOther = useMemo(() => stopped.filter(x => x.w.channel !== 'airbnb2' && x.tier !== 'high'), [stopped])
  const stoppedShown = allStopped ? stoppedOther : stoppedOther.slice(0, 30)
  // The rest of the work. "Not connected" lines are not in it: a channel that was never set up is a
  // standing gap the Channels section counts, not forty amber lines ahead of a review reply.
  const rest = useMemo(() => work.filter(w => !isStopped(w) && !isChannelGap(w) && w.kind !== 'fee'), [work])
  const shown = all ? rest : rest.slice(0, 25)
  const nSev = (sv: Severity) => rest.filter(w => w.severity === sv).length
  // TOP ISSUES (Jon, 2026-12-02: "we should have a desk page with top issues, that would be listings
  // off Airbnb in particular, and other OTAs are important but less important, fees not being
  // allocated or accounted for, promotions, etc."). One ranked list at the head of the desk, in his
  // order, each line opening the section or the list that holds the detail. Nothing is counted here
  // that is not counted below: these are the same numbers, put in order of what costs most.
  const top = useMemo(() => {
    const out: { key: string; tone: 'rose' | 'amber'; name: string; meta: string; n: string; go: { section?: string; tile?: TileKey } }[] = []
    const names = (xs: string[], max = 3) => xs.slice(0, max).join(', ') + (xs.length > max ? ' and ' + (xs.length - max) + ' more' : '')
    if (noFee.length) out.push({ key: 'nofee', tone: 'rose', name: 'Listings with no cleaning fee', meta: names(noFee.map(x => x.w.name)) + ' · every booking made meanwhile loses the fee', n: String(noFee.length), go: { section: 'No cleaning fee' } })
    if (fees && fees.counts.fee) out.push({ key: 'fee', tone: 'rose', name: 'Cleaning fee undercharged on bookings', meta: names(fees.groups.filter(g => g.kind === 'fee').map(g => g.building + ' on ' + g.channel + ' (' + g.n + ')')) + ' · last ' + FEE_DAYS + ' days', n: usd(Math.round(fees.short)) + ' short', go: { section: 'Booking audit' } })
    // What we net against what we push (Jon, 2026-12-02): first the channels whose markup does not cover their fee, then the bookings that fell well under even that.
    const under = fees ? fees.channels.filter(c => c.net != null && c.net < 0.995 && c.netGap > 0) : []
    if (under.length) out.push({ key: 'netchan', tone: 'rose', name: 'Channels netting under what we push', meta: under.map(c => c.channel + ' nets ' + (Math.round((c.net as number) * 1000) / 10) + '% (' + usd(Math.round(c.netGap)) + ' under in ' + FEE_DAYS + ' days)').join(' · '), n: usd(Math.round(under.reduce((a, c) => a + c.netGap, 0))) + ' under', go: { section: 'Booking audit' } })
    if (fees && fees.counts.net) out.push({ key: 'net', tone: 'rose', name: 'Bookings netting well under what we pushed', meta: names(fees.groups.filter(g => g.kind === 'net').map(g => g.building + ' on ' + g.channel + ' (' + g.n + ')')), n: String(fees.counts.net), go: { section: 'Booking audit' } })
    if (fees && fees.counts.tax) out.push({ key: 'tax', tone: 'rose', name: 'Bookings with no tax or low tax', meta: names(fees.groups.filter(g => g.kind === 'tax').map(g => g.building + ' on ' + g.channel + ' (' + g.n + ')')), n: String(fees.counts.tax), go: { section: 'Booking audit' } })
    const expPromo = expLines.reduce((a, b) => a + (b.onPromo || 0), 0)
    const bigPromo = fees ? fees.counts.promo : 0
    if (expPromo || bigPromo) out.push({ key: 'promo', tone: 'amber', name: 'Promotions on bookings', meta: [expPromo ? expPromo + ' Expedia bookings this week on ' + names((expedia?.promos || []).filter(p => p.week > 0).map(p => p.name), 2) : '', bigPromo ? bigPromo + ' with 20% or more off' : '', fees && fees.promos.length ? 'in ' + FEE_DAYS + ' days: ' + fees.promos.slice(0, 3).map(promoText).join(', ') : ''].filter(Boolean).join(' · '), n: String(expPromo + bigPromo), go: { section: expPromo ? 'Expedia promotions' : 'Booking audit' } })
    if (fees && fees.counts.rate) out.push({ key: 'rate', tone: 'amber', name: 'Bookings at under half the usual rate', meta: names(fees.groups.filter(g => g.kind === 'rate').map(g => g.building + ' on ' + g.channel + ' (' + g.n + ')')), n: String(fees.counts.rate), go: { section: 'Booking audit' } })
    if (fees && fees.counts.revfee) out.push({ key: 'revfee', tone: 'amber', name: 'Bookings with no Revenue Fee', meta: names(fees.groups.filter(g => g.kind === 'revfee').map(g => g.building + ' on ' + g.channel + ' (' + g.n + ')')), n: String(fees.counts.revfee), go: { section: 'Booking audit' } })
    return out
  }, [noFee, fees, expLines, expedia])
  const [more, setMore] = useState(false)
  const offAir = useMemo(() => offAirbnbRows(rows), [rows])
  const topGaps = useMemo(() => topBuildingGaps(rows), [rows])
  const fresh = useMemo(() => newBuildings(rows, today), [rows, today])
  const [allOffAir, setAllOffAir] = useState(false)
  const goTo = (go: { section?: string; tile?: TileKey }) => {
    if (go.tile) { onTile(go.tile); return }
    const h = Array.from(document.querySelectorAll('h2')).find(el => (el.textContent || '').trim().toLowerCase().startsWith(String(go.section).toLowerCase()))
    if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <div className="space-y-5">
      {/* THE THREE PRIORITIES (Jon, 2026-12-18: "being off Airbnb is the most important, and our best,
          highest profitable buildings should be on all OTAs, and all new buildings should be managed as
          well"). The desk opens on these three, in his order; each card jumps to its list below. The
          rules are lib/admin-desk-shared offAirbnbRows / topBuildingGaps / newBuildings (tested). */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <PriorityCard n={1} label="Off Airbnb" value={loading ? null : offAir.length} tone={offAir.length ? 'rose' : 'ok'}
          sub={offAir.length ? (offAir.reduce((a, r) => a + r.channels.airbnb2.bookings90d, 0) || 'no') + ' Airbnb bookings in the last 90 days on these' : 'every active listing is selling on Airbnb'}
          onClick={() => goTo({ section: '1 · Off Airbnb' })} />
        <PriorityCard n={2} label="Top buildings missing a channel" value={loading ? null : topGaps.reduce((a, b) => a + b.gaps.length, 0)} tone={topGaps.length ? 'amber' : 'ok'}
          sub={topGaps.length ? topGaps.length + ' High-income building' + (topGaps.length === 1 ? '' : 's') + ' not on every OTA' : 'every High-income unit is on Airbnb, Booking.com, Vrbo and Expedia'}
          onClick={() => goTo({ section: '2 · Top buildings' })} />
        <PriorityCard n={3} label="New buildings to finish" value={loading ? null : fresh.reduce((a, b) => a + b.units.length - b.ready, 0)} tone={fresh.length ? 'amber' : 'ok'}
          sub={fresh.length ? 'units in ' + fresh.length + ' building' + (fresh.length === 1 ? '' : 's') + ' added in the last ' + RULES.newListingDays + ' days, not ready yet' : 'every unit added in the last ' + RULES.newListingDays + ' days is set up'}
          onClick={() => goTo({ section: '3 · New buildings' })} />
      </div>

      {/* 1 · OFF AIRBNB */}
      <LeanSection title="1 · Off Airbnb" n={loading ? undefined : offAir.length} tone={offAir.length ? 'rose' : undefined}
        right={offAir.length ? <span className="text-[11px] text-muted">most Airbnb bookings lost first</span> : undefined}>
        {loading ? <LeanEmpty>Reading the portfolio…</LeanEmpty> : offAir.length === 0 ? <LeanEmpty>Every active listing is selling on Airbnb.</LeanEmpty> : (
          <LeanList>
            {(allOffAir ? offAir : offAir.slice(0, 20)).map(r => {
              const c = r.channels.airbnb2
              const url = c.url || (r.links || {}).airbnb2 || ''
              return (
                <LeanRow key={'air:' + r.id} tint="rose"
                  lead={<Link href={'/admin?tab=channels&listing=' + encodeURIComponent(r.id) + '&problems=1'} className={btn} title="Open this listing on the Channels tab">Fix</Link>}
                  name={r.name} meta={<>{r.building} · Airbnb {VERDICT_LABEL[c.verdict].toLowerCase()}{c.since ? ' since ' + shortDay(c.since) : ''}</>}
                  tags={<>
                    {r.tier === 'high' ? <Tag tone="emerald" title="High-income building: $150 a night or more over the last 12 months, or flagged">Top building</Tag> : null}
                    <Tag tone={c.bookings90d ? 'rose' : 'slate'} title={'Bookings Airbnb sent this listing in the last 90 days' + (c.lastBookingAt ? ' · last one ' + String(c.lastBookingAt).slice(0, 10) : ' · none in 12 months')}>{c.bookings90d ? c.bookings90d + ' booked in 90d' : c.lastBookingAt ? 'last booked ' + shortDay(c.lastBookingAt) : 'never booked there'}</Tag>
                  </>}
                  actions={<>
                    {url ? <IconBtn title="Open the Airbnb page" href={url}><ExternalLink size={14} /></IconBtn> : null}
                    <IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(r.id)}><Home size={14} /></IconBtn>
                  </>} />
              )
            })}
            {offAir.length > 20 && !allOffAir && <li className="px-4 py-2 text-center"><button onClick={() => setAllOffAir(true)} className="text-[12.5px] font-semibold text-muted hover:text-ink">Show all {offAir.length}</button></li>}
          </LeanList>
        )}
      </LeanSection>

      {/* 2 · TOP BUILDINGS ON EVERY CHANNEL */}
      <LeanSection title="2 · Top buildings on every channel" n={loading ? undefined : topGaps.length}
        right={<span className="text-[11px] text-muted">High-income buildings · units not selling on Booking.com, Vrbo or Expedia (or Airbnb never set up)</span>}>
        {loading ? <LeanEmpty>Reading the portfolio…</LeanEmpty> : topGaps.length === 0 ? <LeanEmpty>Every High-income unit is on every channel.</LeanEmpty> : (
          <LeanList>
            {topGaps.map(b => (
              <LeanRow key={'top:' + b.building} tint="amber"
                lead={<Link href={'/admin?tab=channels&channel=' + encodeURIComponent(b.byChannel[0].channel) + '&problems=1'} className={btn} title={'Open ' + channelLabel(b.byChannel[0].channel) + ' on the Channels tab'}>List</Link>}
                name={b.building} meta={<>{b.units} unit{b.units === 1 ? '' : 's'} · {b.gaps.length} channel{b.gaps.length === 1 ? '' : 's'} to add</>}
                tags={<>{b.byChannel.map(x => <Tag key={x.channel} tone="amber" title={x.n + ' of ' + b.units + ' units are not selling on ' + channelLabel(x.channel)}>{channelLabel(x.channel)} {x.n}</Tag>)}</>}
                actions={b.slug ? <IconBtn title="Open the building page" href={'/buildings/' + b.slug}><Home size={14} /></IconBtn> : undefined}>
                <ul className="space-y-0.5 text-[12.5px]">
                  {Array.from(new Set(b.gaps.map(g => g.listingId))).map(id => {
                    const gs = b.gaps.filter(g => g.listingId === id)
                    return (
                      <li key={id} className="flex flex-wrap items-baseline gap-x-2">
                        <Link href={'/admin?tab=channels&listing=' + encodeURIComponent(id)} className="font-semibold text-ink hover:underline">{gs[0].name}</Link>
                        <span className="text-muted">{gs.map(g => channelLabel(g.channel) + (g.verdict === 'missing' ? ' (never set up)' : ' (' + VERDICT_LABEL[g.verdict].toLowerCase() + ')')).join(' · ')}</span>
                      </li>
                    )
                  })}
                </ul>
                <p className="text-[11.5px] text-muted">Kept off a channel on purpose? Tick it off on the Channels tab and it leaves this list.</p>
              </LeanRow>
            ))}
          </LeanList>
        )}
      </LeanSection>

      {/* 3 · NEW BUILDINGS */}
      <LeanSection title="3 · New buildings" n={loading ? undefined : fresh.length}
        right={<span className="text-[11px] text-muted">units added in the last {RULES.newListingDays} days · every channel, cleaning fee, optimized, {RULES.minPhotos}+ captioned photos</span>}>
        {loading ? <LeanEmpty>Reading the portfolio…</LeanEmpty> : fresh.length === 0 ? <LeanEmpty>Every unit added in the last {RULES.newListingDays} days is fully set up.</LeanEmpty> : (
          <LeanList>
            {fresh.map(b => (
              <LeanRow key={'new:' + b.building} tint="amber"
                name={b.building} meta={<>{b.newBuilding ? 'new building' : 'new units'} · since {shortDay(b.since)} · {b.ready}/{b.units.length} ready</>}
                tags={<>
                  <Tag tone={b.stepsDone / Math.max(1, b.stepsAll) >= 0.8 ? 'emerald' : 'amber'} title={b.stepsDone + ' of ' + b.stepsAll + ' setup steps done across its new units'}>{Math.round(100 * b.stepsDone / Math.max(1, b.stepsAll))}% set up</Tag>
                  {(() => { const n: Record<string, number> = {}; for (const u of b.units) for (const m of u.missing) n[m.label] = (n[m.label] || 0) + 1; return Object.entries(n).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => <Tag key={k} title={v + ' unit' + (v === 1 ? '' : 's') + ' still need this'}>{k.replace(/^On /, '')} {v}</Tag>) })()}
                </>}
                actions={b.slug ? <IconBtn title="Open the building page" href={'/buildings/' + b.slug}><Home size={14} /></IconBtn> : undefined}>
                <ul className="space-y-0.5 text-[12.5px]">
                  {b.units.map(u => (
                    <li key={u.row.id} className="flex flex-wrap items-baseline gap-x-2">
                      <Link href={'/listings/' + encodeURIComponent(u.row.id)} className="font-semibold text-ink hover:underline">{u.row.name}</Link>
                      {u.missing.length ? <span className="text-amber-800">needs {u.missing.map(m => m.label.replace(/^On /, '').replace(/^\d+\+ captioned photos$/, 'photos')).join(' · ')}</span> : <span className="text-emerald-700">ready</span>}
                    </li>
                  ))}
                </ul>
              </LeanRow>
            ))}
          </LeanList>
        )}
      </LeanSection>

      {/* Only worth a summary when there is more than one kind of leak; one kind is the section below. */}
      {!loading && top.length > 1 && (
        <LeanSection title="Money leaks" n={top.length} tone="rose" right={<span className="text-[11px] text-muted">most costly first · click one to open it</span>}>
          <LeanList>
            {top.map((t, i) => (
              <LeanRow key={'top:' + t.key} tint={t.tone}
                lead={<span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold tabular-nums text-ink">{i + 1}</span>}
                name={<button onClick={() => goTo(t.go)} className="text-left font-semibold hover:underline">{t.name}</button>} meta={t.meta}
                tags={<Tag tone={t.tone}>{t.n}</Tag>} />
            ))}
          </LeanList>
        </LeanSection>
      )}
      {/* NO CLEANING FEE (Jon, 2026-11-24: "catch properties without a cleaning fee. That should be red
          urgent"). First on the desk, and only there when a listing has none: every booking made while
          the fee is empty loses it. Eve names the same listings in the leadership room. */}
      {!loading && (noFee.length > 0 || feeExcused.length > 0) && (
        <LeanSection title="No cleaning fee" n={noFee.length} tone={noFee.length ? 'rose' : undefined} right={<span className="text-[11px] text-muted">guests are charged nothing for the clean</span>}>
          {noFee.length > 0 && <LeanList>
            {noFee.map(({ w, r }) => (
              <LeanRow key={'fee:' + w.listingId} tint="rose"
                lead={<Link href={w.href} className={btn} title={w.why}>{w.verb}</Link>}
                name={w.name} meta={<>{w.building}{r && r.listed === false ? ' · not listed yet' : ''}</>}
                tags={<Tag tone="roseSolid" title={w.why}>Urgent</Tag>}
                actions={<>
                  {onExemptFee ? <button className={ghost} disabled={!!exempting} title="This listing has no cleaning fee on purpose: take it off this list and out of Eve's Slack message" onClick={() => setExempt(w.listingId, true)}>{exempting === w.listingId ? 'Saving…' : 'Not needed'}</button> : null}
                  <IconBtn title="Open the listing in Guesty (Pricing holds the cleaning fee)" href={'https://app.guesty.com/properties/' + encodeURIComponent(w.listingId)}><ExternalLink size={14} /></IconBtn>
                  <IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(w.listingId)}><Home size={14} /></IconBtn>
                </>}>
                <p className="text-[12.5px] text-ink/85">{w.why}.</p>
              </LeanRow>
            ))}
          </LeanList>}
          {feeExcused.length > 0 && (
            <p className="mt-1.5 px-1 text-[11.5px] text-muted">No fee on purpose: {feeExcused.map((r, i) => (
              <span key={r.id}>{i ? ' · ' : ''}{r.name}{onExemptFee ? <> <button className="font-semibold text-ink hover:underline disabled:opacity-50" disabled={!!exempting} title="Put this listing back on the red list" onClick={() => setExempt(r.id, false)}>undo</button></> : null}</span>
            ))}</p>
          )}
        </LeanSection>
      )}

      {/* STOPPED ON OTHER CHANNELS — Booking.com, Vrbo, Expedia (Airbnb is priority 1 above). */}
      {!loading && stoppedOther.length > 0 && (
      <LeanSection title="Stopped on Booking.com, Vrbo, Expedia" n={stoppedOther.length} tone="rose"
        right={<span className="text-[11px] text-muted">other buildings · most bookings lost first</span>}>
        {(
          <LeanList>
            {stoppedShown.map(({ w, cell, url, tier }) => (
              <LeanRow key={w.listingId + ':' + (w.channel || '')}
                lead={<Link href={here(w.href)} className={btn} title={w.why}>{w.verb}</Link>}
                name={w.name} meta={<>{w.building ? w.building + ' · ' : ''}{w.title}{cell?.since ? ' · since ' + shortDay(cell.since) : ''}</>}
                tags={cell ? <>{tier === 'high' ? <Tag title="High-income building: $150 a night or more over the last 12 months, or flagged">High</Tag> : null}<Tag title={'Bookings ' + channelLabel(w.channel || '') + ' sent this listing in the last 90 days' + (cell.lastBookingAt ? ' · last one ' + String(cell.lastBookingAt).slice(0, 10) : ' · none in 12 months')}>{cell.bookings90d ? cell.bookings90d + ' booked in 90d' : cell.lastBookingAt ? 'last booked ' + shortDay(cell.lastBookingAt) : 'never booked there'}</Tag></> : tier === 'high' ? <Tag title="High-income building: $150 a night or more over the last 12 months, or flagged">High</Tag> : undefined}
                actions={<>
                  {url ? <IconBtn title={'Open the ' + channelLabel(w.channel || '') + ' page'} href={url}><ExternalLink size={14} /></IconBtn> : null}
                  <IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(w.listingId)}><Home size={14} /></IconBtn>
                </>}>
                <p className="text-[12.5px] text-ink/85">{w.why}</p>
              </LeanRow>
            ))}
            {stoppedOther.length > stoppedShown.length && <li className="px-4 py-2 text-center"><button onClick={() => setAllStopped(true)} className="text-[12.5px] font-semibold text-muted hover:text-ink">Show all {stoppedOther.length}</button></li>}
          </LeanList>
        )}
      </LeanSection>
      )}

      {/* THE BOOKING AUDIT (Jon, 2026-12-02: "an auditor that checks this daily and looks for issues,
          flags them … promotions, low rates, missing fees, taxes"). Each booking made in the last 30
          days with a low cleaning fee, no tax, a low rate, a large promotion or no Revenue Fee. Only
          drawn when there is one. The same list goes to the leadership room and into the morning
          email (lib/fee-watch). */}
      {fees && fees.flags.length > 0 && (
        <LeanSection title="Booking audit" n={fees.groups.length}
          right={<span className="text-[11px] text-muted">{headline2(fees)} · {fees.looked.toLocaleString()} bookings made {shortDay(fees.from)} to {shortDay(fees.to)}</span>}>
          {/* ONE LIST, BIGGEST FIRST (Jon, 2026-12-03: "needs to be easier to read … actionable steps …
              organized by importance or impact"): each line says where and what is wrong, what it costs,
              and the step that fixes it. Open a line for its bookings and to teach the audit. */}
          <LeanList>
            {actions(fees).map((g, i) => {
              const k = g.kind, hot = k === 'fee' || k === 'tax' || k === 'net', done = settled(g)
              return (
                <LeanRow key={g.key} tint={done ? undefined : hot ? 'rose' : 'amber'}
                  lead={<span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold tabular-nums text-ink">{i + 1}</span>}
                  name={lineTitle(g)}
                  meta={<><span className={done ? 'text-emerald-700' : 'text-ink'}>{actionText(g)}</span></>}
                  tags={<>
                    {g.fix ? <Tag tone={g.fix.state === 'reopened' ? 'rose' : 'emerald'} title={fixText(g)}>{g.fix.state === 'reopened' ? 'back after fix' : g.fix.state === 'verified' ? 'fix verified' : g.fix.state === 'waiting' ? 'fix: ' + g.fix.clean + ' of 3 clean' : 'looks fixed'}</Tag> : null}
                    {g.verdict ? <Tag title={(g.by ? g.by + ': ' : '') + (g.note || 'no note')}>{VERDICT_NAME[g.verdict]}</Tag> : null}
                    <Tag tone={done ? undefined : hot ? 'rose' : 'amber'} title={KIND_NAME[k] + ': ' + KIND_WHY[k]}>{impactText(g)}</Tag>
                  </>}>
                  {onLearn && <AuditLearn g={g} onLearn={onLearn} />}
                  <ul className="space-y-1 px-1 py-1 text-[12px]">
                    {fees.flags.filter(f => f.kind + '|' + f.building + '|' + f.channel === g.key).map(f => (
                      <li key={f.id} className="flex flex-wrap items-baseline gap-x-2">
                        <a href={'https://app.guesty.com/reservations/' + f.resId + '/summary'} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">{f.name}</a>
                        <span className="text-muted">{f.code ? f.code + ' · ' : ''}booked {shortDay(f.day)} · arrives {shortDay(f.checkIn)} · {f.nights} {f.nights === 1 ? 'night' : 'nights'}</span>
                        <span className={'ml-auto tabular-nums ' + (hot ? 'text-rose-700' : 'text-amber-700')}>{f.detail}</span>
                      </li>
                    ))}
                  </ul>
                </LeanRow>
              )
            })}
          </LeanList>
          {standing(fees).length > 0 && (
            <div className="my-2">
              <p className="px-1 pb-1 pt-1.5 text-[12px] font-semibold text-ink" title="A channel whose markup does not cover its fee is under on every booking: one setting to change, not a list of bookings.">Every booking, not just these</p>
              <LeanList>{standing(fees).map(c => <LeanRow key={'st:' + c.channel} tint="rose" name={c.channel} meta={standingText(c)} tags={<Tag tone="rose">{usd(Math.round(c.netGap))} under</Tag>} />)}</LeanList>
            </div>
          )}
          {fees.muted.length > 0 && (
            <div className="mb-2">
              <p className="px-1 pb-1 pt-1.5 text-[12px] font-semibold text-ink" title="Lines the team marked Expected or False alarm. They are off the Slack message and the email, and Eve was taught the reason.">Learned ({fees.muted.length} set aside, {fees.mutedFlags} {fees.mutedFlags === 1 ? 'flag' : 'flags'})</p>
              <LeanList>
                {fees.muted.map(g => (
                  <LeanRow key={'m:' + g.key} name={g.building + ' · ' + g.channel} meta={<>{KIND_NAME[g.kind]} · {groupText(g)}{g.note ? ' · ' + g.note : ''}{g.by ? ' · ' + g.by.split('@')[0] : ''}</>}
                    tags={<Tag>{g.verdict ? VERDICT_NAME[g.verdict] : ''}</Tag>}
                    actions={onLearn ? <button onClick={() => { void onLearn({ key: g.key, verdict: null }) }} className="text-[11.5px] font-semibold text-muted hover:text-ink">Undo</button> : undefined} />
                ))}
              </LeanList>
            </div>
          )}
          {fees.channels.length > 0 && (
            <div className="mb-2">
              <p className="px-1 pb-1 pt-1.5 text-[12px] font-semibold text-ink" title="Read off the same bookings on every run: what each channel actually does with the cleaning fee, the tax and the Revenue Fee.">How each channel is behaving</p>
              <LeanList>
                {fees.channels.map(c => <LeanRow key={'c:' + c.channel} name={c.channel} meta={c.says.join(' ')} tags={<Tag>{c.n} bookings</Tag>} />)}
              </LeanList>
            </div>
          )}
          {fees.promos.length > 0 && <p className="mt-1.5 px-1 text-[11.5px] text-muted">Promotions on these bookings: {fees.promos.slice(0, 10).map(promoText).join(' · ')}</p>}
          <p className="mt-1.5 px-1 text-[11.5px] text-muted">Bookings from the last {FEE_DAYS} days; owner stays and manual bookings are not checked. Hover a dollar tag for its rule.{fees.notes.length ? ' ' + fees.notes.join(' ') : ''}</p>
        </LeanSection>
      )}

      {/* EXPEDIA PROMOTIONS (Jon, 2026-12-01: "see if there's any influx in reservations and see if
          there's a promotion attached to it; if so, flag it"). Only drawn when the morning's Expedia
          watch found a promotion on this week's bookings or a building well above its typical week.
          The same lines go to the leadership room (lib/expedia-watch). */}
      {expedia && expLines.length > 0 && (
        <LeanSection title="Expedia promotions" n={expLines.length}
          right={<span className="text-[11px] text-muted">{expedia.week} bookings made {shortDay(expedia.from)} to {shortDay(expedia.to)} · a typical week is {expedia.typical}</span>}>
          <LeanList>
            {expLines.map(b => (
              <LeanRow key={'exp:' + b.building} name={b.building}
                meta={<>{b.week} booked · typical week {b.typical}{b.expNight != null && b.airNight != null ? ' · $' + b.expNight + ' a night, $' + b.airNight + ' on Airbnb' : ''}</>}
                tags={<>
                  {b.promos.map(p => <Tag key={p.name} tone="amber" title={p.count + ' of the ' + b.looked + ' bookings read this week carry this Expedia promotion. It is set in Expedia Partner Central, not in Guesty.'}>{p.name} · {p.count}</Tag>)}
                  {b.jump ? <Tag title={'Twice a typical week or more: ' + b.week + ' against ' + b.typical}>jump</Tag> : null}
                </>} />
            ))}
          </LeanList>
          {expedia.promos.some(p => p.week === 0) && <p className="mt-1.5 px-1 text-[11.5px] text-muted">Earlier: {expedia.promos.filter(p => p.week === 0).map(p => p.name + ' (' + p.total + (p.total === 1 ? ' booking, ' : ' bookings, ') + shortDay(p.first) + (p.last !== p.first ? ' to ' + shortDay(p.last) : '') + ')').join(' · ')}</p>}
        </LeanSection>
      )}

      {/* EVERYTHING ELSE (Jon, 2026-12-18: "easier to manage what's important and what's not"): the
          standing work — reviews, optimizing, photos, the per-channel picture, the counts, projects and
          offline listings — folded under one button, so the page above is only what costs money. */}
      <button onClick={() => setMore(m => !m)} className="w-full rounded-2xl border border-line bg-white px-4 py-2.5 text-left text-[13px] font-semibold text-ink hover:border-ink/30 flex items-center gap-2">
        {more ? 'Hide' : 'Show'} everything else
        <span className="text-[12px] font-medium text-muted">{loading ? '' : [nSev('high') ? nSev('high') + ' to do now' : '', rest.length + ' smaller jobs (reviews, optimizing, photos)', 'channels, counts, projects, offline'].filter(Boolean).join(' · ')}</span>
        <span className="ml-auto text-muted">{more ? '▲' : '▼'}</span>
      </button>
      {more && <>
      {/* BY CHANNEL — "not connected" is the standing gap: counted here, in plain text. */}
      <LeanSection title="By channel" right={<button onClick={onChannels} className="text-[11.5px] font-semibold text-muted hover:text-ink">Open Channels →</button>}>
        <LeanList>
          {strip.map(c => (
            <LeanRow key={c.key} name={c.label} meta={<>{c.live + c.stale} live{c.stale ? ` (${c.stale} quiet)` : ''} of {c.live + c.stale + c.delisted + c.suspended + c.failed + c.disconnected + c.missing + c.unknown} active listings</>}
              // SIGNAL (Jon, 2026-11-20: "the most important things that need to be completed vs busy work"):
              // red only on the four channels that carry the bookings; a minor channel (Google here) is plain.
              tags={<>
                {c.delisted > 0 && <Tag tone={isMajorChannel(c.key) ? 'rose' : 'slate'} title="Guesty says connected, but the channel's own page for the listing is gone">{c.delisted} page removed</Tag>}
                {c.suspended > 0 && <Tag tone={isMajorChannel(c.key) ? 'rose' : 'slate'} title="Listed but not for sale — the channel's own verdict">{c.suspended} suspended</Tag>}
                {c.failed > 0 && <Tag tone={isMajorChannel(c.key) ? 'rose' : 'slate'} title="Guesty reports the sync FAILED">{c.failed} failed</Tag>}
                {c.disconnected > 0 && <Tag tone={isMajorChannel(c.key) ? 'rose' : 'slate'} title="The channel says DISCONNECTED">{c.disconnected} disconnected</Tag>}
                {c.missing > 0 && <Tag title="Never set up on this channel — a standing gap, not something that broke">{c.missing} never connected</Tag>}
                {c.unknown > 0 && <Tag tone="amber" title="A status this app has not seen before — shown, never assumed fine">{c.unknown} unknown</Tag>}
              </>}
              actions={<IconBtn title={'Open ' + c.label + ' on the Channels tab'} href={'/admin?tab=channels&channel=' + encodeURIComponent(c.key) + '&problems=1'}><ExternalLink size={14} /></IconBtn>} />
          ))}
        </LeanList>
        {channelCheckedAt && <p className="mt-1 px-1 text-[11px] text-muted">Channels last checked {agoText(channelCheckedAt)}.</p>}
      </LeanSection>

      {/* DO NOW — everything that is not a channel */}
      <LeanSection title="Do now" n={loading ? undefined : nSev('high')} tone={nSev('high') ? 'rose' : undefined}
        right={<span className="text-[11px] text-muted">{[nSev('medium') ? nSev('medium') + ' this week' : '', nSev('low') ? nSev('low') + ' when you can' : '', 'worst first'].filter(Boolean).join(' · ')}</span>}>
        {loading ? <LeanEmpty>Reading the portfolio…</LeanEmpty> : rest.length === 0 ? <LeanEmpty>Nothing else needs an administrator right now.</LeanEmpty> : (
          <LeanList>
            {shown.map((w, i) => {
              const I = KIND_ICON[w.kind]
              return (
                <LeanRow key={w.kind + ':' + w.listingId + ':' + (w.channel || '') + ':' + i}
                  lead={<Link href={here(w.href)} className={btn} title={w.why}>{w.verb}</Link>}
                  name={w.name} meta={<>{w.building ? w.building + ' · ' : ''}{w.title}</>}
                  tags={<><Tag tone={SEV_TONE[w.severity]} title={w.why}>{SEV_WORD[w.severity]}</Tag><Tag title={KIND_HINT[w.kind]}><I size={11} className="inline -mt-0.5 mr-1" />{KIND_WORD[w.kind]}</Tag></>}
                  actions={w.listingId ? <IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(w.listingId)}><Home size={14} /></IconBtn> : undefined}>
                  {w.steps && w.steps.length ? (
                    <ol className="list-decimal pl-5 space-y-0.5 text-[12.5px] text-ink/85">{w.steps.map((st, j) => <li key={j}>{st}</li>)}</ol>
                  ) : <p className="text-[12.5px] text-ink/85">{w.why}</p>}
                </LeanRow>
              )
            })}
            {rest.length > shown.length && <li className="px-4 py-2 text-center"><button onClick={() => setAll(true)} className="text-[12.5px] font-semibold text-muted hover:text-ink">Show all {rest.length}</button></li>}
          </LeanList>
        )}
      </LeanSection>

      {/* THE NUMBERS — each one is the filter its click applies on the Listings tab. Colour only where
          a person has to act (stopped selling, replies, low reviews); the rest are plain counts. */}
      <LeanSection title="All counts" right={<span className="text-[11px] text-muted">click one to see those listings</span>}>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-1.5">
          {TILES.map(t => {
            const n = counts[t.key]
            const pending = loading || (t.key === 'blocked' && blockedState !== 'ok')
            const tone = n === 0 ? 'text-muted/60' : (t.key === 'notForSale' || t.key === 'noCleaningFee') ? 'text-rose-700' : (t.key === 'replyOwed' || t.key === 'lowReviews') ? 'text-amber-800' : 'text-ink'
            return (
              <button key={t.key} onClick={() => onTile(t.key)} title={t.hint + (t.key === 'blocked' && blockedState !== 'ok' ? (blockedState === 'error' ? ' — the calendar could not be read' : ' — reading the calendar…') : '') + ' — click to see these listings'}
                className="text-left rounded-xl border border-line bg-white px-2.5 py-2 min-w-0 hover:border-ink/30 transition">
                <span className={'block text-[20px] leading-none font-bold tabular-nums ' + (pending ? 'text-muted/60' : tone)}>{pending ? '…' : n}</span>
                <span className="block mt-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted truncate">{TILE_LABEL[t.key] || t.label}</span>
              </button>
            )
          })}
        </div>
      </LeanSection>

      {/* ADMIN PROJECTS */}
      <LeanSection title="Admin projects" n={projects.length} right={<Link href="/projects" className="text-[11.5px] font-semibold text-muted hover:text-ink">All projects →</Link>}>
        {projectsLoading && !projects.length ? <LeanEmpty>Reading projects…</LeanEmpty> : projects.length === 0 ? <LeanEmpty>No open onboarding, offboarding or rollout project.</LeanEmpty> : (
          <LeanList>
            {projects.slice(0, 12).map((p: any) => (
              <LeanRow key={p.id} lead={<Link href={'/projects/' + encodeURIComponent(p.id)} className={ghost}>Open</Link>}
                name={p.title} meta={<>{String(p.category || '').replace(/^\w/, (c: string) => c.toUpperCase())}{p.lead ? ' · ' + String(p.lead).split('@')[0] : ''}</>}
                tags={<>
                  {p.progress && p.progress.total > 0 && <Tag title={p.progress.done + ' of ' + p.progress.total + ' ' + p.progress.basis + ' done'}>{p.progress.done}/{p.progress.total}</Tag>}
                  {p.health?.state === 'late' && <Tag tone="rose">{p.health.reason}</Tag>}
                  {p.health?.state === 'due' && <Tag tone="amber">{p.health.reason}</Tag>}
                  {p.health?.state === 'blocked' && <Tag tone="rose">Blocked</Tag>}
                </>} />
            ))}
          </LeanList>
        )}
      </LeanSection>

      {/* OFFLINE IN GUESTY */}
      <LeanSection title="Offline in Guesty" n={offline.length} right={<span className="text-[11px] text-muted">not active in Guesty — off every channel</span>}>
        {offline.length === 0 ? <LeanEmpty>Every listing in Guesty is active.</LeanEmpty> : (
          <LeanList>
            {offline.slice(0, 40).map(r => {
              const stillOn = Object.keys(r.channels).filter(k => r.channels[k].verdict === 'live')
              return (
                <LeanRow key={r.id} name={r.name} meta={r.building}
                  tags={<><Tag tone="slate" title="Guesty's own status on the listing">{r.guestyStatus}</Tag>{stillOn.length > 0 && <Tag tone="amber" title={'Integration still reads live on: ' + stillOn.map(channelLabel).join(', ')}>{stillOn.length} channel{stillOn.length === 1 ? '' : 's'} still attached</Tag>}</>}
                  actions={<><IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(r.id)}><Home size={14} /></IconBtn><IconBtn title="See its channels" href={'/admin?tab=channels&listing=' + encodeURIComponent(r.id)}><Radio size={14} /></IconBtn></>} />
              )
            })}
            {offline.length > 40 && <li className="px-4 py-2 text-[12px] text-muted text-center">and {offline.length - 40} more — the Listings tab lists them all under "Offline in Guesty"</li>}
          </LeanList>
        )}
      </LeanSection>
      </>}
    </div>
  )
}

/** One of the three priorities at the head of the desk: its number, what it counts, one line of why. */
function PriorityCard({ n, label, value, sub, tone, onClick }: { n: number; label: string; value: number | null; sub: string; tone: 'rose' | 'amber' | 'ok'; onClick: () => void }) {
  const ring = value == null ? 'border-line' : tone === 'rose' ? 'border-rose-300 bg-rose-50/50' : tone === 'amber' ? 'border-amber-300 bg-amber-50/40' : 'border-emerald-200 bg-emerald-50/30'
  const num = value == null ? 'text-muted/60' : tone === 'rose' ? 'text-rose-700' : tone === 'amber' ? 'text-amber-800' : 'text-emerald-700'
  return (
    <button onClick={onClick} className={'text-left rounded-2xl border bg-white px-3.5 py-3 hover:border-ink/40 transition ' + ring}>
      <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-muted">
        <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-ink text-white text-[10px]">{n}</span>{label}
      </span>
      <span className={'block mt-1.5 text-[28px] leading-none font-bold tabular-nums ' + num}>{value == null ? '…' : value}</span>
      <span className="block mt-1 text-[11.5px] text-muted">{sub}</span>
    </button>
  )
}

// ── LISTINGS ────────────────────────────────────────────────────────────────────────────────────
function ListingsTab({ rows, today, tile, setTile, counts, channels, loading }: {
  rows: AdminRow[]; today: string; tile: TileKey; setTile: (k: TileKey) => void; counts: Record<TileKey, number>
  channels: { key: string; label: string; major: boolean }[]; loading: boolean
}) {
  const [q, setQ] = useState('')
  const [market, setMarket] = useState('all')
  const [building, setBuilding] = useState('all')
  const [sort, setSort] = useState<'needs' | 'name' | 'score' | 'optimized'>('needs')
  const markets = useMemo(() => Array.from(new Set(rows.map(r => r.market).filter(Boolean))).sort(), [rows])
  const buildings = useMemo(() => Array.from(new Set(rows.filter(r => market === 'all' || r.market === market).map(r => r.building).filter(Boolean))).sort(), [rows, market])
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
    const out = rows.filter(r => rowInTile(r, tile, today)
      && (market === 'all' || r.market === market)
      && (building === 'all' || r.building === building)
      && (words.length === 0 || words.every(w => squash(r.name + ' ' + r.building).includes(squash(w)) || (r.name + ' ' + r.building).toLowerCase().includes(w))))
    const w = new Map(out.map(r => [r.id, rowWeight(r, today)]))
    return out.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'score' ? ((a.score ?? 101) - (b.score ?? 101))
      : sort === 'optimized' ? String(a.lastOptimized || '').localeCompare(String(b.lastOptimized || ''))
      : (w.get(b.id)! - w.get(a.id)!) || a.building.localeCompare(b.building) || a.name.localeCompare(b.name))
  }, [rows, tile, market, building, q, sort, today])

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-white p-3 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Unit or building…" className="w-56 rounded-lg border border-line bg-white pl-7 pr-2 py-1.5 text-[12.5px]" />
          </div>
          <LeanPick value={market} onPick={setMarket} options={[{ v: 'all', label: 'All markets' }, ...markets.map(m => ({ v: m, label: m }))]} />
          <span className="ml-auto flex items-center gap-1.5"><span className="text-[11px] text-muted">Sort</span>
            <LeanPick size="sm" value={sort} onPick={setSort as any} options={[{ v: 'needs', label: 'Needs most', title: 'Channel trouble, replies owed, blocks, then optimization and photos' }, { v: 'score', label: 'Lowest score' }, { v: 'optimized', label: 'Longest since optimized' }, { v: 'name', label: 'Name' }]} /></span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted mr-1">Show</span>
          <LeanPick size="sm" value={tile} onPick={setTile} options={[{ v: 'all' as TileKey, label: <>All <span className="opacity-60 tabular-nums">{counts.all}</span></>, title: 'Every listing in Guesty, active or not' }, ...TILES.map(t => ({ v: t.key, label: <>{TILE_LABEL[t.key] || t.label} <span className="opacity-60 tabular-nums">{counts[t.key]}</span></>, title: t.hint }))]} />
        </div>
        {buildings.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted mr-1">Building</span>
            <LeanPick size="sm" value={building} onPick={setBuilding} options={[{ v: 'all', label: 'All' }, ...buildings.map(b => ({ v: b, label: b }))]} />
          </div>
        )}
      </div>

      <p className="px-1 text-[11.5px] text-muted">{list.length} listing{list.length === 1 ? '' : 's'} · chips: <b>A</b> Airbnb · <b>B</b> Booking.com · <b>V</b> Vrbo · <b>E</b> Expedia · <b>G</b> Google — green live, amber not connected, red not for sale; hover any chip for the status and the last booking.</p>

      {loading ? <LeanEmpty>Reading the portfolio…</LeanEmpty> : list.length === 0 ? <LeanEmpty>No listing matches.</LeanEmpty> : (
        <LeanList>
          {list.map(r => <ListingRow key={r.id} r={r} today={today} channels={channels} />)}
        </LeanList>
      )}
    </div>
  )
}

function ListingRow({ r, today, channels }: { r: AdminRow; today: string; channels: { key: string; label: string; major: boolean }[] }) {
  const os = optimizeState(r, today)
  const pf = photoFlags(r.photos, today)
  const perf = performance(r)
  const cover = coverVerdict(r.cover)
  const items = useMemo(() => worklist([r], today), [r, today])
  const unitHref = '/listings/' + encodeURIComponent(r.id)
  return (
    <LeanRow name={r.name} meta={<>{r.building} · {r.market}</>} tint={!r.active ? undefined : noCleaningFee(r) || r.verdict === 'delisted' || r.verdict === 'suspended' || r.verdict === 'failed' || r.verdict === 'disconnected' ? 'rose' : undefined}
      tags={<>
        {!r.active && <Tag tone="slate" title={'Guesty status: ' + r.guestyStatus}>offline · {r.guestyStatus}</Tag>}
        {noCleaningFee(r) && <Tag tone="roseSolid" title="Guesty holds no cleaning fee for this listing: guests are charged nothing for the clean">no cleaning fee</Tag>}
        {r.active && r.feeExempt && !(Number(r.cleaningFee) > 0) && <Tag tone="slate" title="Marked as having no cleaning fee on purpose (Not needed on the Desk)">no cleaning fee · on purpose</Tag>}
        {r.active && channels.map(c => {
          const cell = r.channels[c.key]; if (!cell) return null
          const title = c.label + ': ' + VERDICT_LABEL[cell.verdict]
            + (cell.approval ? ' · approval ' + cell.approval : '')
            + (cell.status && cell.verdict !== 'missing' ? ' · ' + cell.status : '')
            + (cell.since ? ' · since ' + String(cell.since).slice(0, 10) : '')
            + (cell.lastBookingAt ? ' · last booking ' + String(cell.lastBookingAt).slice(0, 10) : ' · no booking in 12 months')
            + (cell.bookings90d ? ' · ' + cell.bookings90d + ' in 90d' : '')
          // Click a channel to open the live listing there, in a new tab (Jon, 2026-11-09).
          const href = cell.url || (r.links || {})[c.key] || ''
          const tag = <Tag tone={VERDICT_TONE[cell.verdict]} title={title + (href ? ' · click to open the live listing' : '')}>{CH_SHORT[c.key] || c.label}{href ? ' ↗' : ''}</Tag>
          return href ? <a key={c.key} href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="hover:opacity-80">{tag}</a> : <span key={c.key}>{tag}</span>
        })}
        {r.score != null && <Tag tone={r.score >= 80 ? 'emerald' : r.score >= RULES.lowScore ? 'slate' : 'amber'} title={'Optimize score ' + r.score + ' of 100 (title, description, photos, amenities, settings, reviews)'}>{r.score}</Tag>}
        {r.active && <Tag tone={os === 'ok' ? 'slate' : os === 'stale' ? 'slate' : 'amber'} title={r.lastOptimized ? 'Last optimized ' + String(r.lastOptimized).slice(0, 10) : 'The optimizer has never written this listing'}>{os === 'never' ? 'never optimized' : 'opt ' + agoShort(r.lastOptimized, today)}</Tag>}
        {r.active && <Tag tone={pf.length ? 'amber' : 'slate'} title={r.photos.count + ' photos · ' + r.photos.noCaption + ' without a real caption · ' + (r.photos.analyzedAt ? 'analyzed ' + String(r.photos.analyzedAt).slice(0, 10) + (r.photos.photoScore != null ? ' (quality ' + r.photos.photoScore + ')' : '') : 'never analyzed')}>{r.photos.count} photos{r.photos.noCaption ? ' · ' + r.photos.noCaption + ' no caption' : ''}{pf.indexOf('unanalyzed') >= 0 ? ' · not analyzed' : ''}</Tag>}
        {r.active && (r.reviews.count > 0 || r.reviews.owed > 0) && <Tag tone={r.reviews.owedLow ? 'rose' : r.reviews.owed ? 'amber' : 'slate'} title={r.reviews.count + ' reviews in 12 months' + (r.reviews.avg != null ? ' · average ' + r.reviews.avg : '') + ' · ' + r.reviews.owed + ' waiting for a reply · ' + r.reviews.low30 + ' low in ' + RULES.lowReviewDays + ' days' + (r.reviews.last ? ' · newest ' + r.reviews.last : '')}>{r.reviews.avg != null ? '★ ' + r.reviews.avg : 'no rating'}{r.reviews.owed ? ' · ' + r.reviews.owed + ' owed' : ''}{r.reviews.low30 ? ' · ' + r.reviews.low30 + ' low' : ''}</Tag>}
        {r.active && perf.state === 'poor' && <Tag tone="rose" title={perf.why + ' — refresh recommended: ' + (r.cover ? 'cover ' + cover.why : 'cover not analyzed')}>−{Math.round((1 - (r.perf?.revparIndex ?? 1)) * 100)}% RevPAR · refresh</Tag>}
        {r.active && perf.state === 'watch' && <Tag tone="amber" title={perf.why}>−{Math.round((1 - (r.perf?.revparIndex ?? 1)) * 100)}% RevPAR</Tag>}
        {r.active && r.cover && cover.weak && <Tag tone="amber" title={'Weak cover photo: ' + cover.why + ' — the cover decides the click in search'}>cover {cover.why}</Tag>}
        {r.blocked && !r.blocked.linked && <Tag tone="rose" title={'Out of service since ' + r.blocked.from + (r.blocked.openEnded ? ' with no end date' : ' for ' + r.blocked.nights + ' nights') + ' — ' + r.blocked.reason}>blocked{r.blocked.nights ? ' ' + r.blocked.nights + 'n' : ''}</Tag>}
        {r.blocked && r.blocked.linked && <Tag tone="slate" title="Closed by Guesty because a linked listing on the same room sold — not a fault">sibling booked</Tag>}
      </>}
      actions={<>
        <IconBtn title="Open the unit page" href={unitHref}><Home size={14} /></IconBtn>
        <IconBtn title="Photos: order, captions, analysis" href={unitHref + '#photos'}><Images size={14} /></IconBtn>
        <IconBtn title="Content: title, description, optimizer" href={unitHref + '#content'}><Wrench size={14} /></IconBtn>
        <IconBtn title="Reviews on this unit" href={unitHref + '#reviews'}><MessageSquareText size={14} /></IconBtn>
      </>}>
      {items.length ? (
        <ul className="space-y-1">
          {items.map((w, i) => <li key={i} className="text-[12.5px] text-ink/85 flex items-start gap-2"><Tag tone={SEV_TONE[w.severity]}>{SEV_WORD[w.severity]}</Tag><span><b>{w.title}</b> — {w.steps && w.steps.length ? <>{w.why.split('. ')[0]}.<ol className="list-decimal pl-5 mt-0.5 space-y-0.5">{w.steps.map((st, j) => <li key={j}>{st}</li>)}</ol></> : w.why} <Link href={here(w.href)} className="font-semibold text-ink hover:underline">{w.verb} →</Link></span></li>)}
        </ul>
      ) : <p className="text-[12.5px] text-muted">{r.active ? 'Nothing needs an administrator on this listing.' : 'Offline in Guesty — turn it back on there when it should sell again.'}</p>}
      {r.active && r.perf && <p className="text-[11.5px] text-muted">{perf.why}{r.perf.bookings90 ? ' · ' + r.perf.bookings90 + ' booking' + (r.perf.bookings90 === 1 ? '' : 's') + ' made in 90 days' : ' · no booking made in 90 days'}{r.cover ? ' · cover ' + cover.why : ' · cover not analyzed'}</p>}
      {r.active && (
        <div className="flex items-center gap-1.5 flex-wrap pt-1">
          {channels.map(c => { const cell = r.channels[c.key]; return cell && cell.url ? <a key={c.key} href={cell.url} target="_blank" rel="noopener noreferrer" className={ghost} title={'Open the live ' + c.label + ' page'}><ExternalLink size={11} /> {c.label}</a> : null })}
          <Link href={'/admin?tab=channels&listing=' + encodeURIComponent(r.id)} className={ghost}><Radio size={11} /> Channels</Link>
        </div>
      )}
    </LeanRow>
  )
}

// ── REVIEWS — the report (Jon, 2026-10-26: "a review tab, filters by date and window, stats, top
// issue, directional feedback"). Same engine as /reviews (/api/reviews/kpi), so the numbers agree. ──
type Win = '30' | '90' | '180' | '365' | 'custom'
function ReviewsTab() {
  const [win, setWin] = useState<Win>('90')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [market, setMarket] = useState('all')
  const [building, setBuilding] = useState('all')
  const [channel, setChannel] = useState('all')
  const custom = win === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)
  const qs = new URLSearchParams()
  if (custom) { qs.set('from', from); qs.set('to', to) } else qs.set('days', win === 'custom' ? '90' : win)
  if (market !== 'all') qs.set('market', market)
  if (building !== 'all') qs.set('building', building)
  if (channel !== 'all') qs.set('channel', channel)
  const k = useCachedFetch<any>('/api/reviews/kpi?' + qs.toString(), { ttl: 300_000 })
  const d = k.data && k.data.ok !== false ? k.data : null
  const h = d?.headline || {}
  const fmt = (n: any, dp = 2) => (n == null || !Number.isFinite(Number(n))) ? '—' : Number(n).toFixed(dp)
  const Delta = ({ v, pts, good = 'up' }: { v: number | null | undefined; pts?: boolean; good?: 'up' | 'down' }) => {
    if (v == null || !Number.isFinite(Number(v))) return null
    const n = Number(v); if (Math.abs(n) < 0.005) return <span className="inline-flex items-center text-[11px] text-muted"><Minus size={11} /> flat</span>
    const up = n > 0; const isGood = good === 'up' ? up : !up
    return <span className={'inline-flex items-center gap-0.5 text-[11px] font-semibold ' + (isGood ? 'text-emerald-700' : 'text-rose-700')}>{up ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}{up ? '+' : ''}{pts ? Math.round(n * 10) / 10 + ' pts' : n.toFixed(2)}</span>
  }
  const months: any[] = (d?.months || []).slice(-6)
  const themes: any[] = (d?.themes || []).slice(0, 8)
  const praise: any[] = (d?.praise || []).slice(0, 5)
  const cats: any[] = d?.categories || []
  const buildings: any[] = (d?.buildings || []).slice().sort((a: any, b: any) => (a.vsPar ?? 9) - (b.vsPar ?? 9))
  const units: any[] = (d?.units || []).filter((u: any) => u.ranked && u.vsPar != null && u.vsPar <= -(d?.belowPar ?? 0.15)).slice(0, 8)
  const direction = useMemo(() => {
    if (!d) return [] as { text: string; tone: Tone; href?: string }[]
    const out: { text: string; tone: Tone; href?: string }[] = []
    if (h.prevAvg != null && h.avg != null) { const ch = h.avg - h.prevAvg; out.push({ text: `Average ${fmt(h.avg)} vs ${fmt(h.prevAvg)} the period before (${ch >= 0 ? '+' : ''}${fmt(ch)})`, tone: ch >= 0 ? 'emerald' : 'rose' }) }
    if (h.prevFiveShare != null && h.fiveShare != null) { const ch = h.fiveShare - h.prevFiveShare; out.push({ text: `Five-star share ${fmt(h.fiveShare, 0)}% vs ${fmt(h.prevFiveShare, 0)}% (${ch >= 0 ? '+' : ''}${fmt(ch, 1)} pts) — the number that moves first`, tone: ch >= 0 ? 'emerald' : 'rose' }) }
    if (themes[0]) out.push({ text: `Biggest complaint: ${themes[0].tag} in ${themes[0].n} review${themes[0].n === 1 ? '' : 's'}${themes[0].units?.[0] ? ', most often ' + themes[0].units[0].unit : ''}`, tone: 'amber', href: themes[0].units?.[0] ? '/listings/' + encodeURIComponent(themes[0].units[0].listingId) + '#reviews' : undefined })
    const worstCat = cats[0]
    if (worstCat && d.categoryBase != null) out.push({ text: `Lowest category: ${worstCat.label} ${fmt(worstCat.avg)} vs ${fmt(d.categoryBase)} Airbnb base${worstCat.ops ? ' — the field team can move this one' : ' — this one is the listing and the price'}${worstCat.units?.[0] ? '; weakest unit ' + worstCat.units[0].unit + ' (' + fmt(worstCat.units[0].avg) + ')' : ''}`, tone: worstCat.ops ? 'amber' : 'sky' })
    const falling = buildings.filter((b: any) => b.change != null && b.change <= -0.1).slice(0, 3)
    const rising = buildings.filter((b: any) => b.change != null && b.change >= 0.1).slice(0, 3)
    if (falling.length) out.push({ text: `Slipping vs the period before: ${falling.map((b: any) => b.building + ' (' + (b.change > 0 ? '+' : '') + fmt(b.change) + ')').join(', ')}`, tone: 'rose' })
    if (rising.length) out.push({ text: `Improving: ${rising.map((b: any) => b.building + ' (+' + fmt(b.change) + ')').join(', ')}`, tone: 'emerald' })
    if (h.awaitingReply) out.push({ text: `${h.awaitingReply} review${h.awaitingReply === 1 ? '' : 's'} still waiting for a reply — reply coverage ${fmt(h.replyCoverage, 0)}%${h.medianReplyHours != null ? ', median ' + fmt(h.medianReplyHours, 1) + 'h' : ''}`, tone: 'amber', href: '/reviews?tab=reply' })
    if (praise[0]) out.push({ text: `What guests praise most: ${praise.slice(0, 3).map((p: any) => p.tag + ' (' + p.n + ')').join(', ')} — keep it in the listing copy`, tone: 'emerald' })
    return out
  }, [d, h.avg, h.prevAvg, h.fiveShare, h.prevFiveShare, h.awaitingReply, h.replyCoverage, h.medianReplyHours, themes, cats, buildings, praise])

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-white p-3 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted mr-1">Window</span>
          <LeanPick value={win} onPick={setWin} options={[{ v: '30' as Win, label: '30 days' }, { v: '90' as Win, label: '90 days' }, { v: '180' as Win, label: '6 months' }, { v: '365' as Win, label: '12 months' }, { v: 'custom' as Win, label: 'Dates' }]} />
          {win === 'custom' && <span className="inline-flex items-center gap-1.5 text-[12px]"><input type="date" value={from} onChange={e => setFrom(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1 text-[12px]" /><span className="text-muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1 text-[12px]" /></span>}
          {d && <span className="ml-auto text-[11px] text-muted">{d.from} → {d.to} · compared with the {d.days} days before</span>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted mr-1">Market</span>
          <LeanPick size="sm" value={market} onPick={setMarket} options={[{ v: 'all', label: 'All' }, ...((d?.markets || []) as string[]).map(m => ({ v: m, label: m }))]} />
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted ml-2 mr-1">Channel</span>
          <LeanPick size="sm" value={channel} onPick={setChannel} options={[{ v: 'all', label: 'All' }, ...((d?.channelList || []) as string[]).map(c => ({ v: c, label: c }))]} />
        </div>
        {(d?.buildingList || []).length > 1 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted mr-1">Building</span>
            <LeanPick size="sm" value={building} onPick={setBuilding} options={[{ v: 'all', label: 'All' }, ...((d?.buildingList || []) as string[]).map(b => ({ v: b, label: b }))]} />
          </div>
        )}
      </div>

      {k.error && !d && <LeanEmpty>Could not read the review report: {k.error}</LeanEmpty>}
      {!d && !k.error && <LeanEmpty>Reading reviews…</LeanEmpty>}
      {d && (
        <>
          {/* STATS */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-1.5">
            <Stat label="Reviews" value={String(h.n ?? 0)} sub={h.reviewRate != null ? h.reviewRate + '% of stays' : h.staysEnded ? h.staysEnded + ' stays ended' : ''} hint="Reviews received in the window; the rate is against stays that ended in time to be reviewed" />
            <Stat label="Average" value={fmt(h.avg)} sub={<Delta v={h.prevAvg != null && h.avg != null ? h.avg - h.prevAvg : null} />} hint="All channels on the 5-star scale (Booking's /10 halved); the arrow is against the period before" />
            <Stat label="Five-star share" value={h.fiveShare != null ? fmt(h.fiveShare, 0) + '%' : '—'} sub={<Delta v={h.prevFiveShare != null && h.fiveShare != null ? h.fiveShare - h.prevFiveShare : null} pts />} hint="Airbnb/Vrbo 4.9+ and Booking 9/10+ — moves earlier than the average" />
            <Stat label="Low reviews" value={String(h.lowCount ?? 0)} sub={h.unitsInRecovery ? h.unitsInRecovery + ' units in recovery' : ''} hint="Airbnb/Vrbo 3★ or under, Booking 7/10 or under" tone={h.lowCount ? 'rose' : undefined} />
            <Stat label="Reply coverage" value={h.replyCoverage != null ? fmt(h.replyCoverage, 0) + '%' : '—'} sub={h.medianReplyHours != null ? 'median ' + fmt(h.medianReplyHours, 1) + 'h' : ''} hint="Answered replies over the reviews that could be answered" />
            <Stat label="Awaiting reply" value={String(h.awaitingReply ?? 0)} sub="" hint="Reviews with no reply, not dismissed, on active units" tone={h.awaitingReply ? 'amber' : undefined} href="/reviews?tab=reply" />
            <Stat label="Below par" value={String(h.unitsBelowPar ?? 0)} sub="units" hint={'Ranked units at least ' + (d.belowPar ?? 0.15) + ' under the portfolio\'s own average on their channel'} tone={h.unitsBelowPar ? 'amber' : undefined} />
            <Stat label="Channels" value={String((d.channels || []).length)} sub={(d.channels || []).slice(0, 3).map((c: any) => c.channel + ' ' + fmt(c.avg)).join(' · ')} hint="Average per channel in the window" />
          </div>

          {/* DIRECTION */}
          <LeanSection title="Where it is heading">
            {direction.length === 0 ? <LeanEmpty>Not enough reviews in this window to say.</LeanEmpty> : (
              <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">
                {direction.map((x, i) => (
                  <li key={i} className="flex items-start gap-2.5 px-4 py-2 text-[13px] text-ink">
                    <span className={'mt-[6px] w-2 h-2 rounded-full shrink-0 ' + (x.tone === 'emerald' ? 'bg-emerald-500' : x.tone === 'rose' ? 'bg-rose-500' : x.tone === 'amber' ? 'bg-amber-500' : 'bg-sky-500')} />
                    <span className="flex-1 min-w-0">{x.text}</span>
                    {x.href && <Link href={x.href} className="shrink-0 text-[12px] font-semibold text-muted hover:text-ink inline-flex items-center gap-0.5">Open <ArrowUpRight size={12} /></Link>}
                  </li>
                ))}
              </ul>
            )}
          </LeanSection>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* TOP ISSUES */}
            <LeanSection title="Top issues" n={themes.length}>
              {themes.length === 0 ? <LeanEmpty>No complaint tags in this window.</LeanEmpty> : (
                <LeanList>
                  {themes.map((t: any) => (
                    <LeanRow key={t.tag} name={t.tag} meta={t.unitCount ? t.unitCount + ' unit' + (t.unitCount === 1 ? '' : 's') : ''} tags={<Tag tone="amber">{t.n}</Tag>}>
                      <div className="flex items-center gap-1.5 flex-wrap">{(t.units || []).slice(0, 6).map((u: any) => <Link key={u.listingId} href={'/listings/' + encodeURIComponent(u.listingId) + '#reviews'} className={ghost}>{u.unit} <span className="text-muted">{u.n}</span></Link>)}</div>
                      {(t.samples || []).slice(0, 2).map((s: any, i: number) => <p key={i} className="text-[12px] text-ink/80 italic">“{String(s.text || s.content || s.comment || '').slice(0, 180)}”</p>)}
                    </LeanRow>
                  ))}
                </LeanList>
              )}
            </LeanSection>

            {/* CATEGORIES */}
            <LeanSection title="Categories" right={<span className="text-[11px] text-muted">Airbnb sub-scores vs {fmt(d.categoryBase)} base</span>}>
              {cats.length === 0 ? <LeanEmpty>No category ratings in this window.</LeanEmpty> : (
                <LeanList>
                  {cats.map((c: any) => (
                    <LeanRow key={c.key} name={c.label} meta={c.n + ' ratings'} tags={<><Tag tone={d.categoryBase != null && c.avg < d.categoryBase - 0.1 ? 'rose' : d.categoryBase != null && c.avg > d.categoryBase + 0.05 ? 'emerald' : 'slate'}>{fmt(c.avg)}</Tag>{c.ops && <Tag tone="sky" title="Cleanliness, check-in and communication are the field team's to move">ops</Tag>}</>}>
                      <div className="flex items-center gap-1.5 flex-wrap">{(c.units || []).slice(0, 6).map((u: any) => <Link key={u.listingId} href={'/listings/' + encodeURIComponent(u.listingId) + '#reviews'} className={ghost}>{u.unit} <span className="text-muted">{fmt(u.avg)}</span></Link>)}</div>
                    </LeanRow>
                  ))}
                </LeanList>
              )}
            </LeanSection>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* BY MONTH */}
            <LeanSection title="By month">
              {months.length === 0 ? <LeanEmpty>Nothing in this window.</LeanEmpty> : (
                <LeanList>
                  {months.map((m: any) => <LeanRow key={m.month} name={m.month} meta={m.n + ' reviews'} tags={<><Tag title="Average">{fmt(m.avg)}</Tag><Tag tone={m.fiveShare >= 70 ? 'emerald' : m.fiveShare >= 55 ? 'slate' : 'amber'} title="Five-star share">{fmt(m.fiveShare, 0)}% 5★</Tag>{m.lowCount > 0 && <Tag tone="rose" title="Low reviews">{m.lowCount} low</Tag>}</>} />)}
                </LeanList>
              )}
            </LeanSection>

            {/* BUILDINGS */}
            <LeanSection title="Buildings" right={<span className="text-[11px] text-muted">worst vs par first</span>}>
              {buildings.length === 0 ? <LeanEmpty>Nothing in this window.</LeanEmpty> : (
                <LeanList>
                  {buildings.slice(0, 12).map((b: any) => <LeanRow key={b.building} name={b.building} meta={b.n + ' reviews' + (b.unitsReviewed ? ' · ' + b.unitsReviewed + ' units' : '')} tags={<><Tag title="Average">{fmt(b.avg)}</Tag><Tag tone={b.vsPar != null && b.vsPar <= -(d.belowPar ?? 0.15) ? 'rose' : b.vsPar > 0.05 ? 'emerald' : 'slate'} title="Against the portfolio's own average on each channel">{b.vsPar > 0 ? '+' : ''}{fmt(b.vsPar)} vs par</Tag><Delta v={b.change} />{b.awaiting > 0 && <Tag tone="amber">{b.awaiting} to reply</Tag>}</>} />)}
                </LeanList>
              )}
            </LeanSection>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* UNITS BELOW PAR */}
            <LeanSection title="Units below par" n={units.length}>
              {units.length === 0 ? <LeanEmpty>No ranked unit is below par in this window.</LeanEmpty> : (
                <LeanList>
                  {units.map((u: any) => <LeanRow key={u.listingId} lead={<Link href={'/listings/' + encodeURIComponent(u.listingId) + '#reviews'} className={ghost}>Open</Link>} name={u.unit} meta={u.building + ' · ' + u.n + ' reviews'} tags={<><Tag tone="rose">{fmt(u.vsPar)} vs par</Tag><Tag>{fmt(u.avg)}</Tag>{u.topTheme && <Tag tone="amber" title="Most-mentioned complaint">{u.topTheme.tag}</Tag>}{u.awaiting > 0 && <Tag tone="amber">{u.awaiting} to reply</Tag>}</>} />)}
                </LeanList>
              )}
            </LeanSection>

            {/* PRAISE */}
            <LeanSection title="What guests praise" n={praise.length}>
              {praise.length === 0 ? <LeanEmpty>No praise tags in this window.</LeanEmpty> : (
                <LeanList>
                  {praise.map((t: any) => <LeanRow key={t.tag} name={t.tag} meta={t.unitCount ? t.unitCount + ' units' : ''} tags={<Tag tone="emerald">{t.n}</Tag>} />)}
                </LeanList>
              )}
            </LeanSection>
          </div>
          <p className="px-1 text-[11px] text-muted">Same engine as the Reviews page: thresholds are per channel (five-star = Airbnb/Vrbo 4.9+, Booking 9/10+; low = 3★ or 7/10 and under) and "par" is the portfolio's own average on that channel in this window.</p>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, sub, hint, tone, href }: { label: string; value: string; sub?: ReactNode; hint: string; tone?: 'rose' | 'amber'; href?: string }) {
  const inner = (
    <>
      <span className={'block text-[20px] leading-none font-bold tabular-nums ' + (tone === 'rose' ? 'text-rose-700' : tone === 'amber' ? 'text-amber-800' : 'text-ink')}>{value}</span>
      <span className="block mt-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted truncate">{label}</span>
      {sub ? <span className="block text-[11px] text-muted truncate">{sub}</span> : null}
    </>
  )
  const cls = 'text-left rounded-xl border border-line bg-white px-2.5 py-2 min-w-0 block'
  return (
    <Tip label={hint}>
      {href ? <Link href={href} className={cls + ' hover:border-ink/30 w-full'}>{inner}</Link> : <div className={cls + ' w-full'}>{inner}</div>}
    </Tip>
  )
}


/** The audit learns from here: say what a line is (Real, Expected, False alarm) and why, or that it was fixed. */
function AuditLearn({ g, onLearn }: { g: FGroup; onLearn: (body: { key: string; verdict?: Verdict | null; note?: string; fixed?: boolean }) => Promise<boolean> }) {
  const [pick, setPick] = useState<Verdict | 'fixed' | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const btn = 'rounded-md border border-line px-2 py-0.5 text-[11.5px] font-semibold hover:bg-slate-50 disabled:opacity-50'
  const save = async () => {
    if (!pick) return
    setBusy(true)
    try { await onLearn(pick === 'fixed' ? { key: g.key, fixed: true, note } : { key: g.key, verdict: pick, note }); setPick(null); setNote('') } finally { setBusy(false) }
  }
  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-1.5 border-b border-line px-1 pb-1.5 text-[11.5px] text-muted">
      <span>Teach the audit:</span>
      {(['real', 'expected', 'false'] as Verdict[]).map(v => <button key={v} disabled={busy} onClick={() => setPick(v)} className={btn + (pick === v || (!pick && g.verdict === v) ? ' bg-slate-100 text-ink' : '')} title={v === 'real' ? 'A real problem. It stays open until fixed.' : v === 'expected' ? 'This is how it is meant to be. Set the line aside and tell Eve why.' : 'The check is wrong here. Set the line aside and tell Eve why.'}>{VERDICT_NAME[v]}</button>)}
      <button disabled={busy} onClick={() => setPick('fixed')} className={btn + (pick === 'fixed' ? ' bg-slate-100 text-ink' : '')} title="Fixed today. The audit checks the next bookings: three clean ones verify it, a flagged one reopens it.">{g.fix && g.fix.state !== 'looks-fixed' ? 'Fixed again' : 'Mark fixed'}</button>
      {g.fix && g.fix.state !== 'looks-fixed' && <button disabled={busy} onClick={() => { setBusy(true); void onLearn({ key: g.key, fixed: false }).finally(() => setBusy(false)) }} className={btn}>Not fixed</button>}
      {pick && <>
        <input autoFocus value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void save() }} maxLength={400} placeholder={pick === 'fixed' ? 'What was changed, and where (optional)' : 'Why? One sentence. Eve learns it.'} className="min-w-[220px] flex-1 rounded-md border border-line px-2 py-0.5 text-[12px] text-ink" />
        <button disabled={busy || (pick !== 'fixed' && pick !== 'real' && note.trim().length < 4)} onClick={() => { void save() }} className={btn + ' bg-ink text-white hover:bg-ink'}>{busy ? 'Saving…' : 'Save'}</button>
        <button disabled={busy} onClick={() => { setPick(null); setNote('') }} className={btn}>Cancel</button>
      </>}
    </div>
  )
}
