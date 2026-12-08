// THE GM DASHBOARD'S KPIs — the catalog and the rules, with no imports (Jon, 2026-12-07: "revamp and
// improve the GM dashboard. Should have filters, date ranges and more. This should be super robust
// and smart and should track and manage all important KPIs").
//
// ONE LIST. Every KPI the dashboard tracks is one row of KPIS below: where it lives, how it is
// written, which direction is good, and where its number is read from. The page draws tiles, tables
// and signals from this list and nothing else, so adding a KPI is adding a row.
//
// WHERE NUMBERS COME FROM. Nothing is calculated here. Each KPI reads a field of a board that already
// exists (/api/kpi, /api/reviews/kpi, /api/command/day, /api/gm) — the same field that board's own
// page shows — with the previous period's value when the board gives one.
//
// TRACK AND MANAGE.
//   · vs the previous period: the change, in the KPI's own terms (%, points, or the number itself)
//   · vs a TARGET the GM sets (app_settings `gm_targets`): on target or off, and by how much
//   · SIGNALS: what moved the wrong way, what is off target, what is going well — ranked
// No target is seeded: a target is the business's own number, typed by the GM on the dashboard.
//
// HONEST BLANKS. A KPI whose board did not answer is null and draws as a dash. Null is never 0, and a
// change is never worked out against a missing or zero previous value.
//
// STANDING RULES KEPT (Jon): time in Breezeway is not a stat here; cleans are departure cleans; the
// labor numbers are a guide and never coloured as a miss.

export type TabKey = 'revenue' | 'guests' | 'operations' | 'listings' | 'owners' | 'team'
export type Fmt = 'money' | 'pct' | 'num' | 'score' | 'hours' | 'days'
export type ChangeKind = 'pct' | 'pts' | 'abs'
export type Better = 'up' | 'down' | 'none'

export type KpiDef = {
  key: string
  tab: TabKey
  label: string
  /** One line: what it is, in plain words. */
  hint: string
  fmt: Fmt
  /** Which way is good. 'none' = a volume to read, not a score to chase. */
  better: Better
  change: ChangeKind
  /** The page the number comes from. */
  href: string
  /** A dollar figure: hidden from people who do not see money. */
  money?: boolean
  /** One of the tiles on the Overview. */
  headline?: boolean
  /** Follows the date range and the market / building filter. False = a count as of now, portfolio-wide. */
  ranged: boolean
  /** A guide, never shown as a miss (Jon's labor rule). */
  quiet?: boolean
}

/** The boards the dashboard reads, as they come back (any may be null). */
export type Sources = { kpi?: any; rev?: any; day?: any; listings?: any; onboarding?: any; queue?: any }
type Read = { v: number | null; p?: number | null }
const n = (x: any): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const at = (o: any, path: string): any => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o)
const pick = (src: any, vPath: string, pPath?: string): Read => ({ v: n(at(src, vPath)), p: pPath ? n(at(src, pPath)) : null })

export const TABS: { key: TabKey; label: string; blurb: string }[] = [
  { key: 'revenue', label: 'Revenue', blurb: 'What the nights in this range earned, and how full they were.' },
  { key: 'guests', label: 'Guests', blurb: 'Reviews, sentiment and how fast guests are answered.' },
  { key: 'operations', label: 'Operations', blurb: 'The work: cleans, maintenance, inspections, and how much of it was done on time.' },
  { key: 'listings', label: 'Listings', blurb: 'What is live, what a guest cannot book, and how fast new listings start selling.' },
  { key: 'owners', label: 'Owners', blurb: 'Onboardings, statements, claims and money still to collect.' },
  { key: 'team', label: 'Team', blurb: 'Payroll against the work, as a guide.' },
]

