'use client'
// THE GM DASHBOARD, THIRD BUILD (Jon, 2026-12-07 9:36 PM, of the second: "Hate it … do a full rebuild,
// make it amazing, robust and easy to see and understand").
//
// WHAT WAS WRONG WITH THE SECOND. It was a spreadsheet: forty rows of figures over seven tabs, and
// nothing on it that could be SEEN. A number with no history cannot say whether things are getting
// better, and a table cannot be read in ten seconds. So this one is built the other way round:
//
//   THE READ      the period in plain sentences, and what to watch. Read it and you know.
//   SIX NUMBERS   each with its change and its trend line, the period before faint behind it.
//   THE CHART     the number you pick, drawn by day, week or month against the period before.
//   NEEDS YOU     what is waiting on a decision, each a link to the page that handles it.
//   AHEAD         the nights already booked for the next six weeks.
//   WHERE         channels, markets and buildings as bars: compare by looking, click to filter.
//   THE AREAS     guests, operations, listings, owners, team: a few lines each, shares as meters.
//
// Every table that was the page before is still here, one click away (All KPIs, Listings,
// Onboarding), and targets are set there. Filters (range, market, building) drive it all.
//
// WHERE THE NUMBERS COME FROM. Nothing is worked out on this page. The trend is the KPI board's own
// rules run once per day, week or month (lib/kpi.ts `series`), so a line can never disagree with the
// figure above it. Reviews by day are the reviews board's. The nights ahead are the calendar's.
// A number still loading is "…"; one that could not be read is a dash; a missing point breaks the
// line. Never a zero. No drop-downs.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { LeanHead, LeanSection, LeanEmpty, LeanPick, IconBtn } from '@/components/lean'
import { TEAMS } from '@/lib/scorecards-core'
import { listingBoard, pctText, moneyText } from '@/lib/gm-home-core'
import { KPIS, TABS, RANGES, kpiRows, signals, readout, rangeDates, fmtValue, type TabKey, type RangeKey, type KpiRow, type Fmt } from '@/lib/gm-kpis'
import { addDays, bucketWords, dayLabel, prevIndex, trailing, nightsAhead, aheadShare, type Bucket, type Grain, type Num } from '@/lib/gm-series'
import type { GmHome as GmData } from '@/lib/gm-home'
import { KpiTable, Fact, Row, LIST, ListingsTable, OnboardTable, Change, TargetMark, chip, fmtDay } from '@/components/GmParts'
import { GmBoard } from '@/components/GmBoard'
import { MailInbox } from '@/components/MailInbox'
import { TrendChart, TrendKey, Spark, Meter, Bar, Split, type TrendPoint } from '@/components/GmCharts'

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
const MARKET_ALL = 'all'
const linkCls = 'font-semibold text-brand-700 hover:underline'
const CARD = 'rounded-2xl border border-line bg-white'
const EYEBROW = 'text-[10.5px] uppercase tracking-wider font-semibold text-muted'
const waitRow = (b: Block<any>, what: string) => <span className="text-muted">{b.loading ? 'Loading…' : `Could not read ${what} just now.`}</span>

