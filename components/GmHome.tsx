'use client'
// GM HOME (Jon, 2026-12-07: "the GM page should be high level KPI. Revenue, Admin, Review scores,
// think full high level. We need this to be robust, team, onboarding owners, etc. Verify if listing
// live, how long from created. The goal is to manage important things, track high level KPI and be
// able to manage workflows from there").
//
// CLEANED UP THE SAME DAY (Jon, on seeing the first version: "Clean it up, quite messy"). The first
// cut was four tall cards of eight lines each, tags on most rows and a 33-row table. Now:
//   1. EIGHT NUMBERS. One tile each, one small change under it. That is the KPI layer.
//   2. THE BUSINESS IN FOUR LINES: revenue, reviews, listings, today. Facts in a sentence, one link.
//   3. WAITING ON A DECISION: only what has something waiting, biggest first; what is clear is one quiet line.
//   4. THE TEAM'S WEEK: one line per team.
//   5. NEW LISTINGS: the ones that need a look first (not live, or live with no booking yet); All is one click.
//   6. OWNER ONBOARDING: open ones only, what each still needs written as words, not a wall of tags.
// One colour rule: rose marks a thing that is late or cannot be booked, and nothing else is coloured.
//
// WHERE THE NUMBERS COME FROM. Nothing is worked out on this page. Revenue is /api/revenue/sales and
// /api/kpi, reviews is /api/reviews/kpi, the team is /api/scorecards, today and the guest queues are
// /api/command/day — the same reads their own pages use, so a number here cannot disagree with the
// page it opens. /api/gm adds the listings, the onboardings and the decision queues.
//
// EVERY BLOCK LOADS ON ITS OWN. While a read is on its way the number is "…"; one that failed is a
// dash and says so on hover. A number that is not known is never shown as a zero. No drop-downs.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { LeanHead, LeanSection, LeanEmpty, LeanPick, Tag, IconBtn } from '@/components/lean'
import { TEAMS } from '@/lib/scorecards-core'
import { daysText, pctText, moneyText, type ListingRow, type OnboardRow } from '@/lib/gm-home-core'
import type { GmHome as GmData } from '@/lib/gm-home'

type Block<T> = { d: T | null; err: string | null; loading: boolean }
const EMPTY = { d: null, err: null, loading: true }

/** One read, on its own: a failure stays inside its block. */
function useBlock<T = any>(url: string, tick: number): Block<T> {
  const [s, setS] = useState<Block<T>>(EMPTY)
  useEffect(() => {
    let dead = false
    setS(p => ({ ...p, loading: true, err: null }))
    fetch(url, { cache: 'no-store' })
      .then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); return j })
      .then(j => { if (!dead) setS({ d: j, err: null, loading: false }) })
      .catch(e => { if (!dead) setS(p => ({ d: p.d, err: String(e?.message || e).slice(0, 160), loading: false })) })
    return () => { dead = true }
  }, [url, tick])
  return s
}

const num = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const int = (v: any): string => { const n = num(v); return n == null ? '—' : Math.round(n).toLocaleString('en-US') }
const one = (v: any): string => { const n = num(v); return n == null ? '—' : (Math.round(n * 10) / 10).toString() }
const fmtDay = (iso: string | null): string => {
  if (!iso) return '—'
  const t = Date.parse(iso.length === 10 ? iso + 'T12:00:00Z' : iso)
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '—'
}
/** The value while its read is still on the way, or after it failed with nothing to show. */
const pending = (b: Block<any>): string | null => (b.d ? null : b.loading ? '…' : '—')

/** A change in plain text: "+4.2% vs last year". Green up, rose down, nothing when unknown. */
function Delta({ n, unit = '%', what }: { n: number | null; unit?: '%' | 'pts' | ''; what: string }) {
  if (n == null) return null
  const txt = unit === '%' ? pctText(n) : (n > 0 ? '+' : n < 0 ? '-' : '') + (Math.round(Math.abs(n) * 10) / 10) + (unit ? ' ' + unit : '')
  return <><span className={n > 0 ? 'text-emerald-700 font-semibold' : n < 0 ? 'text-rose-700 font-semibold' : 'font-semibold'}>{txt}</span> {what}</>
}