export const KPIS: (KpiDef & { read: (s: Sources) => Read })[] = [
  // ---- Revenue (the range) ----
  { key: 'revenue', tab: 'revenue', label: 'Revenue', hint: 'Revenue earned by the nights stayed in this range', fmt: 'money', better: 'up', change: 'pct', href: '/revenue/sales', money: true, headline: true, ranged: true, read: s => pick(s.kpi, 'revenue.total', 'revenue.totalPrev') },
  { key: 'occupancy', tab: 'revenue', label: 'Occupancy', hint: 'Guest nights over the nights that could be sold', fmt: 'pct', better: 'up', change: 'pts', href: '/revenue/sales', headline: true, ranged: true, read: s => pick(s.kpi, 'revenue.occupancy', 'revenue.occupancyPrev') },
  { key: 'adr', tab: 'revenue', label: 'ADR', hint: 'Average nightly rate on guest nights', fmt: 'money', better: 'up', change: 'pct', href: '/revenue/sales', money: true, headline: true, ranged: true, read: s => pick(s.kpi, 'revenue.adr', 'revenue.adrPrev') },
  { key: 'revpar', tab: 'revenue', label: 'RevPAR', hint: 'Revenue per night that could be sold', fmt: 'money', better: 'up', change: 'pct', href: '/revenue/sales', money: true, headline: true, ranged: true, read: s => pick(s.kpi, 'revenue.revpar', 'revenue.revparPrev') },
  { key: 'guest_nights', tab: 'revenue', label: 'Guest nights', hint: 'Nights a paying guest stayed', fmt: 'num', better: 'none', change: 'pct', href: '/revenue/sales', ranged: true, read: s => pick(s.kpi, 'revenue.guestNights') },
  { key: 'owner_nights', tab: 'revenue', label: 'Owner nights', hint: 'Nights held by owners or friends and family: inventory, not sales', fmt: 'num', better: 'none', change: 'pct', href: '/revenue/sales', ranged: true, read: s => pick(s.kpi, 'revenue.ownerNights') },
  { key: 'clean_fees', tab: 'revenue', label: 'Cleaning fees', hint: 'Cleaning fees collected on the stays in this range', fmt: 'money', better: 'up', change: 'pct', href: '/labor', money: true, ranged: true, read: s => pick(s.kpi, 'cleaning.revenue', 'cleaning.revenuePrev') },

  // ---- Guests (the range) ----
  { key: 'review_avg', tab: 'guests', label: 'Review average', hint: 'Average review score across channels, on a 5-point scale', fmt: 'score', better: 'up', change: 'abs', href: '/reviews', headline: true, ranged: true, read: s => pick(s.rev, 'headline.avg', 'headline.prevAvg') },
  { key: 'five_star', tab: 'guests', label: 'Five-star share', hint: 'Share of reviews that are five stars', fmt: 'pct', better: 'up', change: 'pts', href: '/reviews', headline: true, ranged: true, read: s => pick(s.rev, 'headline.fiveShare', 'headline.prevFiveShare') },
  { key: 'reviews', tab: 'guests', label: 'Reviews received', hint: 'Reviews that came in during this range', fmt: 'num', better: 'none', change: 'pct', href: '/reviews', ranged: true, read: s => pick(s.rev, 'headline.n') },
  { key: 'low_reviews', tab: 'guests', label: 'Low reviews', hint: 'Reviews under the line for their channel', fmt: 'num', better: 'down', change: 'pct', href: '/reviews', ranged: true, read: s => pick(s.rev, 'headline.lowCount') },
  { key: 'reply_coverage', tab: 'guests', label: 'Reviews replied to', hint: 'Share of the reviews in this range that have a reply', fmt: 'pct', better: 'up', change: 'pts', href: '/reviews', ranged: true, read: s => pick(s.rev, 'headline.replyCoverage') },
  { key: 'reviews_waiting', tab: 'guests', label: 'Reviews waiting for a reply', hint: 'Reviews in this range with no reply yet', fmt: 'num', better: 'down', change: 'pct', href: '/reviews', ranged: true, read: s => pick(s.rev, 'headline.awaitingReply') },
  { key: 'happy', tab: 'guests', label: 'Happy guest threads', hint: 'Share of scanned guest conversations that read happy or neutral', fmt: 'pct', better: 'up', change: 'pts', href: '/inbox', ranged: true, read: s => pick(s.kpi, 'sentiment.happyPct', 'sentiment.happyPctPrev') },
  { key: 'welcome_calls', tab: 'guests', label: 'Welcome calls made', hint: 'Share of arrivals in this range that got their welcome call', fmt: 'pct', better: 'up', change: 'pts', href: '/welcome-calls', ranged: true, read: s => pick(s.kpi, 'welcome.pct', 'welcome.pctPrev') },
  { key: 'issues_opened', tab: 'guests', label: 'Guest issues opened', hint: 'Guest issues logged in this range', fmt: 'num', better: 'down', change: 'pct', href: '/glitches', ranged: true, read: s => pick(s.kpi, 'glitches.opened', 'glitches.openedPrev') },
  { key: 'issues_open', tab: 'guests', label: 'Guest issues still open', hint: 'Issues opened in this range that are not closed', fmt: 'num', better: 'down', change: 'pct', href: '/glitches', ranged: true, read: s => pick(s.kpi, 'glitches.open') },
  { key: 'issue_cost', tab: 'guests', label: 'Refunds and credits on issues', hint: 'Money given back on guest issues in this range', fmt: 'money', better: 'down', change: 'pct', href: '/glitches', money: true, ranged: true, read: s => pick(s.kpi, 'glitches.cost', 'glitches.costPrev') },

  // ---- Operations (the range) ----
  { key: 'departure_cleans', tab: 'operations', label: 'Departure cleans', hint: 'Turnover cleans done in this range', fmt: 'num', better: 'none', change: 'pct', href: '/schedule', ranged: true, read: s => pick(s.kpi, 'cleaning.turns', 'cleaning.turnsPrev') },
  { key: 'tasks_done', tab: 'operations', label: 'Tasks completed', hint: 'Cleans, maintenance and inspections finished', fmt: 'num', better: 'none', change: 'pct', href: '/plan', ranged: true, read: s => pick(s.kpi, 'work.completed', 'work.completedPrev') },
  { key: 'completion', tab: 'operations', label: 'Work completed', hint: 'Share of the scheduled tasks that were finished', fmt: 'pct', better: 'up', change: 'pts', href: '/plan', headline: true, ranged: true, read: s => pick(s.kpi, 'work.completionRate', 'work.completionRatePrev') },
  { key: 'on_time', tab: 'operations', label: 'Finished on time', hint: 'Share of finished tasks done by their due date', fmt: 'pct', better: 'up', change: 'pts', href: '/plan', ranged: true, read: s => pick(s.kpi, 'work.onTimeRate', 'work.onTimeRatePrev') },
  { key: 'maintenance', tab: 'operations', label: 'Maintenance completed', hint: 'Maintenance tasks finished', fmt: 'num', better: 'none', change: 'pct', href: '/maintenance', ranged: true, read: s => pick(s.kpi, 'work.maintenance', 'work.maintenancePrev') },
  { key: 'inspections', tab: 'operations', label: 'Inspections completed', hint: 'Inspections finished', fmt: 'num', better: 'none', change: 'pct', href: '/scoreboard', ranged: true, read: s => pick(s.kpi, 'work.inspections', 'work.inspectionsPrev') },
  { key: 'issues_overdue', tab: 'operations', label: 'Guest issues overdue', hint: 'Open guest issues past their due time, right now', fmt: 'num', better: 'down', change: 'pct', href: '/glitches', ranged: false, read: s => pick(s.day, 'tiles.glitches.overdue') },

  // ---- Listings (as of now; filtered by market and building, not by date) ----
  { key: 'live', tab: 'listings', label: 'Live listings', hint: 'Active and listed in Guesty with at least one channel connected', fmt: 'num', better: 'up', change: 'pct', href: '/admin', headline: true, ranged: false, read: s => pick(s.listings, 'live') },
  { key: 'not_connected', tab: 'listings', label: 'Not connected to a channel', hint: 'Active and listed, but no channel connection is complete', fmt: 'num', better: 'down', change: 'pct', href: '/admin', ranged: false, read: s => pick(s.listings, 'notConnected') },
  { key: 'unlisted', tab: 'listings', label: 'Unlisted in Guesty', hint: 'Active but switched to unlisted', fmt: 'num', better: 'down', change: 'pct', href: '/admin', ranged: false, read: s => pick(s.listings, 'unlisted') },
  { key: 'inactive', tab: 'listings', label: 'Inactive', hint: 'Inactive in Guesty', fmt: 'num', better: 'none', change: 'pct', href: '/admin', ranged: false, read: s => pick(s.listings, 'inactive') },
  { key: 'new_listings', tab: 'listings', label: 'New listings, 90 days', hint: 'Listings created in Guesty in the last 90 days', fmt: 'num', better: 'none', change: 'pct', href: '/admin', ranged: false, read: s => pick(s.listings, 'newCount') },
  { key: 'first_booking', tab: 'listings', label: 'Created to first booking', hint: 'Median days from a new listing being created to its first confirmed booking', fmt: 'days', better: 'down', change: 'abs', href: '/admin', ranged: false, read: s => pick(s.listings, 'medianToFirstBooking') },

  // ---- Owners (as of now, portfolio-wide) ----
  { key: 'onboarding_open', tab: 'owners', label: 'Owner onboardings open', hint: 'Homes being onboarded that are not live yet', fmt: 'num', better: 'none', change: 'pct', href: '/owner-onboarding', ranged: false, read: s => pick(s.onboarding, 'open') },
  { key: 'onboarding_late', tab: 'owners', label: 'Onboardings past live date', hint: 'Open onboardings whose live date has passed', fmt: 'num', better: 'down', change: 'pct', href: '/owner-onboarding', ranged: false, read: s => pick(s.onboarding, 'late') },
  { key: 'statements_flagged', tab: 'owners', label: 'Statement items flagged', hint: 'Owner-statement lines a reviewer marked to review or act on', fmt: 'num', better: 'down', change: 'pct', href: '/owner-audit', ranged: false, read: s => { const q = s.queue && s.queue.statements; return { v: q ? n(q.review + q.action) : null } } },
  { key: 'claims_open', tab: 'owners', label: 'Claims open', hint: 'Damage claims not yet closed', fmt: 'num', better: 'down', change: 'pct', href: '/claims', ranged: false, read: s => pick(s.day, 'tiles.claims.open') },
  { key: 'claims_due', tab: 'owners', label: 'Claims due soon', hint: 'Claims close to their channel filing deadline', fmt: 'num', better: 'down', change: 'pct', href: '/claims', ranged: false, read: s => pick(s.day, 'tiles.claims.dueSoon') },
  { key: 'unpaid', tab: 'owners', label: 'Unpaid stays', hint: 'Direct, Vrbo and Google stays with a balance to collect', fmt: 'num', better: 'down', change: 'pct', href: '/command', ranged: false, read: s => pick(s.queue, 'unpaid.count') },

  // ---- Team (the range; a guide, never a miss) ----
  { key: 'labor_cost', tab: 'team', label: 'Payroll', hint: 'Homebase payroll for the range', fmt: 'money', better: 'none', change: 'pct', href: '/labor', money: true, ranged: true, quiet: true, read: s => pick(s.kpi, 'labor.cost', 'labor.costPrev') },
  { key: 'labor_share', tab: 'team', label: 'Payroll as a share of revenue', hint: 'Payroll over the revenue earned in the same range', fmt: 'pct', better: 'none', change: 'pts', href: '/labor', money: true, ranged: true, quiet: true, read: s => pick(s.kpi, 'labor.costRatio') },
  { key: 'people', tab: 'team', label: 'People on payroll', hint: 'People with hours in the range', fmt: 'num', better: 'none', change: 'pct', href: '/labor', ranged: true, quiet: true, read: s => pick(s.kpi, 'labor.people') },
]

