'use client'
// THE GM DASHBOARD (Jon, 2026-12-07: "revamp and improve the GM dashboard. Should have filters, date
// ranges and more. This should be super robust and smart and should track and manage all important
// KPIs"). It replaces the same-day first cut, which was one fixed 30-day page.
//
// HOW IT IS LAID OUT
//   FILTERS   a date range (7 / 30 / 90 days, this month, last month, year to date, or two dates),
//             a market, and a building. They drive every number that has a period.
//   TABS      Overview, then one tab per area: Revenue, Guests, Operations, Listings, Owners, Team.
//             Depth lives in the tabs so no tab is a wall of numbers.
//   KPIs      every KPI is one row of the catalog (lib/gm-kpis.ts): value, change against the
//             previous period, target, and the page behind it.
//   TARGETS   "Set targets" turns the target column into boxes. A target is the GM's own number,
//             saved for everyone who opens the dashboard; nothing is preset.
//   SIGNALS   the Overview ranks what is off target or moved the wrong way, and what is going well.
//
// WHERE THE NUMBERS COME FROM. Nothing is worked out on this page. Ranged KPIs are /api/kpi and
// /api/reviews/kpi for the chosen range, market and building — the same reads the Revenue and Reviews
// pages use. Counts "as of now" (listings, onboarding, the decision queue, today) are /api/gm and
// /api/command/day. Bookings made and what is on the books are /api/revenue/sales, which is the whole
// portfolio whatever the filter says, and the page says so.
//
// EVERY BLOCK LOADS ON ITS OWN. A number still on its way is "…"; one that could not be read is a dash.
// Never a zero. No drop-downs: every choice is a button, a typed search or a date box.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { LeanHead, LeanSection, LeanEmpty, LeanPick, IconBtn } from '@/components/lean'
import { TEAMS } from '@/lib/scorecards-core'
import { listingBoard, daysText, pctText, moneyText } from '@/lib/gm-home-core'
import { KPIS, TABS, RANGES, kpiRows, signals, rangeDates, fmtValue, type TabKey, type RangeKey, type KpiRow } from '@/lib/gm-kpis'
import type { GmHome as GmData } from '@/lib/gm-home'
import { Tile, KpiTable, SortTable, Fact, Row, LIST, ListingsTable, OnboardTable, chip, fmtDay, type Col } from '@/components/GmParts'

type Block<T> = { d: T | null; last: T | null; err: string | null; loading: boolean }
type Held<T> = { d: T | null; url: string; err: string | null; loading: boolean }
const EMPTY = { d: null, url: '', err: null, loading: true }

/**
 * One read, on its own: a failure stays inside its block. A reload keeps the answer on screen while the
 * next one loads; a change of filter does not, because the old answer is for another range or market
 * (`d` is null until the new one lands; `last` is the old answer, for things like the list of buildings).
 */
function useBlock<T = any>(url: string, tick: number): Block<T> {
  const [s, setS] = useState<Held<T>>(EMPTY)
  useEffect(() => {
    if (!url) return // held until the saved filters are read, so the range is not fetched twice
    let dead = false
    setS(p => ({ ...p, loading: true, err: null }))
    fetch(url, { cache: 'no-store' })
      .then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); return j })
      .then(j => { if (!dead) setS({ d: j, url, err: null, loading: false }) })
      .catch(e => { if (!dead) setS(p => ({ d: p.d, url: p.url, err: String(e?.message || e).slice(0, 160), loading: false })) })
    return () => { dead = true }
  }, [url, tick])
  const mine = s.url === url
  return { d: mine ? s.d : null, last: s.d, err: mine || !s.loading ? s.err : null, loading: s.loading || (!!url && !mine) }
}