const CHANNEL: Record<string, string> = { airbnb2: 'Airbnb', airbnb: 'Airbnb', 'booking.com': 'Booking.com', bookingcom: 'Booking.com', expedia: 'Expedia', vrbo: 'Vrbo', homeaway2: 'Vrbo', homeaway: 'Vrbo', 'be-api': 'Website', website: 'Website', manual: 'Direct', direct: 'Direct', google: 'Google', homesvillasbymarriott: 'Homes & Villas by Marriott', bluegroundnestpick: 'Blueground / Nestpick' }
/** The channel as a person says it. One Guesty has no name for here keeps its own, capitalised. */
const channelWords = (raw: string): string => { const k = raw.trim().toLowerCase(); return CHANNEL[k] || (raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Unknown') }

type View = 'desk' | 'inbox' | 'dashboard' | 'kpis' | 'listings' | 'owners'
const VIEWS: { key: View; label: string; hint: string }[] = [
  // Jon only (the page passes desk=true for the owner's login; /api/gm/desk checks it again on every call).
  { key: 'desk', label: 'Desk', hint: 'Your one board: email, your cards and the agent asks, by what is due' },
  // Jon only, like the Desk (GM desk spec step 1, 12-29): his own Gmail, read live; /api/mail checks the login on every call.
  { key: 'inbox', label: 'Inbox', hint: 'Your email: folders, search and attachments, read straight from Gmail' },
  { key: 'dashboard', label: 'Dashboard', hint: 'The business at a glance' },
  { key: 'kpis', label: 'All KPIs & targets', hint: 'Every KPI in a table, and where targets are set' },
  { key: 'listings', label: 'Listings', hint: 'New listings and the ones a guest cannot book' },
  { key: 'owners', label: 'Onboarding & owners', hint: 'Owner onboardings, statements and claims' },
]

// ---- What can be charted ----
type MetricKey = 'revenue' | 'occupancy' | 'adr' | 'revpar' | 'review_avg' | 'completion' | 'issues_opened' | 'departure_cleans'
type Metric = { key: MetricKey; short: string; field: string; fmt: Fmt; zero?: boolean; cap?: number; sum?: boolean; card?: boolean; lineTarget?: boolean }
const METRICS: Metric[] = [
  { key: 'revenue', short: 'Revenue', field: 'revenue', fmt: 'money', zero: true, sum: true, card: true },
  { key: 'occupancy', short: 'Occupancy', field: 'occupancy', fmt: 'pct', cap: 100, card: true, lineTarget: true },
  { key: 'adr', short: 'ADR', field: 'adr', fmt: 'money', card: true, lineTarget: true },
  { key: 'revpar', short: 'RevPAR', field: 'revpar', fmt: 'money', card: true, lineTarget: true },
  { key: 'review_avg', short: 'Review score', field: 'reviews', fmt: 'score', cap: 5, card: true, lineTarget: true },
  { key: 'completion', short: 'Work completed', field: 'completion', fmt: 'pct', cap: 100, card: true, lineTarget: true },
  { key: 'issues_opened', short: 'Guest issues', field: 'issues', fmt: 'num', zero: true, sum: true },
  { key: 'departure_cleans', short: 'Departure cleans', field: 'cleans', fmt: 'num', zero: true, sum: true },
]
const GRAIN_WORD: Record<Grain, string> = { day: 'by day', week: 'by week', month: 'by month' }
/** Axis and hover text: short for money so "$31.2k" fits beside the line. */
const axisText = (fmt: Fmt) => (v: number): string => (fmt === 'score' ? (Math.round(v * 100) / 100).toString() : fmt === 'pct' ? Math.round(v * 10) / 10 + '%' : fmtValue(fmt, v))

type QueueRow = { key: string; label: string; n: number | null; detail?: string; href: string; hint: string; loading: boolean }
type ListView = 'look' | 'all'
type Bld = { building: string; occupancy: number | null; nights: number | null; revenue: number | null; rate: number | null; done: number | null }
type BldSort = 'revenue' | 'occupancy' | 'rate' | 'nights' | 'done' | 'building'

/** A titled card. At module level so a re-render of the page never remounts the chart inside it. */
function Panel({ title, right, note, children, className }: { title: string; right?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={CARD + ' p-4 min-w-0 ' + (className || '')}>
      <div className="flex items-baseline justify-between gap-3 mb-0.5"><h2 className={EYEBROW}>{title}</h2>{right ? <div className="text-[12px] shrink-0">{right}</div> : null}</div>
      {note ? <p className="text-[12px] text-muted mb-2">{note}</p> : <div className="mb-2" />}
      {children}
    </section>
  )
}

export function GmHome({ dateLabel, desk = false, mailbox = '' }: { dateLabel: string; desk?: boolean; mailbox?: string }) {
  const today = useMemo(() => todayET(), [])
  const views = useMemo(() => VIEWS.filter(v => (v.key !== 'desk' || desk) && (v.key !== 'inbox' || (desk && !!mailbox))), [desk, mailbox])
  // ---- Filters. Remembered in the address (so a link opens the same view) and on the device. ----
  const [view, setView] = useState<View>(desk ? 'desk' : 'dashboard')
  const [range, setRange] = useState<RangeKey>('30')
  const [cFrom, setCFrom] = useState('')
  const [cTo, setCTo] = useState('')
  const [market, setMarket] = useState(MARKET_ALL)
  const [building, setBuilding] = useState('')
  const [bq, setBq] = useState('')
  const [metric, setMetric] = useState<MetricKey>('revenue')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const saved = JSON.parse(window.localStorage.getItem('gm:filters') || '{}') || {}
      const get = (k: string) => sp.get(k) ?? (typeof saved[k] === 'string' ? saved[k] : null)
      const v = sp.get('tab'); if (v && views.some(x => x.key === v)) setView(v as View)
      const r = get('range'); if (r && (RANGES.some(x => x.key === r) || r === 'custom')) setRange(r as RangeKey)
      const f = get('from'), t = get('to'); if (isYmd(f) && isYmd(t)) { setCFrom(f as string); setCTo(t as string) }
      const m = get('market'); if (m) setMarket(m)
      const b = get('building'); if (b) setBuilding(b)
      const c = get('chart'); if (c && METRICS.some(x => x.key === c)) setMetric(c as MetricKey)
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
      if (metric !== 'revenue') keep.chart = metric
      window.localStorage.setItem('gm:filters', JSON.stringify(keep))
      const u = new URL(window.location.href)
      for (const k of ['range', 'from', 'to', 'market', 'building', 'tab', 'chart']) u.searchParams.delete(k)
      if (range !== '30') for (const k of ['range', 'from', 'to']) if (keep[k]) u.searchParams.set(k, keep[k])
      for (const k of ['market', 'building', 'chart']) if (keep[k]) u.searchParams.set(k, keep[k])
      if (view !== 'dashboard') u.searchParams.set('tab', view)
      window.history.replaceState(null, '', u.toString())
    } catch { /* fine */ }
  }, [ready, view, range, cFrom, cTo, market, building, metric])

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
  const cal = useBlock<any>('/api/schedule/multical?days=42', tick)
  const tg = useBlock<any>('/api/gm/targets', tick)
  const reload = useCallback(() => { setFresh(true); setTick(t => t + 1) }, [])
  const busy = [gm, kpi, rev, sales, score, day, cal].some(b => b.loading)
  const gmD = gm.d || gm.last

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
    const all = gmD?.listings
    if (!all) return null
    const rows = all.rows.filter(r => (market === MARKET_ALL || r.market === market) && (!building || r.building === building))
    return { ...listingBoard(rows, all.windowDays), windowDays: all.windowDays, n: rows.length }
  }, [gmD, market, building])
  const ob = gmD?.onboarding || null
  const q = gmD?.queue

  // ---- Every KPI, read ----
  const showMoney = kpi.d ? kpi.d.moneyHidden !== true : true
  const rows = useMemo(() => kpiRows({ kpi: kpi.d, rev: rev.d, day: day.d, listings: LG?.summary, onboarding: ob, queue: q }, targets, { showMoney }),
    [kpi.d, rev.d, day.d, LG, ob, q, targets, showMoney])
  const R = useMemo(() => { const m: Record<string, KpiRow> = {}; for (const r of rows) m[r.key] = r; return m }, [rows])
  const W = kpi.d?.window
  const words = W && W.prevDays ? `vs the prior ${W.prevDays} days` : 'vs the prior period'
  // On a card the same thing, shorter, so it is never cut off.
  const cardWords = W && W.prevDays ? `vs prior ${W.prevDays} days` : 'vs prior period'
  const sig = useMemo(() => signals(rows, words), [rows, words])
  const read = useMemo(() => readout(rows, words), [rows, words])
  const tabRows = (t: TabKey) => rows.filter(r => r.tab === t)
  const filtered = market !== MARKET_ALL || !!building
  const scopeWords = [market !== MARKET_ALL ? market : '', building].filter(Boolean).join(' · ') || 'All markets'
  const srcLoading = (r: KpiRow) => (r.ranged ? (/review|five|reply|low/.test(r.key) ? rev.loading : kpi.loading) : r.tab === 'listings' ? gm.loading : gm.loading || day.loading)

  // ---- Lists the filters offer ----
  const FL = (kpi.d || kpi.last)?.filters
  const markets: string[] = Array.isArray(FL?.markets) && FL.markets.length ? FL.markets : ['Miami', 'Broward', 'North']
  const allBuildings: string[] = Array.isArray(FL?.buildings) ? FL.buildings : []
  // With a market picked, only that market's buildings are offered (the listings say which market a building is in).
  const inMarket = useMemo(() => {
    if (market === MARKET_ALL || !gmD?.listings) return null
    const set = new Set(gmD.listings.rows.filter(r => r.market === market && r.building).map(r => String(r.building).toLowerCase()))
    return set.size ? set : null
  }, [gmD, market])
  const buildings = inMarket && allBuildings.some(b => inMarket.has(b.toLowerCase())) ? allBuildings.filter(b => inMarket.has(b.toLowerCase())) : allBuildings
  const bMatches = bq.trim() ? buildings.filter(b => b.toLowerCase().includes(bq.trim().toLowerCase())).slice(0, 8) : []

  // ---- The trend: the KPI board's buckets, with reviews laid onto the same buckets ----
  const SR = kpi.d?.series
  const grain: Grain = SR?.grain === 'week' || SR?.grain === 'month' ? SR.grain : 'day'
  const cur: (Bucket & Record<string, any>)[] = useMemo(() => (Array.isArray(SR?.cur) ? SR.cur : []), [SR])
  const prev: (Bucket & Record<string, any>)[] = useMemo(() => (Array.isArray(SR?.prev) ? SR.prev : []), [SR])
  const reviewLine = useMemo((): (number | null)[] => {
    const days: any[] = Array.isArray(rev.d?.byDay) ? rev.d.byDay : []
    if (!cur.length || !days.length) return cur.map(() => null)
    const by: Record<string, { n: number; sum: number }> = {}
    for (const d of days) by[String(d.day)] = { n: num(d.n) || 0, sum: num(d.sum) || 0 }
    const sums: number[] = [], ns: number[] = []
    for (const b of cur) { let s = 0, n = 0; for (let d = b.from; d <= b.to; d = addDays(d, 1)) if (by[d]) { s += by[d].sum; n += by[d].n }; sums.push(s); ns.push(n) }
    // A day has a handful of reviews at most, so a daily line is noise: by day it is the average of the last seven days.
    return grain === 'day' ? trailing(sums, ns, 7) : sums.map((s, i) => (ns[i] > 0 ? s / ns[i] : null))
  }, [rev.d, cur, grain])
  const lineOf = useCallback((m: Metric): { cur: Num[]; prev: Num[] } => {
    if (m.field === 'reviews') return { cur: reviewLine, prev: [] }
    return { cur: cur.map(b => num(b[m.field])), prev: prev.map(b => num(b[m.field])) }
  }, [cur, prev, reviewLine])
  const M = METRICS.find(m => m.key === metric) || METRICS[0]
  const chartPoints: TrendPoint[] = useMemo(() => {
    const ln = lineOf(M)
    return cur.map((b, i) => {
      const j = prevIndex(grain, i, cur.length, prev.length)
      const pb = j == null ? null : prev[j]
      return { label: b.label, words: bucketWords(b), v: ln.cur[i], p: pb && ln.prev.length ? ln.prev[j as number] : null, pWords: pb ? bucketWords(pb) : undefined }
    })
  }, [M, lineOf, cur, prev, grain])
  const anyCardTarget = METRICS.some(m => m.card && R[m.key] && R[m.key].target != null)
  const trendLoading = M.field === 'reviews' ? rev.loading || kpi.loading : kpi.loading

  // ---- The nights ahead (the calendar's own stays and blocks) ----
  const ahead = useMemo(() => {
    const c = cal.d
    if (!c || !Array.isArray(c.units) || !Array.isArray(c.days)) return null
    const units = c.units.filter((u: any) => (market === MARKET_ALL || u.market === market) && (!building || String(u.building).toLowerCase() === building.toLowerCase()))
    const days: string[] = c.days.filter((d: string) => d >= (c.today || today))
    const rowsA = nightsAhead(units, c.stays || [], c.blocks || [], days)
    return { rows: rowsA, units: units.length, n7: aheadShare(rowsA, 7), n14: aheadShare(rowsA, 14), n30: aheadShare(rowsA, 30) }
  }, [cal.d, market, building, today])

  // ---- Pieces several views use ----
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
    { key: 'reviews', label: 'Reviews to reply to', n: num(H?.awaitingReply), detail: H ? join([num(H.lowAwaiting) ? `${H.lowAwaiting} low` : '', num(H.oldestAwaitingDays) ? `oldest ${H.oldestAwaitingDays} days` : '']) : '', href: '/reviews', hint: 'Open Reviews to answer them', loading: rev.loading },
    { key: 'eve', label: 'Eve waiting for a yes', n: q ? q.eveAsks : null, href: '/eve', hint: 'Open Eve to approve or decline what she proposed', loading: gm.loading },
    { key: 'glitches', label: 'Guest issues overdue', n: num(tiles?.glitches?.overdue), detail: tiles?.glitches ? join([`${int(tiles.glitches.open)} open`, num(tiles.glitches.noTask) ? `${tiles.glitches.noTask} with no task` : '']) : '', href: '/glitches', hint: 'Open Glitches', loading: day.loading },
    { key: 'listings', label: 'Listings not bookable', n: LS ? LS.notConnected + LS.unlisted : null, detail: LS ? join([LS.notConnected ? `${LS.notConnected} not connected` : '', LS.unlisted ? `${LS.unlisted} unlisted` : '']) : '', href: '/admin', hint: 'Open the Listing desk', loading: gm.loading },
    { key: 'onboarding', label: 'Onboardings past live date', n: ob ? ob.late : null, detail: ob ? `${ob.open} open` : '', href: '/owner-onboarding', hint: 'Open Owner onboarding', loading: gm.loading },
    { key: 'claims', label: 'Claims due soon', n: num(tiles?.claims?.dueSoon), detail: tiles?.claims ? `${int(tiles.claims.open)} open` : '', href: '/claims', hint: 'Open Claims', loading: day.loading },
    { key: 'unpaid', label: 'Unpaid stays', n: q?.unpaid ? q.unpaid.count : null, detail: q?.unpaid ? join([q.unpaid.inHouse ? `${q.unpaid.inHouse} in house` : '', q.unpaid.today ? `${q.unpaid.today} today` : '', q.unpaid.week ? `${q.unpaid.week} this week` : '']) : '', href: '/command', hint: 'Open Today: unpaid stays are listed there', loading: gm.loading },
    { key: 'tasks', label: 'Tasks overdue', n: q?.tasks ? q.tasks.overdue : null, detail: q?.tasks ? join([`${q.tasks.open} open`, q.tasks.dueThisWeek ? `${q.tasks.dueThisWeek} due this week` : '']) : '', href: '/tasks', hint: 'Open Tasks & Projects', loading: gm.loading },
    { key: 'statements', label: 'Statement items flagged', n: q?.statements ? q.statements.review + q.statements.action : null, detail: q?.statements ? join([q.statements.action ? `${q.statements.action} need action` : '', q.statements.review ? `${q.statements.review} to review` : '']) : '', href: '/owner-audit', hint: 'Open Statements', loading: gm.loading },
  ]
  const waitingRows = queue.filter(r => (r.n || 0) > 0).sort((a, b) => (b.n || 0) - (a.n || 0))
  const clear = queue.filter(r => r.n === 0)
  const unread = queue.filter(r => r.n == null)
  const stillLoading = unread.some(r => r.loading)

  const table = (t: TabKey) => <KpiTable rows={tabRows(t)} loading={t === 'guests' ? kpi.loading || rev.loading : t === 'listings' || t === 'owners' ? gm.loading || day.loading : kpi.loading} words={words} editing={editing} onTarget={saveTarget} saving={saving} />
  const teamLine = (key: string) => {
    const t = TEAMS.find(x => x.key === key); if (!t) return null
    const card = score.d?.week?.teams?.[key] as { completed: { label: string; value: string }[] } | undefined
    return (
      <Row key={key} name={t.label} href={`/scoreboard?team=${key}&period=week`} hint={`Open the ${t.label} scorecard and leaderboard`}>
        {card ? card.completed.filter(c => !/expected time|time in breezeway/i.test(c.label)).slice(0, 4).map(c => <Fact key={c.label} v={c.value}>{c.label.toLowerCase()}</Fact>) : waitRow(score, 'the scorecards')}
      </Row>
    )
  }

  // ---- Where the revenue is: channels, markets, buildings ----
  const channels = useMemo(() => {
    const raw: any[] = Array.isArray(kpi.d?.revenue?.channels) ? kpi.d.revenue.channels : []
    const by: Record<string, { name: string; nights: number; revenue: number | null }> = {}
    for (const c of raw) {
      const name = channelWords(String(c.channel))
      const r = num(c.revenue)
      if (!by[name]) by[name] = { name, nights: 0, revenue: r == null ? null : 0 }
      by[name].nights += num(c.nights) || 0
      if (r != null) by[name].revenue = (by[name].revenue || 0) + r
    }
    const list = Object.keys(by).map(k => by[k])
    const useRev = showMoney && list.some(c => (c.revenue || 0) > 0)
    const size = (c: { nights: number; revenue: number | null }) => (useRev ? c.revenue || 0 : c.nights)
    const sum = list.reduce((s, c) => s + size(c), 0)
    return { useRev, rows: list.sort((a, b) => size(b) - size(a)).map(c => ({ ...c, share: sum > 0 ? (size(c) / sum) * 100 : null, size: size(c) })) }
  }, [kpi.d, showMoney])
  const mkts: { market: string; units: number | null; occupancy: number | null; revenue: number | null; nights: number | null }[] = Array.isArray(kpi.d?.work?.byMarket)
    ? kpi.d.work.byMarket.map((m: any) => ({ market: String(m.market), units: num(m.units), occupancy: num(m.occupancy), revenue: num(m.revenue), nights: num(m.nights) })).filter((m: any) => (m.units || 0) > 0 || (m.nights || 0) > 0) : []
  const [bSort, setBSort] = useState<BldSort>('revenue')
  const blds: Bld[] = useMemo(() => {
    const raw: any[] = Array.isArray(kpi.d?.work?.byBuilding) ? kpi.d.work.byBuilding : []
    const list: Bld[] = raw.map(b => { const nights = num(b.nights), revenue = num(b.revenue); return { building: String(b.building), occupancy: num(b.occupancy), nights, revenue, rate: revenue != null && nights ? revenue / nights : null, done: num(b.done) } })
      .filter(b => (b.nights || 0) > 0)
    const val = (b: Bld): number | string => (bSort === 'building' ? b.building.toLowerCase() : (b[bSort] ?? -1))
    return list.sort((a, b) => { const x = val(a), y = val(b); return typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : (y as number) - (x as number) })
  }, [kpi.d, bSort])
  const bMax = { revenue: Math.max(1, ...blds.map(b => b.revenue || 0)), rate: Math.max(1, ...blds.map(b => b.rate || 0)) }
  const portfolioRate = R.adr && R.adr.value != null ? R.adr.value : null

  const sub = (children: ReactNode) => <p className="text-[12.5px] text-muted mb-2 -mt-1 px-0.5">{children}</p>
  /** One figure in an area card: label, value and change on a line; a share also gets a meter under it. */
  const stat = (k: string, label?: string) => {
    const r = R[k]
    if (!r) return null
    const off = r.status === 'off'
    const wait = r.value == null ? (r.hidden ? 'hidden' : srcLoading(r) ? '…' : '—') : null
    return (
      <a key={k} href={r.href} title={r.hint + (r.target != null ? ` · target ${fmtValue(r.fmt, r.target)}` : '')} className="block py-1.5 group">
        <div className="flex items-baseline gap-2">
          <span className="flex-1 min-w-0 truncate text-[13px] text-ink/85 group-hover:text-brand-700">{label || r.label}</span>
          {!wait && r.delta != null ? <span className="text-[11.5px] shrink-0"><Change row={r} /></span> : null}
          <span className={'shrink-0 tabular-nums font-bold text-[14px] ' + (wait ? 'text-muted font-semibold' : off ? 'text-rose-700' : 'text-ink')}>{wait ?? fmtValue(r.fmt, r.value)}</span>
        </div>
        {r.fmt === 'pct' && !r.quiet ? <div className="mt-1.5"><Meter pct={r.value} target={r.target} miss={off} /></div> : null}
      </a>
    )
  }

  return (
    <div>
      {/* On a phone the Inbox tab starts at the mail: the title row and Set targets step aside (GM desk 12-29). */}
      <div className={view === 'inbox' ? 'hidden md:block' : undefined}>
      <LeanHead title="GM dashboard" sub={view === 'inbox' ? undefined : dateLabel}>
        {view === 'inbox' ? null : <>
        <button type="button" className={chip(editing && view === 'kpis')} onClick={() => { if (view === 'kpis' && editing) setEditing(false); else { setView('kpis'); setEditing(true) } setTMsg(null) }} title="Type a target for any KPI; it is saved for everyone who opens this dashboard">{editing && view === 'kpis' ? 'Done setting targets' : 'Set targets'}</button>
        <IconBtn title="Reload every number" onClick={reload}>{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</IconBtn>
        </>}
      </LeanHead>
      </div>

      {/* FILTERS (not on the desk: it has no range or market) */}
      {view !== 'desk' && view !== 'inbox' ? (<>
      <div className={CARD + ' px-3.5 py-2.5 mb-3 flex flex-wrap items-center gap-x-5 gap-y-2'}>
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGES.map(r => <button key={r.key} type="button" className={chip(range === r.key)} onClick={() => setRange(r.key)}>{r.label}</button>)}
          <span className="inline-flex items-center gap-1.5 ml-1">
            <input type="date" value={cFrom} max={today} onChange={e => { setCFrom(e.target.value); if (isYmd(e.target.value) && isYmd(cTo)) setRange('custom') }} aria-label="From date" title="Your own range: from" className={'rounded-lg border px-2 py-1 text-[12.5px] bg-white ' + (range === 'custom' ? 'border-ink text-ink' : 'border-line text-muted')} />
            <span className="text-muted text-[12px]">to</span>
            <input type="date" value={cTo} max={today} onChange={e => { setCTo(e.target.value); if (isYmd(cFrom) && isYmd(e.target.value)) setRange('custom') }} aria-label="To date" title="Your own range: to" className={'rounded-lg border px-2 py-1 text-[12.5px] bg-white ' + (range === 'custom' ? 'border-ink text-ink' : 'border-line text-muted')} />
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={chip(market === MARKET_ALL)} onClick={() => setMarket(MARKET_ALL)}>All markets</button>
          {markets.map(m => <button key={m} type="button" className={chip(market === m)} onClick={() => { setMarket(m); setBuilding('') }}>{m}</button>)}
          {building
            ? <button type="button" className={chip(true) + ' ml-1'} onClick={() => setBuilding('')} title="Clear the building">{building} ✕</button>
            : <input value={bq} onChange={e => setBq(e.target.value)} placeholder="Building…" aria-label="Find a building" title="Type a building's name to filter to it" className="rounded-lg border border-line bg-white px-2.5 py-1 text-[12.5px] w-28 ml-1" />}
          {!building ? bMatches.map(b => <button key={b} type="button" className={chip(false)} onClick={() => { setBuilding(b); setBq('') }}>{b}</button>) : null}
          {!building && bq.trim() && !bMatches.length ? <span className="text-[12px] text-muted">No building by that name{market !== MARKET_ALL ? ' in ' + market : ''}.</span> : null}
        </div>
      </div>

      {gm.err && !gmD ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{gm.err}</div> : null}
      {gmD && gmD.degraded.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-[12.5px] mb-3">Could not read: {gmD.degraded.join(' · ')}</div> : null}
      {kpi.err && !kpi.loading ? <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-[12.5px] mb-3">Could not read this range just now: {kpi.err} <button type="button" className={linkCls} onClick={reload}>Try again</button></div> : null}
      </>) : null}

      {/* VIEWS */}
      <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto mb-4">
        {views.map(v => (
          <button key={v.key} type="button" onClick={() => setView(v.key)} aria-pressed={view === v.key} title={v.hint}
            className={`lh-tab px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${view === v.key ? 'lh-tab-on bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
            {v.label}
          </button>
        ))}
      </div>

      {view === 'desk' ? <GmBoard /> : null}
      {view === 'inbox' && mailbox ? <MailInbox mailbox={mailbox} needsYou assist /> : null}

      {/* ============================== DASHBOARD ============================== */}
      {view === 'dashboard' ? (
        <div className="space-y-3">
          {/* THE READ */}
          <section className={CARD + ' p-5 grid grid-cols-1 lg:grid-cols-5 gap-x-8 gap-y-4'}>
            <div className="lg:col-span-3 min-w-0">
              <div className={EYEBROW}>{fmtDay(from)} to {fmtDay(to)} · {scopeWords}{W && W.prevFrom ? <span className="normal-case tracking-normal font-normal"> · against {fmtDay(W.prevFrom)} to {fmtDay(W.prevTo)}</span> : null}</div>
              {read.lead
                ? <p className="lh-display text-ink text-[30px] leading-[1.15] mt-2">{read.lead}</p>
                : <p className="lh-display text-muted text-[26px] leading-tight mt-2">{kpi.loading ? 'Reading the numbers…' : 'The numbers for this range could not be read.'}</p>}
              {read.rest.length ? <p className="text-[14px] leading-relaxed text-ink/80 mt-2.5 max-w-[62ch]">{read.rest.join(' ')}</p> : null}
              {T ? (
                <p className="text-[12.5px] text-muted mt-3">
                  <b className="text-ink">Today</b> · {one(T.occupancy)}% occupied tonight · {int(T.arrivals)} arrivals · {int(T.departures)} departures · {int(T.cleansDone)} of {int(T.cleansScheduled)} cleans done
                  {S ? <> · {booked(period('today'))} {sMoney ? 'booked today' : 'bookings today'}</> : null} · <a href="/command" className={linkCls}>Today →</a>
                </p>
              ) : null}
            </div>
            <div className="lg:col-span-2 min-w-0 lg:border-l lg:border-line lg:pl-8">
              <div className={EYEBROW}>Watch</div>
              <ul className="mt-2 space-y-1.5">
                {sig.attention.slice(0, 4).map(s => (
                  <li key={s.key} className="flex items-baseline gap-2.5 text-[13px]">
                    <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-rose-500 -translate-y-[2px]" title="Off target, or moved the wrong way" />
                    <a href={s.href} className="text-ink hover:text-brand-700 hover:underline">{s.text}</a>
                  </li>
                ))}
                {!sig.attention.length ? <li className="text-[13px] text-muted">{kpi.loading ? 'Loading…' : 'Nothing is off target or sliding in this range.'}</li> : null}
              </ul>
              {sig.wins.length ? (
                <>
                  <div className={EYEBROW + ' mt-3.5'}>Going well</div>
                  <ul className="mt-2 space-y-1.5">
                    {sig.wins.slice(0, 3).map(s => (
                      <li key={s.key} className="flex items-baseline gap-2.5 text-[13px]">
                        <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-emerald-500 -translate-y-[2px]" title="On target, or moved the right way" />
                        <a href={s.href} className="text-ink hover:text-brand-700 hover:underline">{s.text}</a>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {!Object.keys(targets).length && !tg.loading ? <p className="text-[11.5px] text-muted mt-3">With no targets set, this only catches big moves. <button type="button" className={linkCls} onClick={() => { setView('kpis'); setEditing(true) }}>Set targets</button></p> : null}
            </div>
          </section>

          {/* SIX NUMBERS */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {METRICS.filter(m => m.card).map(m => {
              const r = R[m.key]
              if (!r) return null
              const ln = lineOf(m)
              const loading = srcLoading(r)
              const wait = r.value == null ? (r.hidden ? 'hidden' : loading ? '…' : '—') : null
              const on = metric === m.key
              return (
                <button key={m.key} type="button" onClick={() => setMetric(m.key)} aria-pressed={on} title={`${r.hint}. Click to draw it in the chart below.`}
                  className={CARD + ' flex flex-col items-stretch justify-start text-left px-3.5 pt-3 pb-2 min-w-0 transition-colors ' + (on ? 'border-ink ring-1 ring-ink' : 'hover:border-ink/40')}>
                  <div className={EYEBROW + ' truncate'}>{r.label}</div>
                  <div className={'leading-none font-bold tabular-nums text-ink mt-2 whitespace-nowrap ' + (wait === 'hidden' ? 'text-[15px] text-muted font-semibold' : 'text-[27px]')}>{wait ?? fmtValue(r.fmt, r.value)}</div>
                  <div className="text-[11.5px] mt-1.5 min-h-[17px] truncate">{wait ? null : r.delta != null ? <span title={words}><Change row={r} words={cardWords} /></span> : <span className="text-muted">nothing earlier to compare</span>}</div>
                  {anyCardTarget ? <div className="text-[11.5px] min-h-[17px] truncate">{r.target != null && !wait ? <TargetMark row={r} /> : null}</div> : null}
                  <div className="mt-auto pt-1.5 -mx-1"><Spark cur={ln.cur} prev={ln.prev} zero={m.zero} tone={r.trend === 1 ? 'good' : r.trend === -1 ? 'bad' : 'ink'} title={`${r.label} ${GRAIN_WORD[grain]}, ${fmtDay(from)} to ${fmtDay(to)}${ln.prev.some(v => v != null) ? '; the dashed line is the period before' : ''}`} /></div>
                </button>
              )
            })}
          </div>

          {/* THE CHART + NEEDS YOU */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
            <section className={CARD + ' p-4 xl:col-span-2 min-w-0'}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-[15px] font-bold text-ink">{R[M.key]?.label || M.short} <span className="font-normal text-muted">{GRAIN_WORD[grain]}</span></h2>
                <TrendKey now={`${fmtDay(from)} to ${fmtDay(to)}`} then={M.field !== 'reviews' && prev.length && W?.prevFrom ? `${fmtDay(W.prevFrom)} to ${fmtDay(W.prevTo)}` : null} target={M.lineTarget && R[M.key]?.target != null ? 'your target' : null} />
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2 mb-1">
                {METRICS.map(m => <button key={m.key} type="button" onClick={() => setMetric(m.key)} className={chip(metric === m.key) + ' !py-0.5 !text-[12px]'} title={`Draw ${m.short.toLowerCase()}`}>{m.short}</button>)}
              </div>
              <TrendChart height={330} points={chartPoints} fmt={axisText(M.fmt)} zero={M.zero} cap={M.cap} target={M.lineTarget ? R[M.key]?.target : null}
                empty={trendLoading ? 'Loading…' : R[M.key]?.hidden ? 'Amounts are hidden for you.' : 'Nothing to draw for this range yet.'} />
              <p className="text-[11.5px] text-muted mt-1">
                {M.field === 'reviews' ? (grain === 'day' ? 'Average of the last seven days of reviews at each point: a single day has too few reviews to read.' : 'Average of the reviews that came in during each point.')
                  : M.sum ? `Each point is the total for that ${grain}.` : `Each point is the rate for that ${grain}.`}
                {grain !== 'day' && cur.some(b => b.partial) ? ' A point marked with a number of days is a short one.' : ''}
                {M.key === 'completion' ? ' Today is left off until the day is done.' : ''}
              </p>
            </section>

            <section className={CARD + ' p-4 min-w-0'}>
              <div className="flex items-baseline justify-between gap-3"><h2 className="text-[15px] font-bold text-ink">Needs you</h2><span className="text-[12px] text-muted">as of now</span></div>
              <ul className="mt-2 divide-y divide-line/70">
                {waitingRows.slice(0, 8).map(r => (
                  <li key={r.key}>
                    <a href={r.href} title={r.hint} className="flex items-baseline gap-3 py-2 group">
                      <span className="shrink-0 w-9 text-right text-[19px] leading-none font-bold tabular-nums text-ink">{r.n}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13.5px] font-semibold text-ink group-hover:text-brand-700 truncate">{r.label}</span>
                        {r.detail ? <span className="block text-[12px] text-muted truncate">{r.detail}</span> : null}
                      </span>
                      <span className="shrink-0 text-[12.5px] text-brand-700 font-semibold">→</span>
                    </a>
                  </li>
                ))}
                {!waitingRows.length && !stillLoading ? <li className="py-3 text-[13px] text-muted">Nothing is waiting on a decision.</li> : null}
                {stillLoading ? <li className="py-2.5 text-[13px] text-muted">Loading…</li> : null}
              </ul>
              {clear.length ? <p className="text-[11.5px] text-muted mt-2">Clear: {clear.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
              {!stillLoading && unread.length ? <p className="text-[11.5px] text-amber-700 mt-1">Could not read: {unread.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
            </section>
          </div>

          {/* AHEAD + CHANNELS + MARKETS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
            <Panel title="On the books, next six weeks" right={<a href="/buildings/map" className={linkCls}>Calendar →</a>} note="Share of nights already booked. It fills in as bookings come.">
              {!ahead ? <p className="text-[13px] text-muted py-6">{cal.loading ? 'Loading…' : 'Could not read the calendar just now.'}</p> : !ahead.units ? <p className="text-[13px] text-muted py-6">No calendar units match {scopeWords}.</p> : (
                <>
                  <div className="flex gap-6 mb-1">
                    {([['7 nights', ahead.n7], ['14 nights', ahead.n14], ['30 nights', ahead.n30]] as [string, number | null][]).map(([l, v]) => (
                      <div key={l}><div className="text-[22px] leading-none font-bold tabular-nums text-ink">{v == null ? '—' : one(v) + '%'}</div><div className="text-[11.5px] text-muted mt-1">next {l}</div></div>
                    ))}
                  </div>
                  <TrendChart height={150} points={ahead.rows.map(r => ({ label: dayLabel(r.day), words: dayLabel(r.day) + (r.day === today ? ' (tonight)' : ''), v: r.pct }))} fmt={v => Math.round(v) + '%'} zero cap={100} nowWord={`Booked, of ${ahead.units} units`} />
                  {!filtered && S?.pace && num(S.pace.pct30) != null ? <p className="text-[11.5px] text-muted mt-1">{int(S.pace.nights30)} nights booked for the next 30 days, <span className={S.pace.pct30 >= 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{pctText(S.pace.pct30)}</span> on the same units a year ago.</p> : null}
                </>
              )}
            </Panel>

            <Panel title="Where it comes from" right={<a href="/revenue/sales" className={linkCls}>Revenue →</a>} note={channels.useRev ? 'Share of revenue from nights stayed in this range, by channel.' : 'Share of nights stayed in this range, by channel.'}>
              {!channels.rows.length ? <p className="text-[13px] text-muted py-6">{kpi.loading ? 'Loading…' : 'No stays in this range.'}</p> : (
                <ul className="space-y-2">
                  {channels.rows.slice(0, 7).map((c, i) => (
                    <li key={c.name} className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_auto] items-center gap-3 text-[13px]">
                      <span className="truncate text-ink/85" title={c.name}>{c.name}</span>
                      <Bar frac={c.share == null ? 0 : c.share / (channels.rows[0].share || 1)} tone={i === 0 ? 'brand' : 'ink'} title={`${c.name}: ${int(c.nights)} nights`}>{c.share == null ? '—' : one(c.share) + '%'}</Bar>
                      <span className="tabular-nums text-muted w-[58px] text-right">{channels.useRev ? moneyText(c.revenue) : int(c.nights)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {channels.rows.length > 7 ? <p className="text-[11.5px] text-muted mt-2">And {channels.rows.length - 7} smaller channels.</p> : null}
            </Panel>

            <Panel title={market === MARKET_ALL && !building ? 'By market' : 'This view'} right={filtered ? <button type="button" className={linkCls} onClick={() => { setMarket(MARKET_ALL); setBuilding('') }}>All markets →</button> : undefined} note={market === MARKET_ALL && !building ? 'Click a market to filter the whole dashboard to it.' : `Filtered to ${scopeWords}.`} className="lg:col-span-2 xl:col-span-1">
              {!mkts.length ? <p className="text-[13px] text-muted py-6">{kpi.loading ? 'Loading…' : 'No stays in this range.'}</p> : (
                <ul className="space-y-3.5">
                  {mkts.map(m => (
                    <li key={m.market}>
                      <div className="flex items-baseline gap-2">
                        <button type="button" onClick={() => { setMarket(m.market); setBuilding('') }} title={`Filter the dashboard to ${m.market}`} className="text-[14px] font-bold text-ink hover:text-brand-700 hover:underline">{m.market}</button>
                        <span className="text-[12px] text-muted">{int(m.units)} units</span>
                        <span className="ml-auto text-[13px] tabular-nums"><b className="text-ink">{m.occupancy == null ? '—' : one(m.occupancy) + '%'}</b> <span className="text-muted">occupied</span></span>
                      </div>
                      <div className="mt-1.5"><Meter pct={m.occupancy} target={R.occupancy?.target} title={`${m.market}: ${m.occupancy == null ? 'no' : one(m.occupancy) + '%'} occupancy over the range`} /></div>
                      <div className="text-[12px] text-muted mt-1.5 tabular-nums">{showMoney ? <><b className="text-ink">{moneyText(m.revenue)}</b> revenue · {m.revenue != null && m.nights ? moneyText(m.revenue / m.nights) : '—'} a night · </> : null}{int(m.nights)} nights</div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          {/* BUILDINGS */}
          {!building ? (
            <section className={CARD + ' p-4'}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-2">
                <h2 className="text-[15px] font-bold text-ink">Buildings</h2>
                <p className="text-[12px] text-muted">Click a building to filter the dashboard to it; click a heading to sort.</p>
              </div>
              {!blds.length ? <p className="text-[13px] text-muted py-4">{kpi.loading ? 'Loading…' : 'No stays in this range.'}</p> : (
                <div className="overflow-x-auto">
                  <div className="min-w-[640px]">
                    <div className={'grid grid-cols-[minmax(7rem,1.1fr)_1.6fr_1.6fr_5.5rem_4rem_4.5rem] gap-x-4 px-1 pb-1.5 border-b border-line ' + EYEBROW}>
                      {([['building', 'Building', ''], ['occupancy', 'Occupancy', ''], ['revenue', 'Revenue', ''], ['rate', 'A night', 'Revenue for each night stayed. A mark means above the portfolio average rate.'], ['nights', 'Nights', ''], ['done', 'Tasks done', 'Cleans, maintenance and inspections finished in the range']] as [BldSort, string, string][]).map(([k, l, t], i) => (
                        <button key={k} type="button" onClick={() => setBSort(k)} title={t || `Sort by ${l.toLowerCase()}`} className={'uppercase tracking-wider hover:text-ink ' + (i >= 3 ? 'text-right ' : 'text-left ') + (bSort === k ? 'text-ink' : '')}>{l}{bSort === k ? ' ↓' : ''}</button>
                      ))}
                    </div>
                    {blds.map(b => (
                      <div key={b.building} className="grid grid-cols-[minmax(7rem,1.1fr)_1.6fr_1.6fr_5.5rem_4rem_4.5rem] gap-x-4 items-center px-1 py-[7px] border-b border-line/60 last:border-0 text-[13px]">
                        <button type="button" onClick={() => { setBuilding(b.building); setBq('') }} title={`Filter the dashboard to ${b.building}`} className="text-left font-semibold text-ink hover:text-brand-700 hover:underline truncate">{b.building}</button>
                        <Bar frac={b.occupancy == null ? 0 : b.occupancy / 100} tone="soft" title={`${b.building}: ${b.occupancy == null ? 'no' : one(b.occupancy) + '%'} occupancy`}>{b.occupancy == null ? '—' : one(b.occupancy) + '%'}</Bar>
                        {showMoney ? <Bar frac={(b.revenue || 0) / bMax.revenue} tone="brand" title={`${b.building}: ${moneyText(b.revenue)} revenue`}>{moneyText(b.revenue)}</Bar> : <span className="text-muted text-right">hidden</span>}
                        <span className="text-right tabular-nums text-ink">{showMoney ? (b.rate == null ? '—' : <>{portfolioRate != null && b.rate > portfolioRate ? <span className="text-brand-600 mr-1" title={`Above the portfolio average rate of ${moneyText(portfolioRate)}`}>▲</span> : null}{moneyText(b.rate)}</>) : <span className="text-muted">hidden</span>}</span>
                        <span className="text-right tabular-nums text-ink/80">{int(b.nights)}</span>
                        <span className="text-right tabular-nums text-ink/80">{int(b.done)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : null}

          {/* THE AREAS */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <Panel title="Guests" right={<a href="/reviews" className={linkCls}>Reviews →</a>}>
              <div className="divide-y divide-line/60">
                {stat('five_star')}{stat('reply_coverage')}{stat('happy', 'Happy threads')}{stat('welcome_calls', 'Welcome calls')}{stat('issues_opened', 'Guest issues')}{stat('low_reviews')}
              </div>
            </Panel>
            <Panel title="Operations" right={<a href="/schedule" className={linkCls}>Schedule →</a>}>
              <div className="divide-y divide-line/60">
                {stat('completion')}{stat('on_time')}{stat('departure_cleans')}{stat('maintenance', 'Maintenance done')}{stat('inspections', 'Inspections done')}{stat('issues_overdue')}
              </div>
            </Panel>
            <Panel title="Listings" right={<button type="button" className={linkCls} onClick={() => setView('listings')}>See them →</button>}>
              {LS ? (
                <div className="mb-2">
                  <Split parts={[{ label: 'live', n: LS.live, cls: 'bg-emerald-500' }, { label: 'not connected to a channel', n: LS.notConnected, cls: 'bg-rose-500' }, { label: 'unlisted', n: LS.unlisted, cls: 'bg-amber-400' }]} />
                  <p className="text-[11.5px] text-muted mt-1.5">{LS.live} of {LS.active} active listings can be booked.</p>
                </div>
              ) : null}
              <div className="divide-y divide-line/60">
                {stat('live')}{stat('not_connected')}{stat('unlisted')}{stat('new_listings')}{stat('first_booking')}
              </div>
            </Panel>
            <Panel title="Owners" right={<button type="button" className={linkCls} onClick={() => setView('owners')}>See them →</button>}>
              <div className="divide-y divide-line/60">
                {stat('onboarding_open')}{stat('onboarding_late')}{stat('statements_flagged')}{stat('claims_open')}{stat('claims_due')}{stat('unpaid')}
              </div>
            </Panel>
          </div>

          {/* THE TEAMS' WEEK */}
          <section>
            <div className="flex items-baseline justify-between gap-3 px-1 mb-1.5"><h2 className={EYEBROW}>Payroll, and every team&rsquo;s last 7 days{score.d?.week?.label ? <span className="normal-case tracking-normal font-normal"> · {score.d.week.label}</span> : null}</h2><a href="/scoreboard" className={'text-[12px] ' + linkCls}>Scorecards →</a></div>
            <ul className={LIST}>
              <Row name="Payroll" href="/labor" hint="Open Labor. Payroll is a guide, read beside the work: it is never scored as a miss.">
                {R.labor_cost && R.labor_cost.value != null ? <>
                  <Fact v={fmtValue('money', R.labor_cost.value)}>in this range{R.labor_cost.delta != null ? <> (<Change row={R.labor_cost} />)</> : null}</Fact>
                  {R.labor_share?.value != null ? <Fact v={fmtValue('pct', R.labor_share.value)}>of revenue</Fact> : null}
                  {R.people?.value != null ? <Fact v={int(R.people.value)}>people with hours</Fact> : null}
                </> : <span className="text-muted">{kpi.loading ? 'Loading…' : R.labor_cost?.hidden ? 'Amounts are hidden for you.' : 'Payroll could not be read for this range.'}</span>}
              </Row>
              {TEAMS.map(t => teamLine(t.key))}
            </ul>
          </section>
        </div>
      ) : null}

      {/* ============================== ALL KPIs & TARGETS ============================== */}
      {view === 'kpis' ? (
        <div>
          <div className={CARD + ' px-4 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2'}>
            <p className="text-[13px] text-ink/85 flex-1 min-w-[16rem]">Every KPI the dashboard tracks, for <b>{fmtDay(from)} to {fmtDay(to)}</b> · <b>{scopeWords}</b>. {editing ? 'Type a number in the target column and press Enter; clear the box to remove it. Targets are saved for every admin.' : 'A target puts a KPI on the Watch list when it is missed.'}</p>
            {tMsg ? <span className="text-[12.5px] text-rose-700">{tMsg}</span> : null}
          </div>
          {TABS.map(t => <LeanSection key={t.key} title={t.label}>{sub(t.blurb)}{table(t.key)}</LeanSection>)}
        </div>
      ) : null}

      {/* ============================== LISTINGS ============================== */}
      {view === 'listings' ? (
        <div>
          <LeanSection title={`New listings, last ${LG?.windowDays || 90} days`}
            right={LG && LG.fresh.length ? <LeanPick<ListView> size="sm" title="Which new listings to show" value={listView} onPick={setListView}
              options={[{ v: 'look', label: `To look at ${look.length}` }, { v: 'all', label: `All ${LG.fresh.length}` }]} /> : <a href="/admin" className={linkCls}>Listing desk →</a>}>
            {!LG ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the listings just now.'}</LeanEmpty>
              : !LG.fresh.length ? <LeanEmpty>No listing was created in the last {LG.windowDays} days{filtered ? ' in ' + scopeWords : ''}.</LeanEmpty>
                : (listView === 'all' ? LG.fresh : look).length ? <ListingsTable rows={listView === 'all' ? LG.fresh : look} />
                  : <LeanEmpty>All {LG.fresh.length} new listings are live and have a booking.</LeanEmpty>}
            {LG && LG.fresh.length ? <p className="text-[12px] text-muted mt-1.5 px-1">{listView === 'look' ? 'Not live, or live with no booking yet. ' : ''}Live means active and listed in Guesty with at least one channel connected; days count from when the listing was created in Guesty. <a href="/admin" className={linkCls}>Listing desk →</a></p> : null}
          </LeanSection>
          <LeanSection title="Not bookable" n={LG ? LG.stuck.length : undefined}>
            {sub('Active in Guesty, but a guest cannot book it: any age, oldest first.')}
            {!LG ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the listings just now.'}</LeanEmpty> : LG.stuck.length ? <ListingsTable rows={LG.stuck.slice(0, 60)} /> : <LeanEmpty>Every active listing{filtered ? ' in ' + scopeWords : ''} can be booked.</LeanEmpty>}
          </LeanSection>
          <LeanSection title="Listing KPIs">{sub('Counts are as of now and follow the market and building filter, not the date range.')}{table('listings')}</LeanSection>
        </div>
      ) : null}

      {/* ============================== ONBOARDING & OWNERS ============================== */}
      {view === 'owners' ? (
        <div>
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
          <LeanSection title="Owner KPIs">{sub('As of now, whole portfolio.')}{table('owners')}</LeanSection>
        </div>
      ) : null}

      <p className="text-[11px] text-muted px-1 mt-3">
        {KPIS.length} KPIs tracked. Bookings made and pace are the whole portfolio whatever the filter says.
        {gmD ? <> Listings, onboarding and the decision counts were read at {new Date(gmD.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET.</> : null}
      </p>
    </div>
  )
}