export const KPI_KEYS: string[] = KPIS.map(k => k.key)
export const isKpiKey = (k: any): boolean => typeof k === 'string' && KPI_KEYS.indexOf(k) >= 0

export type KpiRow = KpiDef & {
  value: number | null
  prev: number | null
  /** The change in the KPI's own terms (see `change`); null without a usable previous value. */
  delta: number | null
  /** +1 better, -1 worse, 0 flat or no direction; null with no delta. */
  trend: 1 | -1 | 0 | null
  target: number | null
  /** 'on' / 'off' against the target; 'none' with no target, no value, or a quiet KPI. */
  status: 'on' | 'off' | 'none'
  /** How far from the target, as a share of the target (0.12 = 12% short); null when not off target. */
  miss: number | null
  hidden: boolean
}

/** The change between two values in a KPI's own terms. */
export function delta(kind: ChangeKind, v: number | null, p: number | null | undefined): number | null {
  if (v == null || p == null) return null
  if (kind === 'pct') return p === 0 ? null : Math.round(((v - p) / Math.abs(p)) * 1000) / 10
  return Math.round((v - p) * 100) / 100
}

/** A target is a finite number that makes sense for the format; anything else is no target. */
export function cleanTarget(fmt: Fmt, raw: any): number | null {
  const x = typeof raw === 'string' ? Number(raw.replace(/[$,%\s]/g, '')) : raw
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) return null
  if (fmt === 'pct' && x > 100) return null
  if (fmt === 'score' && x > 5) return null
  if (x > 1e9) return null
  return Math.round(x * 100) / 100
}