/** One headline number. The whole tile is the link to the page behind it. */
function Tile({ label, value, sub, href, hint, block }: { label: string; value: string; sub?: ReactNode; href: string; hint: string; block: Block<any> }) {
  const wait = pending(block)
  return (
    <a href={href} title={block.err && !block.d ? 'Could not read this just now: ' + block.err : hint}
      className="block min-w-0 rounded-2xl border border-line bg-white px-3.5 py-3 hover:border-ink/30">
      <div className="text-[10.5px] uppercase tracking-wider text-muted font-semibold truncate">{label}</div>
      <div className="text-[24px] leading-tight font-bold tabular-nums text-ink mt-1 whitespace-nowrap">{wait ?? value}</div>
      <div className="text-[11.5px] text-muted mt-0.5 min-h-[17px] truncate">{wait ? null : sub}</div>
    </a>
  )
}

/** A fact inside a line: the number in ink, its words in grey. */
function Fact({ v, children, rose }: { v: ReactNode; children: ReactNode; rose?: boolean }) {
  return <span className="whitespace-nowrap"><span className={'font-semibold tabular-nums ' + (rose ? 'text-rose-700' : 'text-ink')}>{v}</span> <span className="text-muted">{children}</span></span>
}

/** One line of the page: a name, its facts (they wrap, nothing is cut off), and the one link. */
function Row({ name, lead, href, hint, wide, children }: { name: ReactNode; lead?: ReactNode; href: string; hint: string; wide?: boolean; children?: ReactNode }) {
  return (
    <li className="flex items-baseline gap-x-3 gap-y-1 px-3.5 sm:px-4 py-2.5">
      {lead}
      <span className={'shrink-0 text-[13.5px] font-semibold text-ink ' + (wide ? 'w-[11rem] sm:w-52' : 'w-[7.5rem] sm:w-36')}>{name}</span>
      <span className="flex-1 min-w-0 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px]">{children}</span>
      <a href={href} title={hint} className="shrink-0 text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>
    </li>
  )
}
const LIST = 'rounded-2xl border border-line bg-white divide-y divide-line/70'
const waitRow = (b: Block<any>, what: string) => <span className="text-muted">{b.loading ? 'Loading…' : `Could not read ${what} just now.`}</span>

function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th className={'px-3.5 py-2 font-semibold whitespace-nowrap' + (right ? ' text-right' : '')}>{children}</th>
}
const TABLE = 'w-full text-[13px]'
const THEAD = 'text-left text-[10.5px] uppercase tracking-wider text-muted border-b border-line'
const TR = 'border-b border-line/60 last:border-0'