const num = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const int = (v: any): string => { const n = num(v); return n == null ? '—' : Math.round(n).toLocaleString('en-US') }
const one = (v: any): string => { const n = num(v); return n == null ? '—' : (Math.round(n * 10) / 10).toString() }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const isYmd = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
type View = 'overview' | TabKey
const VIEWS: { key: View; label: string }[] = [{ key: 'overview', label: 'Overview' }, ...TABS.map(t => ({ key: t.key as View, label: t.label }))]
const MARKET_ALL = 'all'
const waitRow = (b: Block<any>, what: string) => <span className="text-muted">{b.loading ? 'Loading…' : `Could not read ${what} just now.`}</span>
const linkCls = 'font-semibold text-brand-700 hover:underline'
const CHANNEL: Record<string, string> = { airbnb2: 'Airbnb', airbnb: 'Airbnb', 'booking.com': 'Booking.com', bookingcom: 'Booking.com', expedia: 'Expedia', vrbo: 'Vrbo', homeaway2: 'Vrbo', homeaway: 'Vrbo', 'be-api': 'Website (booking engine)', website: 'Website', manual: 'Manual', direct: 'Direct', google: 'Google', homesvillasbymarriott: 'Homes & Villas by Marriott', bluegroundnestpick: 'Blueground / Nestpick' }
/** The channel as a person says it. One Guesty has no name for here keeps its own, capitalised. */
const channelWords = (raw: string): string => { const k = raw.trim().toLowerCase(); return CHANNEL[k] || (raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Unknown') }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthWords = (ym: string): string => { const m = /^(\d{4})-(\d{2})/.exec(ym); return m && MONTHS[+m[2] - 1] ? `${MONTHS[+m[2] - 1]} ${m[1]}` : ym }

type QueueRow = { key: string; label: string; n: number | null; detail?: string; href: string; hint: string; loading: boolean }
type ListView = 'look' | 'all'

export function GmHome({ dateLabel }: { dateLabel: string }) {
  const today = useMemo(() => todayET(), [])
  // ---- Filters. Remembered in the address (so a link opens the same view) and on the device. ----
  const [view, setView] = useState<View>('overview')
  const [range, setRange] = useState<RangeKey>('30')
  const [cFrom, setCFrom] = useState('')
  const [cTo, setCTo] = useState('')
  const [market, setMarket] = useState(MARKET_ALL)
  const [building, setBuilding] = useState('')
  const [bq, setBq] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const saved = JSON.parse(window.localStorage.getItem('gm:filters') || '{}') || {}
      const get = (k: string) => sp.get(k) ?? (typeof saved[k] === 'string' ? saved[k] : null)
      const v = sp.get('tab'); if (v && VIEWS.some(x => x.key === v)) setView(v as View)
      const r = get('range'); if (r && (RANGES.some(x => x.key === r) || r === 'custom')) setRange(r as RangeKey)
      const f = get('from'), t = get('to'); if (isYmd(f) && isYmd(t)) { setCFrom(f as string); setCTo(t as string) }
      const m = get('market'); if (m) setMarket(m)
      const b = get('building'); if (b) setBuilding(b)
    } catch { /* a private window: the defaults stand */ }
    setReady(true)
  }, [])
  useEffect(() => {
    if (!ready) return
    try {
      const keep: Record<string, string> = { range }
      if (range === 'custom' && isYmd(cFrom) && isYmd(cTo)) { keep.from = cFrom; keep.to = cTo }
      if (market !== MARKET_ALL) keep.market = market
      if (building) keep.building = building
      window.localStorage.setItem('gm:filters', JSON.stringify(keep))
      const u = new URL(window.location.href)
      for (const k of ['range', 'from', 'to', 'market', 'building', 'tab']) u.searchParams.delete(k)
      if (range !== '30') for (const k of Object.keys(keep)) if (k === 'range' || k === 'from' || k === 'to') u.searchParams.set(k, keep[k])
      if (keep.market) u.searchParams.set('market', keep.market)
      if (keep.building) u.searchParams.set('building', keep.building)
      if (view !== 'overview') u.searchParams.set('tab', view)
      window.history.replaceState(null, '', u.toString())
    } catch { /* fine */ }
  }, [ready, view, range, cFrom, cTo, market, building])

  const customOk = range === 'custom' && isYmd(cFrom) && isYmd(cTo)
  const { from, to } = rangeDates(range === 'custom' && !customOk ? '30' : range, today, { from: cFrom, to: cTo })
  const scope = (market !== MARKET_ALL ? '&market=' + encodeURIComponent(market) : '') + (building ? '&building=' + encodeURIComponent(building) : '')

  // ---- The reads ----
  const [tick, setTick] = useState(0)
  const [fresh, setFresh] = useState(false)
  const gm = useBlock<GmData>('/api/gm' + (fresh ? '?fresh=1' : ''), tick)
  const kpi = useBlock<any>(ready ? `/api/kpi?from=${from}&to=${to}${scope}` : '', tick)
  const rev = useBlock<any>(ready ? `/api/reviews/kpi?part=head&from=${from}&to=${to}${scope}` : '', tick)
  const sales = useBlock<any>('/api/revenue/sales', tick)
  const score = useBlock<any>('/api/scorecards', tick)
  const day = useBlock<any>('/api/command/day', tick)
  const tg = useBlock<any>('/api/gm/targets', tick)
  const reload = useCallback(() => { setFresh(true); setTick(t => t + 1) }, [])
  const busy = [gm, kpi, rev, sales, score, day].some(b => b.loading)

  // ---- Targets ----
  const [targets, setTargets] = useState<Record<string, number>>({})
  useEffect(() => { if (tg.d && tg.d.targets) setTargets(tg.d.targets) }, [tg.d])
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)
  const [tMsg, setTMsg] = useState<string | null>(null)
  const saveTarget = useCallback(async (key: string, value: string) => {
    setSaving(key); setTMsg(null)
    try {
      const r = await fetch('/api/gm/targets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value: value === '' ? null : value }) })
      const j = await r.json().catch(() => null)
      if (r.ok && j && j.ok) setTargets(j.targets || {}); else setTMsg((j && j.error) || 'Could not save the target.')
    } catch { setTMsg('Could not save the target.') }
    setSaving(null)
  }, [])

  // ---- Listings, filtered here by market and building ----
  const LG = useMemo(() => {
    const all = gm.d?.listings
    if (!all) return null
    const rows = all.rows.filter(r => (market === MARKET_ALL || r.market === market) && (!building || r.building === building))
    return { ...listingBoard(rows, all.windowDays), windowDays: all.windowDays, n: rows.length }
  }, [gm.d, market, building])
  const ob = gm.d?.onboarding || null
  const q = gm.d?.queue

  // ---- Every KPI, read ----
  const showMoney = kpi.d ? kpi.d.moneyHidden !== true : true
  const rows = useMemo(() => kpiRows({ kpi: kpi.d, rev: rev.d, day: day.d, listings: LG?.summary, onboarding: ob, queue: q }, targets, { showMoney }),
    [kpi.d, rev.d, day.d, LG, ob, q, targets, showMoney])
  const W = kpi.d?.window
  const words = W && W.prevDays ? `vs the prior ${W.prevDays} days` : 'vs the prior period'
  const sig = useMemo(() => signals(rows, words), [rows, words])
  const tabRows = (t: TabKey) => rows.filter(r => r.tab === t)
  const filtered = market !== MARKET_ALL || !!building
  const scopeWords = [market !== MARKET_ALL ? market : '', building].filter(Boolean).join(' · ') || 'All markets'
  const loadingOf = (r: KpiRow) => (r.ranged ? (r.tab === 'guests' && /review|five|reply|low/.test(r.key) ? rev.loading : kpi.loading) : r.tab === 'listings' ? gm.loading : gm.loading || day.loading)

  // ---- Lists the filters offer ----
  const FL = (kpi.d || kpi.last)?.filters
  const markets: string[] = Array.isArray(FL?.markets) && FL.markets.length ? FL.markets : ['Miami', 'Broward', 'North']
  const allBuildings: string[] = Array.isArray(FL?.buildings) ? FL.buildings : []
  // With a market picked, only that market's buildings are offered (the listings say which market a building is in).
  const inMarket = useMemo(() => {
    if (market === MARKET_ALL || !gm.d?.listings) return null
    const set = new Set(gm.d.listings.rows.filter(r => r.market === market && r.building).map(r => String(r.building).toLowerCase()))
    return set.size ? set : null
  }, [gm.d, market])
  const buildings = inMarket && allBuildings.some(b => inMarket.has(b.toLowerCase())) ? allBuildings.filter(b => inMarket.has(b.toLowerCase())) : allBuildings
  const bMatches = bq.trim() ? buildings.filter(b => b.toLowerCase().includes(bq.trim().toLowerCase())).slice(0, 8) : []

  // ---- Pieces several tabs use ----
  const S = sales.d
  const sMoney = !!S && S.showMoney !== false
  const period = (k: string) => (S && Array.isArray(S.periods) ? S.periods.find((p: any) => p.key === k) : null)
  const booked = (p: any) => (p ? (sMoney ? moneyText(num(p.now?.revenue)) : int(p.now?.bookings)) : '—')
  const vsLy = (p: any) => { const x = sMoney ? num(p?.revenuePct) : num(p?.bookingsPct); return x == null ? null : <span className={x > 0 ? 'text-emerald-700 font-semibold' : x < 0 ? 'text-rose-700 font-semibold' : ''}>{pctText(x)}</span> }
  const T = kpi.d?.today
  const tiles = day.d?.tiles
  const H = rev.d?.headline
  const [listView, setListView] = useState<ListView>('look')
  const look = LG ? LG.fresh.filter(r => r.state !== 'live' || r.toFirstBooking == null) : []

  const join = (xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' · ')
  const LS = LG?.summary
  const queue: QueueRow[] = [
    { key: 'reviews', label: 'Reviews to reply to', n: num(H?.awaitingReply), detail: H ? join([num(H.lowAwaiting) ? `${H.lowAwaiting} are low` : '', num(H.oldestAwaitingDays) ? `oldest ${H.oldestAwaitingDays} days` : '']) : '', href: '/reviews', hint: 'Open Reviews to answer them', loading: rev.loading },
    { key: 'eve', label: 'Eve waiting for a yes', n: q ? q.eveAsks : null, href: '/eve', hint: 'Open Eve to approve or decline what she proposed', loading: gm.loading },
    { key: 'glitches', label: 'Guest issues overdue', n: num(tiles?.glitches?.overdue), detail: tiles?.glitches ? join([`${int(tiles.glitches.open)} open`, num(tiles.glitches.noTask) ? `${tiles.glitches.noTask} with no task` : '']) : '', href: '/glitches', hint: 'Open Glitches', loading: day.loading },
    { key: 'listings', label: 'Listings not bookable', n: LS ? LS.notConnected + LS.unlisted : null, detail: LS ? join([LS.notConnected ? `${LS.notConnected} not connected to a channel` : '', LS.unlisted ? `${LS.unlisted} unlisted` : '']) : '', href: '/admin', hint: 'Open the Listing desk', loading: gm.loading },
    { key: 'onboarding', label: 'Onboardings past live date', n: ob ? ob.late : null, detail: ob ? `${ob.open} open` : '', href: '/owner-onboarding', hint: 'Open Owner onboarding', loading: gm.loading },
    { key: 'claims', label: 'Claims due soon', n: num(tiles?.claims?.dueSoon), detail: tiles?.claims ? `${int(tiles.claims.open)} open` : '', href: '/claims', hint: 'Open Claims', loading: day.loading },
    { key: 'unpaid', label: 'Unpaid stays', n: q?.unpaid ? q.unpaid.count : null, detail: q?.unpaid ? join([q.unpaid.inHouse ? `${q.unpaid.inHouse} in house` : '', q.unpaid.today ? `${q.unpaid.today} arriving today` : '', q.unpaid.week ? `${q.unpaid.week} this week` : '']) : '', href: '/command', hint: 'Open Today: unpaid stays are listed there', loading: gm.loading },
    { key: 'tasks', label: 'Tasks overdue', n: q?.tasks ? q.tasks.overdue : null, detail: q?.tasks ? join([`${q.tasks.open} open`, q.tasks.dueThisWeek ? `${q.tasks.dueThisWeek} due this week` : '']) : '', href: '/tasks', hint: 'Open Tasks & Projects', loading: gm.loading },
    { key: 'statements', label: 'Statement items flagged', n: q?.statements ? q.statements.review + q.statements.action : null, detail: q?.statements ? join([q.statements.action ? `${q.statements.action} need action` : '', q.statements.review ? `${q.statements.review} to review` : '']) : '', href: '/owner-audit', hint: 'Open Statements', loading: gm.loading },
  ]
  const waitingRows = queue.filter(r => (r.n || 0) > 0).sort((a, b) => (b.n || 0) - (a.n || 0))
  const clear = queue.filter(r => r.n === 0)
  const unread = queue.filter(r => r.n == null)
  const stillLoading = unread.some(r => r.loading)

  const table = (t: TabKey) => <KpiTable rows={tabRows(t)} loading={t === 'guests' ? kpi.loading || rev.loading : t === 'listings' || t === 'owners' ? gm.loading || day.loading : kpi.loading} words={words} editing={editing} onTarget={saveTarget} saving={saving} />
  const blurb = (t: TabKey) => TABS.find(x => x.key === t)?.blurb || ''
  const teamLine = (key: string) => {
    const t = TEAMS.find(x => x.key === key); if (!t) return null
    const card = score.d?.week?.teams?.[key] as { completed: { label: string; value: string }[] } | undefined
    return (
      <Row key={key} name={t.label} href={`/scoreboard?team=${key}&period=week`} hint={`Open the ${t.label} scorecard and leaderboard`}>
        {card ? card.completed.filter(c => !/expected time|time in breezeway/i.test(c.label)).slice(0, 4).map(c => <Fact key={c.label} v={c.value}>{c.label.toLowerCase()}</Fact>) : waitRow(score, 'the scorecards')}
      </Row>
    )
  }

  // ---- Tables ----
  type Bld = { building: string; occupancy: number | null; nights: number | null; revenue: number | null; done: number | null }
  const byBuilding: Bld[] = Array.isArray(kpi.d?.work?.byBuilding) ? kpi.d.work.byBuilding.map((b: any) => ({ building: String(b.building), occupancy: num(b.occupancy), nights: num(b.nights), revenue: num(b.revenue), done: num(b.done) })) : []
  const bldCols: Col<Bld>[] = [
    { key: 'building', label: 'Building', sort: r => r.building, cell: r => <button type="button" onClick={() => { setBuilding(r.building); setBq('') }} title="Filter the dashboard to this building" className="font-semibold text-ink hover:text-brand-700 hover:underline text-left">{r.building}</button> },
    { key: 'occupancy', label: 'Occupancy', right: true, sort: r => r.occupancy ?? -1, cell: r => (r.occupancy == null ? '—' : one(r.occupancy) + '%') },
    { key: 'nights', label: 'Nights', right: true, sort: r => r.nights ?? -1, cell: r => int(r.nights) },
    { key: 'revenue', label: 'Revenue', right: true, sort: r => r.revenue ?? -1, cell: r => (showMoney ? moneyText(r.revenue) : <span className="text-muted">hidden</span>) },
    { key: 'done', label: 'Tasks done', right: true, sort: r => r.done ?? -1, cell: r => int(r.done) },
  ]
  type Mkt = { market: string; units: number | null; occupancy: number | null; nights: number | null; revenue: number | null }
  const byMarket: Mkt[] = Array.isArray(kpi.d?.work?.byMarket) ? kpi.d.work.byMarket.map((m: any) => ({ market: String(m.market), units: num(m.units), occupancy: num(m.occupancy), nights: num(m.nights), revenue: num(m.revenue) })).filter((m: Mkt) => (m.units || 0) > 0 || (m.nights || 0) > 0) : []
  const mktCols: Col<Mkt>[] = [
    { key: 'market', label: 'Market', sort: r => r.market, cell: r => <button type="button" onClick={() => { setMarket(r.market); setBuilding('') }} title="Filter the dashboard to this market" className="font-semibold text-ink hover:text-brand-700 hover:underline">{r.market}</button> },
    { key: 'units', label: 'Units', right: true, sort: r => r.units ?? -1, cell: r => int(r.units) },
    { key: 'occupancy', label: 'Occupancy', right: true, sort: r => r.occupancy ?? -1, cell: r => (r.occupancy == null ? '—' : one(r.occupancy) + '%') },
    { key: 'nights', label: 'Nights', right: true, sort: r => r.nights ?? -1, cell: r => int(r.nights) },
    { key: 'revenue', label: 'Revenue', right: true, sort: r => r.revenue ?? -1, cell: r => (showMoney ? moneyText(r.revenue) : <span className="text-muted">hidden</span>) },
  ]
  type Ch = { channel: string; nights: number | null; revenue: number | null; share: number | null }
  const channels: Ch[] = Array.isArray(kpi.d?.revenue?.channels) ? kpi.d.revenue.channels.map((c: any) => ({ channel: String(c.channel), nights: num(c.nights), revenue: num(c.revenue), share: num(c.share) })) : []
  const chCols: Col<Ch>[] = [
    { key: 'channel', label: 'Channel', sort: r => channelWords(r.channel), cell: r => <span className="font-semibold text-ink" title={r.channel}>{channelWords(r.channel)}</span> },
    { key: 'share', label: 'Share of nights', right: true, sort: r => r.share ?? -1, cell: r => (r.share == null ? '—' : one(r.share) + '%') },
    { key: 'nights', label: 'Nights', right: true, sort: r => r.nights ?? -1, cell: r => int(r.nights) },
    { key: 'revenue', label: 'Revenue', right: true, sort: r => r.revenue ?? -1, cell: r => (showMoney ? moneyText(r.revenue) : <span className="text-muted">hidden</span>) },
  ]
  type Mo = { month: string; label: string; nights: number | null; occ: number | null; revenue: number | null; pctVsLy: number | null; daysLeft: number | null }
  const months: Mo[] = Array.isArray(S?.months) ? S.months.map((m: any) => ({ month: String(m.month), label: String(m.label || m.month), nights: num(m.nights), occ: num(m.occ), revenue: num(m.revenue), pctVsLy: num(m.pctVsLy), daysLeft: num(m.daysLeft) })) : []
  const moCols: Col<Mo>[] = [
    { key: 'month', label: 'Month', cell: r => <span className="font-semibold text-ink">{r.label}</span> },
    { key: 'nights', label: 'Nights booked', right: true, cell: r => int(r.nights) },
    { key: 'occ', label: 'Occupancy so far', right: true, cell: r => (r.occ == null ? '—' : one(r.occ * 100) + '%') },
    { key: 'revenue', label: 'Revenue booked', right: true, cell: r => (sMoney ? moneyText(r.revenue) : <span className="text-muted">hidden</span>) },
    { key: 'ly', label: 'vs last year, same day', right: true, title: 'Against what was on the books for that month on this date a year ago', cell: r => (r.pctVsLy == null ? '—' : <span className={r.pctVsLy > 0 ? 'text-emerald-700 font-semibold' : r.pctVsLy < 0 ? 'text-rose-700 font-semibold' : ''}>{pctText(r.pctVsLy)}</span>) },
  ]
  type RCh = { channel: string; avg: number | null; scale: number; n: number | null; unitAvg: number | null }
  const rch: RCh[] = Array.isArray(rev.d?.channelScores) ? rev.d.channelScores.map((c: any) => ({ channel: String(c.channel), avg: num(c.reviewAvg), scale: num(c.scale) || 5, n: num(c.n), unitAvg: num(c.unitAvg) })) : []
  const rchCols: Col<RCh>[] = [
    { key: 'channel', label: 'Channel', cell: r => <span className="font-semibold text-ink">{r.channel}</span> },
    { key: 'avg', label: 'Average', right: true, sort: r => (r.avg ?? -1) / r.scale, cell: r => (r.avg == null ? '—' : r.avg.toFixed(2) + (r.scale !== 5 ? ' / ' + r.scale : '')) },
    { key: 'unit', label: 'Unit score', right: true, title: 'The score a guest sees on the listing, averaged over units', cell: r => (r.unitAvg == null ? '—' : r.unitAvg.toFixed(2)) },
    { key: 'n', label: 'Reviews', right: true, sort: r => r.n ?? -1, cell: r => int(r.n) },
  ]
  type RMo = { month: string; n: number | null; avg: number | null; fiveShare: number | null; low: number | null }
  const rmo: RMo[] = Array.isArray(rev.d?.months) ? rev.d.months.map((m: any) => ({ month: String(m.month), n: num(m.n), avg: num(m.avg), fiveShare: num(m.fiveShare), low: num(m.lowCount) })) : []
  const rmoCols: Col<RMo>[] = [
    { key: 'month', label: 'Month', cell: r => <span className="font-semibold text-ink">{monthWords(r.month)}</span> },
    { key: 'avg', label: 'Average', right: true, cell: r => (r.avg == null ? '—' : r.avg.toFixed(2)) },
    { key: 'five', label: 'Five-star share', right: true, cell: r => (r.fiveShare == null ? '—' : one(r.fiveShare) + '%') },
    { key: 'n', label: 'Reviews', right: true, cell: r => int(r.n) },
    { key: 'low', label: 'Low', right: true, cell: r => int(r.low) },
  ]

  const sub = (children: ReactNode) => <p className="text-[12.5px] text-muted mb-2 -mt-1 px-0.5">{children}</p>

  return (
    <div>
      <LeanHead title="GM dashboard" sub={dateLabel}>
        <button type="button" className={chip(editing)} onClick={() => { setEditing(!editing); setTMsg(null) }} title="Type a target for any KPI; it is saved for everyone who opens this dashboard">{editing ? 'Done setting targets' : 'Set targets'}</button>
        <IconBtn title="Reload every number" onClick={reload}>{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</IconBtn>
      </LeanHead>

      {/* FILTERS */}
      <div className="rounded-2xl border border-line bg-white px-3.5 py-2.5 mb-3 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-muted w-16">Range</span>
          {RANGES.map(r => <button key={r.key} type="button" className={chip(range === r.key)} onClick={() => setRange(r.key)}>{r.label}</button>)}
          <span className="inline-flex items-center gap-1.5 ml-1">
            <input type="date" value={cFrom} max={today} onChange={e => { setCFrom(e.target.value); if (isYmd(e.target.value) && isYmd(cTo)) setRange('custom') }} aria-label="From date" title="From" className={'rounded-lg border px-2 py-1 text-[12.5px] bg-white ' + (range === 'custom' ? 'border-ink text-ink' : 'border-line text-muted')} />
            <span className="text-muted text-[12px]">to</span>
            <input type="date" value={cTo} max={today} onChange={e => { setCTo(e.target.value); if (isYmd(cFrom) && isYmd(e.target.value)) setRange('custom') }} aria-label="To date" title="To" className={'rounded-lg border px-2 py-1 text-[12.5px] bg-white ' + (range === 'custom' ? 'border-ink text-ink' : 'border-line text-muted')} />
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-muted w-16">Market</span>
          <button type="button" className={chip(market === MARKET_ALL)} onClick={() => { setMarket(MARKET_ALL) }}>All</button>
          {markets.map(m => <button key={m} type="button" className={chip(market === m)} onClick={() => { setMarket(m); setBuilding('') }}>{m}</button>)}
          <span className="text-[11px] uppercase tracking-wider font-semibold text-muted ml-3">Building</span>
          {building
            ? <button type="button" className={chip(true)} onClick={() => setBuilding('')} title="Clear the building">{building} ✕</button>
            : <input value={bq} onChange={e => setBq(e.target.value)} placeholder="Type a building" aria-label="Find a building" className="rounded-lg border border-line bg-white px-2.5 py-1 text-[12.5px] w-36" />}
          {!building ? bMatches.map(b => <button key={b} type="button" className={chip(false)} onClick={() => { setBuilding(b); setBq('') }}>{b}</button>) : null}
          {!building && bq.trim() && !bMatches.length ? <span className="text-[12px] text-muted">No building by that name in this market.</span> : null}
        </div>
        <p className="text-[12px] text-muted">
          <b className="text-ink">{fmtDay(from)} to {fmtDay(to)}</b>{W && W.prevFrom ? <> · compared with {fmtDay(W.prevFrom)} to {fmtDay(W.prevTo)}</> : null} · <b className="text-ink">{scopeWords}</b>
          {kpi.err && !kpi.loading ? <span className="text-amber-700"> · Could not read this range just now.</span> : null}
          {tMsg ? <span className="text-rose-700"> · {tMsg}</span> : null}
        </p>
      </div>

      {gm.err && !gm.d ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{gm.err}</div> : null}
      {gm.d && gm.d.degraded.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-[12.5px] mb-3">Could not read: {gm.d.degraded.join(' · ')}</div> : null}

      {/* TABS */}
      <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto mb-4">
        {VIEWS.map(v => (
          <button key={v.key} type="button" onClick={() => setView(v.key)} aria-pressed={view === v.key}
            className={`lh-tab px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${view === v.key ? 'lh-tab-on bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
            {v.label}
          </button>
        ))}
      </div>

      {/* ============================== OVERVIEW ============================== */}
      {view === 'overview' ? (
        <div>
          <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-8 gap-2.5 mb-5">
            {rows.filter(r => r.headline).map(r => <Tile key={r.key} row={r} loading={loadingOf(r)} words={words} />)}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
            <LeanSection title="Needs attention" n={sig.attention.length || undefined}>
              <ul className={LIST}>
                {sig.attention.slice(0, 7).map(s => (
                  <li key={s.key} className="flex items-baseline gap-3 px-4 py-2.5">
                    <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-rose-500 translate-y-[-2px]" />
                    <span className="flex-1 text-[13.5px] text-ink">{s.text}</span>
                    <a href={s.href} className={'shrink-0 text-[12.5px] whitespace-nowrap ' + linkCls}>Open →</a>
                  </li>
                ))}
                {!sig.attention.length ? <li className="px-4 py-3 text-[13px] text-muted">{kpi.loading ? 'Loading…' : 'Nothing is off target or sliding in this range.'}</li> : null}
              </ul>
              {sig.attention.length > 7 ? sub(<>And {sig.attention.length - 7} more: each tab shows its own.</>) : null}
              {!Object.keys(targets).length && !tg.loading ? <p className="text-[12px] text-muted mt-1.5 px-1">No targets are set yet, so this list only shows big moves against the previous period. <button type="button" className={linkCls} onClick={() => setEditing(true)}>Set targets</button> to have each KPI checked against your number.</p> : null}
            </LeanSection>
            <LeanSection title="Going well" n={sig.wins.length || undefined}>
              <ul className={LIST}>
                {sig.wins.slice(0, 5).map(s => (
                  <li key={s.key} className="flex items-baseline gap-3 px-4 py-2.5">
                    <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-emerald-500 translate-y-[-2px]" />
                    <span className="flex-1 text-[13.5px] text-ink">{s.text}</span>
                    <a href={s.href} className={'shrink-0 text-[12.5px] whitespace-nowrap ' + linkCls}>Open →</a>
                  </li>
                ))}
                {!sig.wins.length ? <li className="px-4 py-3 text-[13px] text-muted">{kpi.loading ? 'Loading…' : 'No KPI is on a target or up sharply in this range.'}</li> : null}
              </ul>
            </LeanSection>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
            <LeanSection title="Waiting on a decision" right={<span className="text-muted">as of now</span>}>
              <ul className={LIST}>
                {waitingRows.map(r => (
                  <Row key={r.key} wide name={r.label} href={r.href} hint={r.hint} lead={<span className="shrink-0 w-9 text-right text-[15px] font-bold tabular-nums text-ink">{r.n}</span>}>
                    {r.detail ? <span className="text-muted">{r.detail}</span> : null}
                  </Row>
                ))}
                {!waitingRows.length && !stillLoading ? <li className="px-4 py-3 text-[13px] text-muted">Nothing is waiting on a decision.</li> : null}
                {stillLoading ? <li className="px-4 py-2.5 text-[13px] text-muted">Loading…</li> : null}
              </ul>
              {clear.length ? <p className="text-[12px] text-muted mt-1.5 px-1">Clear: {clear.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
              {!stillLoading && unread.length ? <p className="text-[12px] text-amber-700 mt-1 px-1">Could not read: {unread.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
            </LeanSection>
            <LeanSection title="Today" right={<span className="text-muted">{scopeWords}</span>}>
              <ul className={LIST}>
                <Row name="The day" href="/command" hint="Open Today">
                  {!T ? waitRow(kpi, 'today') : <>
                    <Fact v={one(T.occupancy) + '%'}>occupied tonight ({int(T.inHouse)} of {int(T.units)})</Fact>
                    <Fact v={int(T.arrivals)}>arrivals</Fact>
                    <Fact v={int(T.departures)}>departures</Fact>
                    <Fact v={int(T.sameDayTurns)}>same-day turns</Fact>
                    <Fact v={`${int(T.cleansDone)} of ${int(T.cleansScheduled)}`}>cleans done</Fact>
                  </>}
                </Row>
                <Row name="Booked" href="/revenue/sales" hint="Open Revenue: bookings made, against last year">
                  {!S ? waitRow(sales, 'bookings') : <>
                    <Fact v={booked(period('today'))}>{sMoney ? 'today' : 'bookings today'} {vsLy(period('today'))}</Fact>
                    <Fact v={booked(period('week'))}>this week {vsLy(period('week'))}</Fact>
                    <Fact v={booked(period('month'))}>this month {vsLy(period('month'))}</Fact>
                  </>}
                </Row>
              </ul>
              {filtered ? <p className="text-[12px] text-muted mt-1.5 px-1">Booked is the whole portfolio: bookings made are not split by market here.</p> : null}
            </LeanSection>
          </div>
        </div>
      ) : null}

      {/* ============================== REVENUE ============================== */}
      {view === 'revenue' ? (
        <div>
          <LeanSection title="Revenue KPIs">{sub(blurb('revenue'))}{table('revenue')}</LeanSection>
          <LeanSection title="Bookings made" right={<a href="/revenue/sales" className={linkCls}>Revenue →</a>}>
            {sub(<>When the booking was made, against the same days last year. Whole portfolio{filtered ? ', whatever the filter above says' : ''}.</>)}
            <ul className={LIST}>
              <Row name="Booked" href="/revenue/sales" hint="Open Revenue">
                {!S ? waitRow(sales, 'bookings') : <>
                  <Fact v={booked(period('today'))}>today {vsLy(period('today'))}</Fact>
                  <Fact v={booked(period('yesterday'))}>yesterday {vsLy(period('yesterday'))}</Fact>
                  <Fact v={booked(period('week'))}>this week {vsLy(period('week'))}</Fact>
                  <Fact v={booked(period('month'))}>this month {vsLy(period('month'))}</Fact>
                </>}
              </Row>
              <Row name="Pace" href="/revenue/sales" hint="Open Revenue: units behind pace">
                {!S?.pace ? waitRow(sales, 'the pace') : <>
                  <Fact v={int(S.pace.nights30)}>nights booked, next 30 days{num(S.pace.pct30) != null ? <> (<span className={S.pace.pct30 >= 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{pctText(S.pace.pct30)}</span> vs last year, same units)</> : null}</Fact>
                  <Fact v={int(S.pace.nights60)}>next 60 days</Fact>
                  <Fact v={int((num(S.pace.behind) || 0) + (num(S.pace.cold) || 0))}>units behind pace</Fact>
                  {num(S.directShare) != null ? <Fact v={one(S.directShare * 100) + '%'}>booked direct</Fact> : null}
                </>}
              </Row>
            </ul>
          </LeanSection>
          <LeanSection title="On the books">{sub('The months ahead, as booked today. Whole portfolio.')}<SortTable cols={moCols} rows={months} rowKey={r => r.month} empty={sales.loading ? 'Loading…' : 'Could not read the months ahead just now.'} /></LeanSection>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
            <LeanSection title="By channel">{sub('Nights stayed in the range, by where the booking came from. Click a heading to sort.')}<SortTable cols={chCols} rows={channels} rowKey={r => r.channel} initial="revenue" empty={kpi.loading ? 'Loading…' : undefined} /></LeanSection>
            {market === MARKET_ALL && !building
              ? <LeanSection title="By market">{sub('Click a market to filter the whole dashboard to it.')}<SortTable cols={mktCols} rows={byMarket} rowKey={r => r.market} initial="revenue" empty={kpi.loading ? 'Loading…' : undefined} /></LeanSection>
              : null}
          </div>
          <LeanSection title="By building">{sub('Click a building to filter the whole dashboard to it; click a heading to sort.')}<SortTable cols={bldCols} rows={byBuilding} rowKey={r => r.building} initial="revenue" empty={kpi.loading ? 'Loading…' : undefined} /></LeanSection>
        </div>
      ) : null}

      {/* ============================== GUESTS ============================== */}
      {view === 'guests' ? (
        <div>
          <LeanSection title="Guest KPIs">{sub(blurb('guests'))}{table('guests')}</LeanSection>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
            <LeanSection title="Reviews by channel" right={<a href="/reviews" className={linkCls}>Reviews →</a>}><SortTable cols={rchCols} rows={rch} rowKey={r => r.channel} empty={rev.loading ? 'Loading…' : undefined} /></LeanSection>
            <LeanSection title="Reviews by month"><SortTable cols={rmoCols} rows={rmo} rowKey={r => r.month} empty={rev.loading ? 'Loading…' : undefined} /></LeanSection>
          </div>
          <LeanSection title="The guest team, last 7 days"><ul className={LIST}>{teamLine('ccs')}{teamLine('reviews')}</ul></LeanSection>
        </div>
      ) : null}

      {/* ============================== OPERATIONS ============================== */}
      {view === 'operations' ? (
        <div>
          <LeanSection title="Operations KPIs">{sub(blurb('operations'))}{table('operations')}</LeanSection>
          <LeanSection title="Today" right={<a href="/command" className={linkCls}>Today →</a>}>
            <ul className={LIST}>
              <Row name="The day" href="/command" hint="Open Today">
                {!T ? waitRow(kpi, 'today') : <>
                  <Fact v={int(T.arrivals)}>arrivals</Fact><Fact v={int(T.departures)}>departures</Fact><Fact v={int(T.sameDayTurns)}>same-day turns</Fact>
                  <Fact v={`${int(T.cleansDone)} of ${int(T.cleansScheduled)}`}>cleans done</Fact><Fact v={int(T.openGlitches)}>open guest issues</Fact><Fact v={int(T.arrivals7)}>arrivals in the next 7 days</Fact>
                </>}
              </Row>
            </ul>
          </LeanSection>
          <LeanSection title="The field teams, last 7 days" right={score.d?.week?.label ? <span className="text-muted">{score.d.week.label}</span> : undefined}>
            <ul className={LIST}>{teamLine('housekeeping')}{teamLine('maintenance')}{teamLine('inspections')}</ul>
            <p className="text-[12px] text-muted mt-1.5 px-1"><a href="/buildings/map" className={linkCls}>Calendar & map →</a><span className="mx-2">·</span><a href="/schedule" className={linkCls}>Schedule →</a></p>
          </LeanSection>
        </div>
      ) : null}

      {/* ============================== LISTINGS ============================== */}
      {view === 'listings' ? (
        <div>
          <LeanSection title="Listing KPIs" right={<a href="/admin" className={linkCls}>Listing desk →</a>}>{sub(<>{blurb('listings')} Counts are as of now and follow the market and building filter, not the date range.</>)}{table('listings')}</LeanSection>
          <LeanSection title={`New listings, last ${LG?.windowDays || 90} days`}
            right={LG && LG.fresh.length ? <LeanPick<ListView> size="sm" title="Which new listings to show" value={listView} onPick={setListView}
              options={[{ v: 'look', label: `To look at ${look.length}` }, { v: 'all', label: `All ${LG.fresh.length}` }]} /> : undefined}>
            {!LG ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the listings just now.'}</LeanEmpty>
              : !LG.fresh.length ? <LeanEmpty>No listing was created in the last {LG.windowDays} days{filtered ? ' in ' + scopeWords : ''}.</LeanEmpty>
                : (listView === 'all' ? LG.fresh : look).length ? <ListingsTable rows={listView === 'all' ? LG.fresh : look} />
                  : <LeanEmpty>All {LG.fresh.length} new listings are live and have a booking.</LeanEmpty>}
            {LG && LG.fresh.length ? <p className="text-[12px] text-muted mt-1.5 px-1">{listView === 'look' ? 'Not live, or live with no booking yet. ' : ''}Live means active and listed in Guesty with at least one channel connected; days count from when the listing was created in Guesty.</p> : null}
          </LeanSection>
          <LeanSection title="Not bookable" n={LG ? LG.stuck.length : undefined}>
            {sub('Active in Guesty, but a guest cannot book it: any age, oldest first.')}
            {!LG ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the listings just now.'}</LeanEmpty> : LG.stuck.length ? <ListingsTable rows={LG.stuck.slice(0, 60)} /> : <LeanEmpty>Every active listing{filtered ? ' in ' + scopeWords : ''} can be booked.</LeanEmpty>}
          </LeanSection>
          <LeanSection title="The admin team, last 7 days"><ul className={LIST}>{teamLine('admin')}</ul></LeanSection>
        </div>
      ) : null}

      {/* ============================== OWNERS ============================== */}
      {view === 'owners' ? (
        <div>
          <LeanSection title="Owner KPIs">{sub(<>{blurb('owners')} As of now, whole portfolio.</>)}{table('owners')}</LeanSection>
          <LeanSection title="Owner onboarding" n={ob ? ob.open : undefined} right={<a href="/owner-onboarding" className={linkCls}>Owner onboarding →</a>}>
            {!ob ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the onboardings just now.'}</LeanEmpty>
              : ob.rows.filter(r => !r.live).length ? <OnboardTable rows={ob.rows.filter(r => !r.live)} /> : <LeanEmpty>No owner onboarding is open.</LeanEmpty>}
          </LeanSection>
          <LeanSection title="Owner work">
            <ul className={LIST}>
              <Row name="Statements" href="/owner-audit" hint="Open Statements: review, approve, sign off">{q?.statements ? <><Fact v={int(q.statements.action)}>need action</Fact><Fact v={int(q.statements.review)}>to review</Fact></> : waitRow(gm, 'the statements')}</Row>
              <Row name="Claims" href="/claims" hint="Open Claims">{tiles?.claims ? <><Fact v={int(tiles.claims.open)}>open</Fact><Fact v={int(tiles.claims.dueSoon)} rose={(num(tiles.claims.dueSoon) || 0) > 0}>due soon</Fact><Fact v={int(tiles.claims.review)}>in review</Fact></> : waitRow(day, 'the claims')}</Row>
              <Row name="Owner reports" href="/reports" hint="Open Owner reports">{<span className="text-muted">Build, review and send the monthly owner reviews.</span>}</Row>
              <Row name="Billing" href="/billing" hint="Open Billing">{<span className="text-muted">Billable work against owner statements.</span>}</Row>
            </ul>
          </LeanSection>
        </div>
      ) : null}

      {/* ============================== TEAM ============================== */}
      {view === 'team' ? (
        <div>
          <LeanSection title="Payroll" right={<a href="/labor" className={linkCls}>Team →</a>}>{sub(<>{blurb('team')} These are read beside the work, never scored as a miss.</>)}{table('team')}</LeanSection>
          <LeanSection title="Every team, last 7 days" right={score.d?.week?.label ? <span className="text-muted">{score.d.week.label}</span> : undefined}>
            <ul className={LIST}>{TEAMS.map(t => teamLine(t.key))}</ul>
            <p className="text-[12px] text-muted mt-1.5 px-1"><a href="/training" className={linkCls}>Team portals →</a><span className="mx-2">·</span><a href="/scoreboard" className={linkCls}>Scorecards →</a><span className="mx-2">·</span><a href="/labor" className={linkCls}>Labor →</a></p>
          </LeanSection>
        </div>
      ) : null}

      <p className="text-[11px] text-muted px-1 mt-2">
        {KPIS.length} KPIs tracked. Ranged numbers follow the filters above; numbers marked “now” are counts at this moment.
        {gm.d ? <> Listings, onboarding and the decision counts were read at {new Date(gm.d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET.</> : null}
      </p>
    </div>
  )
}