export function kpiRows(src: Sources, targets?: Record<string, any> | null, opts?: { showMoney?: boolean }): KpiRow[] {
  const showMoney = !opts || opts.showMoney !== false
  return KPIS.map(def => {
    const { read, ...d } = def
    const hidden = !!d.money && !showMoney
    const r = hidden ? { v: null, p: null } : read(src || {})
    const value = r.v, prev = r.p == null ? null : r.p
    const dl = delta(d.change, value, prev)
    const trend: KpiRow['trend'] = dl == null ? null : dl === 0 || d.better === 'none' ? 0 : (dl > 0) === (d.better === 'up') ? 1 : -1
    const target = targets ? cleanTarget(d.fmt, targets[d.key]) : null
    let status: KpiRow['status'] = 'none', miss: number | null = null
    if (target != null && value != null && d.better !== 'none' && !d.quiet) {
      const on = d.better === 'up' ? value >= target : value <= target
      status = on ? 'on' : 'off'
      if (!on) miss = target === 0 ? 1 : Math.round((Math.abs(value - target) / Math.abs(target)) * 1000) / 1000
    }
    return { ...d, value, prev, delta: dl, trend, target, status, miss, hidden }
  })
}

// ---- Words ----

export function fmtValue(fmt: Fmt, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (fmt === 'money') {
    const a = Math.abs(v), s = v < 0 ? '-' : ''
    if (a >= 1_000_000) return s + '$' + (Math.round(a / 10_000) / 100) + 'M'
    if (a >= 100_000) return s + '$' + Math.round(a / 1000) + 'k'
    if (a >= 10_000) return s + '$' + (Math.round(a / 100) / 10) + 'k'
    return s + '$' + Math.round(a).toLocaleString('en-US')
  }
  if (fmt === 'pct') return (Math.round(v * 10) / 10) + '%'
  if (fmt === 'score') return v.toFixed(2)
  if (fmt === 'hours') return v >= 48 ? (Math.round(v / 2.4) / 10) + ' days' : (Math.round(v * 10) / 10) + ' h'
  if (fmt === 'days') return v === 1 ? '1 day' : (Math.round(v * 10) / 10) + ' days'
  return Math.round(v).toLocaleString('en-US')
}