function ListingsTable({ rows }: { rows: ListingRow[] }) {
  return (
    <div className="rounded-2xl border border-line bg-white overflow-x-auto">
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>Listing</Th><Th>Building</Th><Th>Created</Th><Th>Status</Th><Th right>First booking</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} className={TR}>
              <td className="px-3.5 py-2 font-semibold whitespace-nowrap"><a href={'/listings/' + r.id} title="Open the unit page" className="text-ink hover:text-brand-700 hover:underline">{r.name}</a></td>
              <td className="px-3.5 py-2 text-muted whitespace-nowrap">{r.building}{r.market ? ' · ' + r.market : ''}</td>
              <td className="px-3.5 py-2 whitespace-nowrap"><span className="tabular-nums">{daysText(r.age)}</span> <span className="text-muted">· {fmtDay(r.createdAt)}</span></td>
              <td className="px-3.5 py-2">
                {r.state === 'live'
                  ? <span><span className="font-semibold text-ink">Live</span> <span className="text-muted">{r.why.replace(/^On /, 'on ')}</span></span>
                  : <span><Tag tone="rose" title={r.why}>Not live</Tag> <span className="text-muted">{r.why}</span></span>}
              </td>
              <td className="px-3.5 py-2 text-right tabular-nums whitespace-nowrap" title={r.firstBookingAt ? 'First confirmed booking made ' + fmtDay(r.firstBookingAt) : 'No confirmed booking yet'}>
                {r.toFirstBooking == null ? <span className="text-muted">none yet</span> : r.toFirstBooking === 0 ? 'same day' : 'after ' + daysText(r.toFirstBooking)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function OnboardTable({ rows }: { rows: OnboardRow[] }) {
  return (
    <div className="rounded-2xl border border-line bg-white overflow-x-auto">
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>Owner</Th><Th>Home</Th><Th>Stage</Th><Th>Live date</Th><Th>Still needed</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} className={TR}>
              <td className="px-3.5 py-2 font-semibold whitespace-nowrap">{r.owner}</td>
              <td className="px-3.5 py-2 text-muted whitespace-nowrap">{r.property || '—'}{r.units > 1 ? ` · ${r.units} units` : ''}</td>
              <td className="px-3.5 py-2 whitespace-nowrap" title={r.daysOpen != null ? `Open ${daysText(r.daysOpen)}` + (r.quietDays ? `, last touched ${daysText(r.quietDays)} ago` : '') : undefined}>{r.stage} <span className="text-muted">· {daysText(r.daysOpen)}</span></td>
              <td className="px-3.5 py-2 whitespace-nowrap">
                {r.liveDate
                  ? r.late
                    ? <span>{fmtDay(r.liveDate)} <Tag tone="rose" title="The live date has passed and the home is not live">{daysText(Math.abs(r.daysToLive || 0))} past</Tag></span>
                    : <span>{fmtDay(r.liveDate)} <span className="text-muted">· {r.daysToLive === 0 ? 'today' : 'in ' + daysText(r.daysToLive)}</span></span>
                  : <span className="text-muted">not set</span>}
              </td>
              <td className="px-3.5 py-2 text-muted">{r.missing.length ? r.missing.join(', ') : 'Nothing'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type QueueRow = { key: string; label: string; n: number | null; detail?: string; href: string; hint: string; block: Block<any> }
type ListView = 'look' | 'all'

export function GmHome({ dateLabel }: { dateLabel: string }) {
  const [tick, setTick] = useState(0)
  const [fresh, setFresh] = useState(false)
  const [listView, setListView] = useState<ListView>('look')
  const gm = useBlock<GmData>('/api/gm' + (fresh ? '?fresh=1' : ''), tick)
  const kpi = useBlock<any>('/api/kpi?days=30', tick)
  const sales = useBlock<any>('/api/revenue/sales', tick)
  const rev = useBlock<any>('/api/reviews/kpi?part=head', tick)
  const score = useBlock<any>('/api/scorecards', tick)
  const day = useBlock<any>('/api/command/day', tick)
  const reload = useCallback(() => { setFresh(true); setTick(t => t + 1) }, [])
  const busy = [gm, kpi, sales, rev, score, day].some(b => b.loading)

  // ---- Revenue ----
  const S = sales.d
  const period = (k: string) => (S && Array.isArray(S.periods) ? S.periods.find((p: any) => p.key === k) : null)
  const showMoney = !!S && S.showMoney !== false
  const pMonth = period('month'), pWeek = period('week'), pToday = period('today')
  const booked = (p: any) => (p ? (showMoney ? moneyText(num(p.now?.revenue)) : int(p.now?.bookings)) : '—')
  const vsLy = (p: any) => (showMoney ? num(p?.revenuePct) : num(p?.bookingsPct))
  const R = kpi.d?.revenue
  const kMoney = !!kpi.d && kpi.d.moneyHidden !== true
  const behind = S?.pace ? (num(S.pace.behind) || 0) + (num(S.pace.cold) || 0) : null

  // ---- Reviews ----
  const H = rev.d?.headline
  const chans: any[] = Array.isArray(rev.d?.channelScores) ? rev.d.channelScores : []
  const fiveChange = H && num(H.fiveShare) != null && num(H.prevFiveShare) != null ? H.fiveShare - H.prevFiveShare : null

  // ---- Listings ----
  const LG = gm.d?.listings || null
  const LS = LG?.summary || null
  const adminWeek = score.d?.week?.teams?.admin?.completed as { label: string; value: string }[] | undefined
  const adminTile = (re: RegExp) => { const t = (adminWeek || []).find(x => re.test(String(x.label))); return t ? String(t.value) : null }
  const look = LG ? LG.fresh.filter(r => r.state !== 'live' || r.toFirstBooking == null) : []
  const shown = LG ? (listView === 'all' ? LG.fresh : look) : []

  // ---- Today ----
  const T = kpi.d?.today
  const tiles = day.d?.tiles

  // ---- What is waiting on a decision ----
  const q = gm.d?.queue
  const ob = gm.d?.onboarding || null
  const join = (xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' · ')
  const queue: QueueRow[] = [
    { key: 'reviews', label: 'Reviews to reply to', n: num(H?.awaitingReply), detail: H ? join([num(H.lowAwaiting) ? `${H.lowAwaiting} are low` : '', num(H.oldestAwaitingDays) ? `oldest ${H.oldestAwaitingDays} days` : '']) : '', href: '/reviews', hint: 'Open Reviews to answer them', block: rev },
    { key: 'eve', label: 'Eve waiting for a yes', n: q ? q.eveAsks : null, href: '/eve', hint: 'Open Eve to approve or decline what she proposed', block: gm },
    { key: 'glitches', label: 'Guest issues overdue', n: num(tiles?.glitches?.overdue), detail: tiles?.glitches ? join([`${int(tiles.glitches.open)} open`, num(tiles.glitches.noTask) ? `${tiles.glitches.noTask} with no task` : '']) : '', href: '/glitches', hint: 'Open Glitches', block: day },
    { key: 'listings', label: 'Listings not bookable', n: LS ? LS.notConnected + LS.unlisted : null, detail: LS ? join([LS.notConnected ? `${LS.notConnected} not connected to a channel` : '', LS.unlisted ? `${LS.unlisted} unlisted` : '']) : '', href: '/admin', hint: 'Open the Listing desk: listings not for sale or not connected', block: gm },
    { key: 'onboarding', label: 'Onboardings past live date', n: ob ? ob.late : null, detail: ob ? `${ob.open} open` : '', href: '/owner-onboarding', hint: 'Open Owner onboarding', block: gm },
    { key: 'claims', label: 'Claims due soon', n: num(tiles?.claims?.dueSoon), detail: tiles?.claims ? `${int(tiles.claims.open)} open` : '', href: '/claims', hint: 'Open Claims: the filing countdown per channel', block: day },
    { key: 'unpaid', label: 'Unpaid stays', n: q?.unpaid ? q.unpaid.count : null, detail: q?.unpaid ? join([q.unpaid.inHouse ? `${q.unpaid.inHouse} in house` : '', q.unpaid.today ? `${q.unpaid.today} arriving today` : '', q.unpaid.week ? `${q.unpaid.week} this week` : '']) : '', href: '/command', hint: 'Open Today: unpaid stays are listed there with their due dates', block: gm },
    { key: 'tasks', label: 'Tasks overdue', n: q?.tasks ? q.tasks.overdue : null, detail: q?.tasks ? join([`${q.tasks.open} open`, q.tasks.dueThisWeek ? `${q.tasks.dueThisWeek} due this week` : '']) : '', href: '/tasks', hint: 'Open Tasks & Projects', block: gm },
    { key: 'statements', label: 'Statement items flagged', n: q?.statements ? q.statements.review + q.statements.action : null, detail: q?.statements ? join([q.statements.action ? `${q.statements.action} need action` : '', q.statements.review ? `${q.statements.review} to review` : '']) : '', href: '/owner-audit', hint: 'Open Statements: review, approve, sign off', block: gm },
  ]
  const waitingRows = queue.filter(r => (r.n || 0) > 0).sort((a, b) => (b.n || 0) - (a.n || 0))
  const clear = queue.filter(r => r.n === 0)
  const unread = queue.filter(r => r.n == null)
  const stillLoading = unread.some(r => r.block.loading)

  const obOpen = ob ? ob.rows.filter(r => !r.live) : []

  return (
    <div>
      <LeanHead title="GM home" sub={dateLabel}>
        <IconBtn title="Reload every number" onClick={reload}>{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</IconBtn>
      </LeanHead>

      {gm.err && !gm.d ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{gm.err}</div> : null}
      {gm.d && gm.d.degraded.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-[12.5px] mb-3">Could not read: {gm.d.degraded.join(' · ')}</div> : null}

      {/* 1. Eight numbers. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-8 gap-2.5 mb-5">
        <Tile label={showMoney || !S ? 'Booked this month' : 'Bookings this month'} value={booked(pMonth)} sub={<Delta n={vsLy(pMonth)} what="vs last year" />}
          href="/revenue/sales" hint="Open Revenue: booked today, this week and this month against last year" block={sales} />
        <Tile label="Occupancy, 30 days" value={R ? one(R.occupancy) + '%' : '—'} sub={<Delta n={num(R?.occupancyChange)} unit="pts" what="vs prior 30" />}
          href="/revenue/sales" hint="Occupied nights over available nights, last 30 days" block={kpi} />
        <Tile label="ADR" value={kMoney ? moneyText(num(R?.adr)) : '—'} sub={kMoney ? <Delta n={num(R?.adrChange)} what="vs prior 30" /> : 'amounts hidden'}
          href="/revenue/sales" hint="Average nightly rate on guest nights, last 30 days" block={kpi} />
        <Tile label="RevPAR" value={kMoney ? moneyText(num(R?.revpar)) : '—'} sub={kMoney ? <Delta n={num(R?.revparChange)} what="vs prior 30" /> : 'amounts hidden'}
          href="/revenue/sales" hint="Revenue per available night, last 30 days" block={kpi} />
        <Tile label={`Reviews, ${rev.d?.days || 90} days`} value={num(H?.avg) != null ? H.avg.toFixed(2) : '—'} sub={<Delta n={num(H?.change)} unit="" what="vs before" />}
          href="/reviews" hint="Average review score across channels" block={rev} />
        <Tile label="Five-star share" value={H ? one(H.fiveShare) + '%' : '—'} sub={<Delta n={fiveChange} unit="pts" what="vs before" />}
          href="/reviews" hint="Share of reviews in the window that are five stars" block={rev} />
        <Tile label="Live listings" value={LS ? int(LS.live) : '—'} sub={LS ? `of ${int(LS.active)} active` : null}
          href="/admin" hint="Active and listed in Guesty with at least one channel connected" block={gm} />
        <Tile label="Occupied tonight" value={T ? one(T.occupancy) + '%' : '—'} sub={T ? `${int(T.inHouse)} of ${int(T.units)} units` : null}
          href="/command" hint="Units with a guest in house tonight" block={kpi} />
      </div>

      {/* 2. The business in four lines. */}
      <LeanSection title="The business">
        <ul className={LIST}>
          <Row name="Revenue" href="/revenue/sales" hint="Open Revenue">
            {!S ? waitRow(sales, 'revenue') : <>
              <Fact v={booked(pToday)}>{showMoney ? 'booked today' : 'bookings today'}</Fact>
              <Fact v={booked(pWeek)}>this week</Fact>
              <Fact v={int(S.pace?.nights30)}>nights on the books, next 30 days{num(S.pace?.pct30) != null ? <> (<Delta n={num(S.pace.pct30)} what="vs last year" />)</> : null}</Fact>
              {behind != null ? <Fact v={int(behind)}>units behind pace</Fact> : null}
            </>}
          </Row>
          <Row name="Reviews" href="/reviews" hint="Open Reviews">
            {!H ? waitRow(rev, 'reviews') : <>
              {chans.slice(0, 3).map(c => <Fact key={c.channel} v={num(c.reviewAvg) != null ? c.reviewAvg.toFixed(2) + (c.scale && c.scale !== 5 ? ' / ' + c.scale : '') : '—'}>{String(c.channel)}</Fact>)}
              <Fact v={one(H.replyCoverage) + '%'}>replied to</Fact>
              <Fact v={int(H.unitsBelowPar)}>units below par</Fact>
              <Fact v={int(H.unitsInRecovery)}>in recovery</Fact>
            </>}
          </Row>
          <Row name="Listings" href="/admin" hint="Open the Listing desk">
            {!LS ? waitRow(gm, 'the listings') : <>
              <Fact v={int(LS.notConnected)} rose={LS.notConnected > 0}>not connected</Fact>
              {LS.unlisted ? <Fact v={int(LS.unlisted)}>unlisted</Fact> : null}
              <Fact v={int(LS.inactive)}>inactive</Fact>
              <Fact v={int(LS.newCount)}>new in {LG?.windowDays || 90} days ({LS.newLive} live)</Fact>
              {LS.medianToFirstBooking != null ? <Fact v={daysText(LS.medianToFirstBooking)}>created to first booking</Fact> : null}
              {adminTile(/optimi[sz]ed/i) != null ? <Fact v={adminTile(/optimi[sz]ed/i)}>optimised this week</Fact> : null}
            </>}
          </Row>
          <Row name="Today" href="/command" hint="Open Today">
            {!T ? waitRow(kpi, 'today') : <>
              <Fact v={int(T.arrivals)}>arrivals</Fact>
              <Fact v={int(T.departures)}>departures</Fact>
              <Fact v={int(T.sameDayTurns)}>same-day turns</Fact>
              <Fact v={`${int(T.cleansDone)} of ${int(T.cleansScheduled)}`}>cleans done</Fact>
              <Fact v={int(T.openGlitches)}>open guest issues</Fact>
              {tiles?.guestDesk ? <Fact v={int(tiles.guestDesk.messages)}>guests waiting on a reply</Fact> : null}
            </>}
          </Row>
        </ul>
      </LeanSection>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
        {/* 3. Waiting on a decision: only what has something waiting, biggest first. */}
        <LeanSection title="Waiting on a decision">
          <ul className={LIST}>
            {waitingRows.map(r => (
              <Row key={r.key} wide name={r.label} href={r.href} hint={r.hint}
                lead={<span className="shrink-0 w-9 text-right text-[15px] font-bold tabular-nums text-ink">{r.n}</span>}>
                {r.detail ? <span className="text-muted">{r.detail}</span> : null}
              </Row>
            ))}
            {!waitingRows.length && !stillLoading ? <li className="px-4 py-3 text-[13px] text-muted">Nothing is waiting on a decision.</li> : null}
            {stillLoading ? <li className="px-4 py-2.5 text-[13px] text-muted">Loading…</li> : null}
          </ul>
          {clear.length ? <p className="text-[12px] text-muted mt-1.5 px-1">Clear: {clear.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
          {!stillLoading && unread.length ? <p className="text-[12px] text-amber-700 mt-1 px-1">Could not read: {unread.map(r => r.label.toLowerCase()).join(', ')}.</p> : null}
        </LeanSection>

        {/* 4. The team's week. */}
        <LeanSection title="Team, last 7 days" right={score.d?.week?.label ? <span className="text-muted">{score.d.week.label}</span> : undefined}>
          <ul className={LIST}>
            {TEAMS.map(t => {
              const card = score.d?.week?.teams?.[t.key] as { completed: { label: string; value: string }[] } | undefined
              return (
                <Row key={t.key} name={t.label} href={`/scoreboard?team=${t.key}&period=week`} hint={`Open the ${t.label} scorecard and leaderboard`}>
                  {card ? card.completed.slice(0, 3).map(c => <Fact key={c.label} v={c.value}>{c.label.toLowerCase()}</Fact>) : waitRow(score, 'the scorecards')}
                </Row>
              )
            })}
          </ul>
          <p className="text-[12px] text-muted mt-1.5 px-1">
            <a href="/training" className="font-semibold text-brand-700 hover:underline">Team portals →</a>
            <span className="mx-2">·</span>
            <a href="/labor" className="font-semibold text-brand-700 hover:underline">Labor →</a>
          </p>
        </LeanSection>
      </div>

      {/* 5. New listings: the ones to look at first; All is one click. */}
      <LeanSection title={`New listings, last ${LG?.windowDays || 90} days`}
        right={LG && LG.fresh.length ? <LeanPick<ListView> size="sm" title="Which new listings to show" value={listView} onPick={setListView}
          options={[{ v: 'look', label: `To look at ${look.length}` }, { v: 'all', label: `All ${LG.fresh.length}` }]} /> : undefined}>
        {!LG ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the listings just now.'}</LeanEmpty>
          : !LG.fresh.length ? <LeanEmpty>No listing was created in the last {LG.windowDays} days.</LeanEmpty>
            : shown.length ? <ListingsTable rows={shown} />
              : <LeanEmpty>All {LG.fresh.length} new listings are live and have a booking.</LeanEmpty>}
        {LG && LG.fresh.length ? <p className="text-[12px] text-muted mt-1.5 px-1">{listView === 'look' ? 'Not live, or live with no booking yet. ' : ''}Live means active and listed in Guesty with at least one channel connected; days count from when the listing was created in Guesty.</p> : null}
      </LeanSection>

      {/* 6. Owner onboarding: the open ones. */}
      <LeanSection title="Owner onboarding" n={ob ? ob.open : undefined}
        right={<a href="/owner-onboarding" className="text-brand-700 font-semibold hover:underline">Open →</a>}>
        {!ob ? <LeanEmpty>{gm.loading ? 'Loading…' : 'Could not read the onboardings just now.'}</LeanEmpty>
          : obOpen.length ? <OnboardTable rows={obOpen} />
            : <LeanEmpty>No owner onboarding is open.</LeanEmpty>}
      </LeanSection>

      {gm.d ? <p className="text-[11px] text-muted px-1">Listings, onboarding and the decision counts were read at {new Date(gm.d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET. Reload reads everything again.</p> : null}
    </div>
  )
}
