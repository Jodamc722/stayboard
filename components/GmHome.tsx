'use client'
// GM HOME (Jon, 2026-12-07: "the GM page should be high level KPI. Revenue, Admin, Review scores,
// think full high level. We need this to be robust, team, onboarding owners, etc. Verify if listing
// live, how long from created. The goal is to manage important things, track high level KPI and be
// able to manage workflows from there").
//
// ONE PAGE, FIVE THINGS, IN THIS ORDER:
//   1. Four cards of headline numbers: revenue, reviews, listings, today. Each card opens its page.
//   2. What is waiting on a decision, one line each with its count, and the page that clears it.
//   3. The team's last seven days, one line per team.
//   4. New listings: is each one live, how long since it was created, how long to its first booking.
//   5. Owner onboarding: where each stands, its live date, what it still owes.
//
// WHERE THE NUMBERS COME FROM. Nothing is worked out on this page. Revenue is /api/revenue/sales and
// /api/kpi, reviews is /api/reviews/kpi, the team is /api/scorecards, today and the guest queues are
// /api/command/day — the same reads their own pages use, so a number here cannot disagree with the
// page it opens. /api/gm adds the listings, the onboardings and the decision queues.
//
// EVERY BLOCK LOADS ON ITS OWN. A read that fails says "could not read" in its own block and the rest
// of the page stands. A number that is not known is a dash, never a zero. No drop-downs, nothing folded.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Loader2, RefreshCw } from 'lucide-react'
import { LeanHead, LeanSection, LeanList, LeanRow, LeanEmpty, Tag, IconBtn, type Tone } from '@/components/lean'
import { TEAMS } from '@/lib/scorecards-core'
import { daysText, pctText, moneyText, type ListingRow, type OnboardRow, type ListingStateKey } from '@/lib/gm-home-core'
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

/** A change, in quiet words: up is green, down is rose, flat or unknown is muted. */
function Delta({ n, unit = '%', what }: { n: number | null; unit?: '%' | 'pts' | ''; what: string }) {
  if (n == null) return <span className="text-muted">{what}: —</span>
  const txt = unit === '%' ? pctText(n) : (n > 0 ? '+' : n < 0 ? '-' : '') + (Math.round(Math.abs(n) * 10) / 10) + (unit ? ' ' + unit : '')
  return <span className={n > 0 ? 'text-emerald-700' : n < 0 ? 'text-rose-700' : 'text-muted'} title={what}>{txt} <span className="text-muted">{what}</span></span>
}

function Card({ title, href, hint, block, children }: { title: string; href: string; hint: string; block: Block<any>; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white px-4 py-3.5 min-w-0">
      <a href={href} title={hint} className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider font-bold text-muted hover:text-ink mb-2">
        <span>{title}</span>
        {block.loading ? <Loader2 size={12} className="animate-spin" /> : <ArrowUpRight size={13} />}
      </a>
      {block.err && !block.d ? <div className="text-[12.5px] text-amber-700" title={block.err}>Could not read this just now.</div> : children}
    </section>
  )
}
function Big({ value, label, children }: { value: string; label: string; children?: ReactNode }) {
  return (
    <div className="mb-2">
      <div className="text-[26px] leading-none font-bold tabular-nums text-ink whitespace-nowrap">{value}</div>
      <div className="text-[12px] text-muted mt-1">{label}{children ? <> · {children}</> : null}</div>
    </div>
  )
}
function Line({ label, value, title, children }: { label: string; value: string; title?: string; children?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] text-[13px] border-t border-line/60" title={title}>
      <span className="text-muted truncate">{label}</span>
      <span className="whitespace-nowrap"><span className="font-semibold tabular-nums text-ink">{value}</span>{children ? <span className="text-[11.5px] ml-1.5">{children}</span> : null}</span>
    </div>
  )
}

const STATE_TONE: Record<ListingStateKey, Tone> = { live: 'emerald', not_connected: 'rose', unlisted: 'amber', inactive: 'slate' }

function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th className={'px-3 py-2 font-semibold whitespace-nowrap' + (right ? ' text-right' : '')}>{children}</th>
}
const TABLE = 'w-full text-[12.5px]'
const THEAD = 'text-left text-[11px] uppercase tracking-wider text-muted border-b border-line'
const TR = 'border-b border-line/60 last:border-0'