/** "+4.2%", "-2.7 pts", "+0.14": the change as it is written beside a value. */
export function fmtDelta(row: { change: ChangeKind; fmt: Fmt }, d: number | null): string {
  if (d == null) return ''
  const sign = d > 0 ? '+' : d < 0 ? '-' : ''
  const a = Math.abs(d)
  if (row.change === 'pct') return sign + (a >= 10 ? Math.round(a) : Math.round(a * 10) / 10) + '%'
  if (row.change === 'pts') return sign + (Math.round(a * 10) / 10) + ' pts'
  if (row.fmt === 'score') return sign + a.toFixed(2)
  return sign + (Math.round(a * 10) / 10)
}

// ---- Signals ----

export type Signal = { kind: 'attention' | 'win'; key: string; text: string; href: string; weight: number }

/** How big a move has to be before it is worth a line. */
const MOVE: Record<ChangeKind, number> = { pct: 10, pts: 3, abs: 0.1 }

/**
 * WHAT TO LOOK AT, RANKED. Off-target KPIs first (by how far off), then KPIs that moved the wrong way
 * by more than a threshold; wins are the mirror. A KPI appears once, under its strongest reason.
 * Counts as of now (ranged: false) have no previous period, so only a target can raise them.
 */
export function signals(rows: KpiRow[], periodWords: string): { attention: Signal[]; wins: Signal[] } {
  const attention: Signal[] = [], wins: Signal[] = []
  for (const r of rows) {
    if (r.hidden || r.value == null || r.quiet) continue
    const val = fmtValue(r.fmt, r.value)
    if (r.status === 'off') {
      attention.push({ kind: 'attention', key: r.key, href: r.href, weight: 100 + Math.min(99, Math.round((r.miss || 0) * 100)),
        text: `${r.label}: ${val}, ${r.better === 'up' ? 'under' : 'over'} the ${fmtValue(r.fmt, r.target)} target` + (r.delta != null && r.trend === -1 ? ` and ${fmtDelta(r, r.delta)} ${periodWords}` : '') })
      continue
    }
    const big = r.delta != null && Math.abs(r.delta) >= MOVE[r.change]
    if (big && r.trend === -1) {
      attention.push({ kind: 'attention', key: r.key, href: r.href, weight: Math.min(99, Math.round(Math.abs(r.delta as number) / MOVE[r.change] * 10)),
        text: `${r.label}: ${val}, ${fmtDelta(r, r.delta)} ${periodWords}` })
    } else if (r.status === 'on' && r.target != null) {
      wins.push({ kind: 'win', key: r.key, href: r.href, weight: 50 + (big && r.trend === 1 ? 10 : 0),
        text: `${r.label}: ${val}, ${r.better === 'up' ? 'at or above' : 'at or under'} the ${fmtValue(r.fmt, r.target)} target` })
    } else if (big && r.trend === 1 && !(r.fmt === 'money' && r.value === 0)) {
      // Money that fell to exactly nothing is as likely "not logged yet" as a win: it stays in its table, unraised.
      wins.push({ kind: 'win', key: r.key, href: r.href, weight: Math.min(49, Math.round(Math.abs(r.delta as number) / MOVE[r.change] * 10)),
        text: `${r.label}: ${val}, ${fmtDelta(r, r.delta)} ${periodWords}` })
    }
  }
  const by = (a: Signal, b: Signal) => b.weight - a.weight || a.key.localeCompare(b.key)
  return { attention: attention.sort(by), wins: wins.sort(by) }
}

// ---- The read: the period in plain sentences ----

/** "up 24%", "down 2.7 pts", "up 0.02"; nothing when there is no change to speak of. */
export function movedWords(r: { change: ChangeKind; fmt: Fmt; delta: number | null }): string {
  if (r.delta == null || r.delta === 0) return ''
  return (r.delta > 0 ? 'up ' : 'down ') + fmtDelta(r, Math.abs(r.delta)).replace(/^\+/, '')
}

/**
 * THE READ. What a GM would say out loud after looking at the numbers: one lead sentence and up to
 * three more, built only from figures that came back. Nothing is rounded into a claim — every
 * sentence is a value and its change, in words. A figure that is hidden or missing is left out.
 */
export function readout(rows: KpiRow[], periodWords: string): { lead: string; rest: string[] } {
  const by: Record<string, KpiRow> = {}
  for (const r of rows) by[r.key] = r
  const f = (k: string): KpiRow | null => (by[k] && by[k].value != null && !by[k].hidden ? by[k] : null)
  const val = (r: KpiRow) => fmtValue(r.fmt, r.value)
  const on = periodWords.replace(/^vs /, 'on ')
  const tail = (r: KpiRow, withPeriod: boolean) => { const m = movedWords(r); return m ? `, ${m}${withPeriod ? ' ' + on : ''}` : withPeriod ? `, level ${periodWords.replace(/^vs /, 'with ')}` : '' }
  const rest: string[] = []
  const rev = f('revenue'), occ = f('occupancy'), adr = f('adr')
  let lead = ''
  if (rev) lead = `Revenue is ${val(rev)}${rev.prev != null ? tail(rev, true) : ''}.`
  else if (occ) lead = `Occupancy is ${val(occ)}${occ.prev != null ? tail(occ, true) : ''}.`
  if (occ && rev) rest.push(`Occupancy is ${val(occ)}${tail(occ, false)}` + (adr ? `, at an average rate of ${val(adr)}${tail(adr, false)}.` : '.'))
  else if (adr) rest.push(`The average rate is ${val(adr)}${tail(adr, false)}.`)
  const ra = f('review_avg'), five = f('five_star')
  if (ra) rest.push(`Guests rate us ${val(ra)}${tail(ra, false)}` + (five ? `; ${val(five)} of reviews are five-star.` : '.'))
  const done = f('completion'), time = f('on_time')
  if (done) rest.push(`${val(done)} of scheduled work was completed${tail(done, false)}` + (time ? `, ${val(time)} of it on time.` : '.'))
  return { lead, rest }
}