function ListingsTable({ rows }: { rows: ListingRow[] }) {
  return (
    <div className="rounded-2xl border border-line bg-white overflow-x-auto">
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>Listing</Th><Th>Building</Th><Th>Created</Th><Th right>Age</Th><Th>Status</Th><Th>Why</Th><Th right>First booking</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} className={TR}>
              <td className="px-3 py-2 font-semibold whitespace-nowrap"><a href={'/listings/' + r.id} className="text-ink hover:text-brand-700 hover:underline">{r.name}</a></td>
              <td className="px-3 py-2 text-muted whitespace-nowrap">{r.building}{r.market ? ' · ' + r.market : ''}</td>
              <td className="px-3 py-2 text-muted whitespace-nowrap">{fmtDay(r.createdAt)}</td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{daysText(r.age)}</td>
              <td className="px-3 py-2"><Tag tone={STATE_TONE[r.state]} title={r.why}>{r.stateLabel}</Tag></td>
              <td className="px-3 py-2 text-muted">{r.why}</td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap" title={r.firstBookingAt ? 'First confirmed booking made ' + fmtDay(r.firstBookingAt) : 'No confirmed booking yet'}>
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
        <thead><tr className={THEAD}><Th>Owner</Th><Th>Home</Th><Th>Stage</Th><Th>Live date</Th><Th right>Open</Th><Th>Still needed</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} className={TR}>
              <td className="px-3 py-2 font-semibold whitespace-nowrap"><a href="/owner-onboarding" className="text-ink hover:text-brand-700 hover:underline">{r.owner}</a></td>
              <td className="px-3 py-2 text-muted">{r.property || '—'}{r.units > 1 ? ` · ${r.units} units` : ''}</td>
              <td className="px-3 py-2"><Tag tone={r.live ? 'emerald' : 'slate'}>{r.stage}</Tag></td>
              <td className="px-3 py-2 whitespace-nowrap">
                {r.liveDate ? <>{fmtDay(r.liveDate)} {r.live ? null : r.late
                  ? <Tag tone="rose" title="The live date has passed and the home is not live">{daysText(Math.abs(r.daysToLive || 0))} past</Tag>
                  : <span className="text-muted">· {r.daysToLive === 0 ? 'today' : 'in ' + daysText(r.daysToLive)}</span>}</>
                  : <span className="text-muted">not set</span>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap" title={r.quietDays != null ? 'Last touched ' + (r.quietDays === 0 ? 'today' : daysText(r.quietDays) + ' ago') : undefined}>{daysText(r.daysOpen)}</td>
              <td className="px-3 py-2"><span className="flex gap-1 flex-wrap">{r.missing.length ? r.missing.map(m => <Tag key={m} tone="amber">{m}</Tag>) : <span className="text-muted">{r.live ? 'live' : 'nothing'}</span>}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type QueueRow = { key: string; label: string; n: number | null; detail?: string; href: string; hint: string; urgent?: boolean; block: Block<any> }

export function GmHome({ dateLabel }: { dateLabel: string }) {
  const [tick, setTick] = useState(0)
  const [fresh, setFresh] = useState(false)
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
  const booked = (p: any) => (p ? (showMoney ? moneyText(num(p.now?.revenue)) : int(p.now?.bookings) + ' bookings') : '—')
  const R = kpi.d?.revenue
  const kMoney = !!kpi.d && kpi.d.moneyHidden !== true

  // ---- Reviews ----
  const H = rev.d?.headline
  const chans: any[] = Array.isArray(rev.d?.channelScores) ? rev.d.channelScores : []

  // ---- Listings ----
  const LS = gm.d?.listings?.summary || null
  const adminWeek = score.d?.week?.teams?.admin?.completed as any[] | undefined
  const adminTile = (re: RegExp) => { const t = (adminWeek || []).find(x => re.test(String(x.label))); return t ? String(t.value) : '—' }

  // ---- Today ----
  const T = kpi.d?.today
  const tiles = day.d?.tiles

  // ---- What is waiting on a decision ----
  const q = gm.d?.queue
  const ob = gm.d?.onboarding || null
  const queue: QueueRow[] = [
    { key: 'reviews', label: 'Reviews waiting for a reply', n: num(H?.awaitingReply), detail: H ? [num(H.lowAwaiting) ? `${H.lowAwaiting} low` : '', num(H.oldestAwaitingDays) ? `oldest ${H.oldestAwaitingDays} days` : ''].filter(Boolean).join(' · ') : '', href: '/reviews', hint: 'Open Reviews to answer them', urgent: (num(H?.lowAwaiting) || 0) > 0, block: rev },
    { key: 'eve', label: 'Eve is waiting for a yes', n: q ? q.eveAsks : null, href: '/eve', hint: 'Open Eve to approve or decline what she proposed', block: gm },
    { key: 'listings', label: 'Listings a guest cannot book', n: LS ? LS.notConnected + LS.unlisted : null, detail: LS ? [LS.notConnected ? `${LS.notConnected} not connected` : '', LS.unlisted ? `${LS.unlisted} unlisted` : ''].filter(Boolean).join(' · ') : '', href: '/admin', hint: 'Open the Listing desk: listings not for sale or not connected', urgent: !!LS && LS.notConnected > 0, block: gm },
    { key: 'onboarding', label: 'Owner onboardings past their live date', n: ob ? ob.late : null, detail: ob ? `${ob.open} open${ob.dueSoon ? ` · ${ob.dueSoon} due in 14 days` : ''}` : '', href: '/owner-onboarding', hint: 'Open Owner onboarding', urgent: !!ob && ob.late > 0, block: gm },
    { key: 'claims', label: 'Claims due soon', n: num(tiles?.claims?.dueSoon), detail: tiles?.claims ? `${int(tiles.claims.open)} open` : '', href: '/claims', hint: 'Open Claims: the filing countdown per channel', urgent: (num(tiles?.claims?.dueSoon) || 0) > 0, block: day },
    { key: 'glitches', label: 'Guest issues overdue', n: num(tiles?.glitches?.overdue), detail: tiles?.glitches ? `${int(tiles.glitches.open)} open${num(tiles.glitches.noTask) ? ` · ${tiles.glitches.noTask} with no task` : ''}` : '', href: '/glitches', hint: 'Open Glitches', urgent: (num(tiles?.glitches?.overdue) || 0) > 0, block: day },
    { key: 'unpaid', label: 'Unpaid stays to collect', n: q?.unpaid ? q.unpaid.count : null, detail: q?.unpaid ? [q.unpaid.inHouse ? `${q.unpaid.inHouse} in house` : '', q.unpaid.today ? `${q.unpaid.today} arriving today` : '', q.unpaid.week ? `${q.unpaid.week} this week` : ''].filter(Boolean).join(' · ') : '', href: '/command', hint: 'Open Today: unpaid stays are listed there with their due dates', urgent: !!q?.unpaid && q.unpaid.inHouse + q.unpaid.today > 0, block: gm },
    { key: 'tasks', label: 'Tasks & Projects overdue', n: q?.tasks ? q.tasks.overdue : null, detail: q?.tasks ? `${q.tasks.open} open${q.tasks.dueThisWeek ? ` · ${q.tasks.dueThisWeek} due this week` : ''}` : '', href: '/tasks', hint: 'Open Tasks & Projects', urgent: !!q?.tasks && q.tasks.overdue > 0, block: gm },
    { key: 'statements', label: 'Owner statement items flagged', n: q?.statements ? q.statements.review + q.statements.action : null, detail: q?.statements ? [q.statements.action ? `${q.statements.action} need action` : '', q.statements.review ? `${q.statements.review} to review` : ''].filter(Boolean).join(' · ') : '', href: '/owner-audit', hint: 'Open Statements: review, approve, sign off', block: gm },
  ]
  const waiting = queue.reduce((a, r) => a + (r.n || 0), 0)

  const teamRows = TEAMS.map(t => ({ t, card: score.d?.week?.teams?.[t.key] as { completed: { label: string; value: string }[] } | undefined }))

  return (
    <div>
      <LeanHead title="GM home" sub={`${dateLabel}. The business on one page: money, guests, listings, owners and the team. Every number opens the page behind it.`}>
        <IconBtn title="Reload every number" onClick={reload}>{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</IconBtn>
      </LeanHead>

      {gm.d && gm.d.degraded.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-[12.5px] mb-3">Could not read: {gm.d.degraded.join(' · ')}</div>
      ) : null}
      {gm.err && !gm.d ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{gm.err}</div> : null}

      {/* 1. The headline numbers. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5">
        <Card title="Revenue" href="/revenue/sales" hint="Open Revenue: booked today, this week and this month against last year" block={sales}>
          <Big value={booked(pMonth)} label="booked this month">
            <Delta n={showMoney ? num(pMonth?.revenuePct) : num(pMonth?.bookingsPct)} what="vs last year" />
          </Big>
          <Line label="Today" value={booked(pToday)}><Delta n={showMoney ? num(pToday?.revenuePct) : num(pToday?.bookingsPct)} what="vs LY" /></Line>
          <Line label="This week" value={booked(pWeek)}><Delta n={showMoney ? num(pWeek?.revenuePct) : num(pWeek?.bookingsPct)} what="vs LY" /></Line>
          <Line label="Next 30 nights on the books" value={int(S?.pace?.nights30)} title="Nights already booked for the next 30 days; the change is over the units that were also listed a year ago"><Delta n={num(S?.pace?.pct30)} what="vs LY" /></Line>
          <Line label="Occupancy, last 30 days" value={R ? one(R.occupancy) + '%' : '—'}><Delta n={num(R?.occupancyChange)} unit="pts" what="vs prior 30" /></Line>
          <Line label="ADR" value={kMoney ? moneyText(num(R?.adr)) : '—'}>{kMoney ? <Delta n={num(R?.adrChange)} what="vs prior 30" /> : <span className="text-muted">amounts hidden</span>}</Line>
          <Line label="RevPAR" value={kMoney ? moneyText(num(R?.revpar)) : '—'}>{kMoney ? <Delta n={num(R?.revparChange)} what="vs prior 30" /> : null}</Line>
          <Line label="Units behind pace" value={S?.pace ? int((num(S.pace.behind) || 0) + (num(S.pace.cold) || 0)) : '—'} title="Units booking behind their building, or with nothing booked, in the next 30 days" />
        </Card>

        <Card title="Reviews" href="/reviews" hint="Open Reviews: reply, failing units and buildings" block={rev}>
          <Big value={H ? (num(H.avg) != null ? H.avg.toFixed(2) : '—') : '—'} label={`average, last ${rev.d?.days || 90} days`}>
            <Delta n={num(H?.change)} unit="" what="vs the period before" />
          </Big>
          <Line label="Five-star share" value={H ? one(H.fiveShare) + '%' : '—'}><Delta n={H && num(H.fiveShare) != null && num(H.prevFiveShare) != null ? H.fiveShare - H.prevFiveShare : null} unit="pts" what="vs before" /></Line>
          {chans.slice(0, 3).map(c => <Line key={c.channel} label={String(c.channel)} value={num(c.reviewAvg) != null ? c.reviewAvg.toFixed(2) + (c.scale && c.scale !== 5 ? ' / ' + c.scale : '') : '—'} title={`${int(c.n)} reviews`} />)}
          <Line label="Reviews in the window" value={int(H?.n)} />
          <Line label="Replied to" value={H ? one(H.replyCoverage) + '%' : '—'} title="Share of reviews in the window that have a reply" />
          <Line label="Units below par" value={int(H?.unitsBelowPar)} title="Units scoring under their channel's line" />
          <Line label="Units in recovery" value={int(H?.unitsInRecovery)} title="Units that need a run of five-star reviews to get back above the line" />
        </Card>

        <Card title="Listings" href="/admin" hint="Open the Listing desk: what needs an administrator today" block={gm}>
          <Big value={LS ? int(LS.live) : '—'} label={LS ? `live of ${int(LS.active)} active` : 'live listings'} />
          <Line label="Not connected to a channel" value={int(LS?.notConnected)} title="Active and listed in Guesty, but no channel connection is complete" />
          <Line label="Unlisted in Guesty" value={int(LS?.unlisted)} />
          <Line label="Inactive" value={int(LS?.inactive)} />
          <Line label={`New in ${gm.d?.listings?.windowDays || 90} days`} value={int(LS?.newCount)}>{LS ? <span className="text-muted">{LS.newLive} live · {LS.newNotLive} not</span> : null}</Line>
          <Line label="Created to first booking" value={LS && LS.medianToFirstBooking != null ? daysText(LS.medianToFirstBooking) : '—'} title={LS ? `Median over the ${LS.sample} new listings that have a booking` : undefined} />
          <Line label="Optimised, 7 days" value={adminTile(/optimi[sz]ed/i)} />
          <Line label="Channels connected, 7 days" value={adminTile(/channels connected/i)} />
        </Card>

        <Card title="Today" href="/command" hint="Open Today: the day on one page" block={kpi}>
          <Big value={T ? one(T.occupancy) + '%' : '—'} label={T ? `occupied tonight · ${int(T.inHouse)} of ${int(T.units)} units` : 'occupied tonight'} />
          <Line label="Arrivals" value={int(T?.arrivals)} />
          <Line label="Departures" value={int(T?.departures)} />
          <Line label="Same-day turns" value={int(T?.sameDayTurns)} />
          <Line label="Cleans done" value={T ? `${int(T.cleansDone)} of ${int(T.cleansScheduled)}` : '—'} />
          <Line label="Arrivals, next 7 days" value={int(T?.arrivals7)} />
          <Line label="Open guest issues" value={int(T?.openGlitches)} />
          <Line label="Guests waiting on a reply" value={int(tiles?.guestDesk?.messages)} title="Guest threads where the last word is the guest's" />
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-5">
        {/* 2. What is waiting on a decision. Every row holds its place, with a 0 when it is clear. */}
        <LeanSection title="Waiting on a decision" n={queue.some(r => r.n != null) ? waiting : undefined}>
          <LeanList>
            {queue.map(r => (
              <LeanRow key={r.key}
                lead={<span className={'shrink-0 w-10 text-right text-[15px] font-bold tabular-nums ' + (r.n ? 'text-ink' : 'text-muted/60')}>{r.n == null ? '—' : r.n}</span>}
                name={r.label}
                meta={r.detail || undefined}
                tags={r.n == null && !r.block.loading ? <Tag tone="amber" title={r.block.err || 'This read did not come back'}>could not read</Tag> : r.urgent && r.n ? <Tag tone="rose">act today</Tag> : null}
                actions={<a href={r.href} title={r.hint} className="text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>} />
            ))}
          </LeanList>
        </LeanSection>

        {/* 3. The team's week. */}
        <LeanSection title="Team, last 7 days" right={score.d?.week?.label ? <span className="text-muted">{score.d.week.label}</span> : undefined}>
          {score.err && !score.d ? <LeanEmpty>Could not read the scorecards just now.</LeanEmpty> : (
            <LeanList>
              {teamRows.map(({ t, card }) => (
                <LeanRow key={t.key}
                  name={t.label}
                  meta={card ? card.completed.slice(0, 3).map(c => `${c.label} ${c.value}`).join(' · ') : score.loading ? 'loading…' : '—'}
                  actions={<a href={`/scoreboard?team=${t.key}&period=week`} title={`Open the ${t.label} scorecard and leaderboard`} className="text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>} />
              ))}
              <LeanRow name="Team portals" meta="Each person's schedule, cleans, inspections, training and documents"
                actions={<a href="/training" title="Open Team portals: the whole team in one table" className="text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>} />
              <LeanRow name="Labor" meta="Payroll against cleans: cost per clean, people and days"
                actions={<a href="/labor" title="Open Team: payroll against cleans" className="text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>} />
            </LeanList>
          )}
        </LeanSection>
      </div>

      {/* 4. New listings: live or not, and how long from created. */}
      <LeanSection title={`New listings, last ${gm.d?.listings?.windowDays || 90} days`} n={gm.d?.listings ? gm.d.listings.fresh.length : undefined}
        right={<a href="/admin" className="text-brand-700 font-semibold hover:underline">Listing desk →</a>}>
        {gm.loading && !gm.d ? <LeanEmpty>Loading…</LeanEmpty>
          : !gm.d?.listings ? <LeanEmpty>Could not read the listings just now.</LeanEmpty>
            : gm.d.listings.fresh.length ? <ListingsTable rows={gm.d.listings.fresh} />
              : <LeanEmpty>No listing was created in the last {gm.d.listings.windowDays} days.</LeanEmpty>}
        {gm.d?.listings ? <p className="text-[11.5px] text-muted mt-1.5 px-1">Live means active and listed in Guesty with at least one channel connected. Age counts from the day the listing was created in Guesty. Not-live listings are first, oldest first.</p> : null}
      </LeanSection>

      {/* 5. Owner onboarding. */}
      <LeanSection title="Owner onboarding" n={ob ? ob.open : undefined}
        right={<a href="/owner-onboarding" className="text-brand-700 font-semibold hover:underline">Owner onboarding →</a>}>
        {gm.loading && !gm.d ? <LeanEmpty>Loading…</LeanEmpty>
          : !ob ? <LeanEmpty>Could not read the onboardings just now.</LeanEmpty>
            : ob.rows.length ? <OnboardTable rows={ob.rows} />
              : <LeanEmpty>No owner onboarding is open.</LeanEmpty>}
      </LeanSection>

      {gm.d ? <p className="text-[11px] text-muted px-1">Listings, onboarding and the decision counts were read {new Date(gm.d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET and refresh every five minutes; Reload reads them again now.</p> : null}
    </div>
  )
}