// ---- The date range ----

export type RangeKey = '7' | '30' | '90' | 'mtd' | 'lastm' | 'ytd' | 'custom'
export const RANGES: { key: RangeKey; label: string }[] = [
  { key: '7', label: '7 days' }, { key: '30', label: '30 days' }, { key: '90', label: '90 days' },
  { key: 'mtd', label: 'This month' }, { key: 'lastm', label: 'Last month' }, { key: 'ytd', label: 'Year to date' },
]
const isYmd = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T12:00:00Z'))
const addDays = (d: string, k: number) => new Date(Date.parse(d + 'T12:00:00Z') + k * 86400000).toISOString().slice(0, 10)

/** The first and last day a range covers, given today (Eastern, YYYY-MM-DD). A bad custom range falls back to 30 days. */
export function rangeDates(key: RangeKey, today: string, custom?: { from?: string; to?: string }): { from: string; to: string } {
  if (key === 'custom' && custom && isYmd(custom.from) && isYmd(custom.to)) {
    let a = custom.from as string, b = custom.to as string
    if (a > b) { const t = a; a = b; b = t }
    if (b > today) b = today
    if (a > b) a = b
    // The boards read at most a year at a time.
    if (Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z') > 365 * 86400000) a = addDays(b, -365)
    return { from: a, to: b }
  }
  if (key === 'mtd') return { from: today.slice(0, 8) + '01', to: today }
  if (key === 'ytd') return { from: today.slice(0, 4) + '-01-01', to: today }
  if (key === 'lastm') {
    const lastOfPrev = addDays(today.slice(0, 8) + '01', -1)
    return { from: lastOfPrev.slice(0, 8) + '01', to: lastOfPrev }
  }
  const days = key === '7' ? 7 : key === '90' ? 90 : 30
  return { from: addDays(today, -(days - 1)), to: today }
}
