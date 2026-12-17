// BOARD KPI STRIPS (Jon 2026-12-17: "KPIs on each of the important boards ... glitches open, closed in the last seven
// days, average time for it to be closed, refund given ... claims open, closed, paid out ... select range").
// Pure: rows in, numbers out. Every number is computed from stored data; a number the data can't support is null and
// the strip shows "Not tracked yet" (spec rule: never fake a number). Each range figure has the prior period of equal
// length beside it. Snapshot figures (open now, waiting now) have no prior.
// Pillar: Absolute clarity.

export type Range = { from: string; to: string } // ISO instants, [from, to)
export type Kpi = { /** 'channels': drawn as the small row under the tiles */ row?: 'channels'; key: string; label: string; value: number | null; prior?: number | null; unit?: 'count' | 'hours' | 'usd' | 'pct' | 'stars' | 'sec'; sub?: string; alert?: boolean; note?: string }

const t = (v: any): number => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : NaN }
const inR = (v: any, r: Range) => { const n = t(v); return Number.isFinite(n) && n >= t(r.from) && n < t(r.to) }
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10)
const hrs = (a: any, b: any) => (t(b) - t(a)) / 3600e3

/** The prior period: the same length, ending where this one starts. */
export function priorRange(r: Range): Range {
  const len = t(r.to) - t(r.from)
  return { from: new Date(t(r.from) - len).toISOString(), to: r.from }
}

/** A preset or custom range, in Eastern days. `today` is the Eastern YYYY-MM-DD; days counts back including today. */
export function rangeFor(preset: string, today: string, custom?: { from?: string; to?: string }): Range {
  const day = (ymd: string) => new Date(ymd + 'T05:00:00Z') // midnight Eastern (EST); one hour off in summer is fine for a strip
  const plus = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10)
  const ymd = /^\d{4}-\d{2}-\d{2}$/
  if (preset === 'custom' && custom && ymd.test(custom.from || '') && ymd.test(custom.to || '') && (custom.from as string) <= (custom.to as string))
    return { from: day(custom.from as string).toISOString(), to: day(plus(custom.to as string, 1)).toISOString() }
  const days = preset === 'today' ? 1 : preset === '30d' ? 30 : 7
  return { from: day(plus(today, 1 - days)).toISOString(), to: day(plus(today, 1)).toISOString() }
}

type Hist = { at?: string; action?: string; to?: string }
const hist = (h: any): Hist[] => (Array.isArray(h) ? h : [])

export type GlitchRow = { created_at: string; closed_at?: string | null; closed_at_estimated?: boolean | null; status?: string | null; refund_approved?: number | null; refund_approved_at?: string | null; history?: any }

function glitchPeriod(rows: GlitchRow[], r: Range) {
  const opened = rows.filter(g => inR(g.created_at, r)).length
  const closedRows = rows.filter(g => g.status === 'closed' && inR(g.closed_at, r))
  const closeHrs = closedRows.filter(g => !g.closed_at_estimated).map(g => hrs(g.created_at, g.closed_at)).filter(h => h >= 0)
  const taskHrs: number[] = []
  let reopened = 0
  for (const g of rows) {
    const h = hist(g.history)
    if (inR(g.created_at, r)) { const p = h.find(x => x.action === 'pushed_to_breezeway'); if (p && p.at) { const v = hrs(g.created_at, p.at); if (v >= 0) taskHrs.push(v) } }
    let wasClosed = false
    for (const x of h) {
      if (x.action !== 'moved') continue
      if (wasClosed && x.to && x.to !== 'closed' && inR(x.at, r)) reopened++
      wasClosed = x.to === 'closed'
    }
  }
  const refunds = rows.filter(g => Number(g.refund_approved) > 0 && inR(g.refund_approved_at, r))
  return { opened, closed: closedRows.length, closeHrs: r1(mean(closeHrs)), taskHrs: r1(mean(taskHrs)), reopened, refundN: refunds.length, refundUsd: Math.round(refunds.reduce((a, g) => a + Number(g.refund_approved), 0)) }
}

export function glitchKpis(rows: GlitchRow[], r: Range): Kpi[] {
  const a = glitchPeriod(rows, r), b = glitchPeriod(rows, priorRange(r))
  const pct = a.opened ? Math.round((a.closed / a.opened) * 100) : null
  return [
    { key: 'opened', label: 'Opened', value: a.opened, prior: b.opened, unit: 'count' },
    { key: 'closed', label: 'Closed', value: a.closed, prior: b.closed, unit: 'count', sub: pct == null ? undefined : pct + '% of opened' },
    { key: 'closeHrs', label: 'Avg time to close', value: a.closeHrs, prior: b.closeHrs, unit: 'hours' },
    { key: 'taskHrs', label: 'Time to task', sub: 'Breezeway task opened', value: a.taskHrs, prior: b.taskHrs, unit: 'hours' },
    { key: 'refunds', label: 'Refunds given', value: a.refundUsd, prior: b.refundUsd, unit: 'usd', sub: a.refundN + (a.refundN === 1 ? ' refund' : ' refunds') },
    { key: 'reopened', label: 'Reopened', value: a.reopened, prior: b.reopened, unit: 'count' },
  ]
}

export type ClaimRow = { stage: string; outcome?: string | null; submitted_on?: string | null; decided_on?: string | null; paid_on?: string | null; amount_paid?: number | null; amount_sought?: number | null; receipts?: number }

function claimPeriod(rows: ClaimRow[], r: Range) {
  const filed = rows.filter(c => inR(c.submitted_on, r)).length
  const decided = rows.filter(c => inR(c.decided_on, r))
  const won = decided.filter(c => c.outcome === 'won' || c.outcome === 'partial').length
  const lost = decided.filter(c => c.outcome === 'denied').length
  const paid = rows.filter(c => inR(c.paid_on, r) && Number(c.amount_paid) > 0)
  return { filed, closed: decided.length, won, lost, paidN: paid.length, paidUsd: Math.round(paid.reduce((a, c) => a + Number(c.amount_paid), 0)) }
}

export function claimKpis(rows: ClaimRow[], r: Range): Kpi[] {
  const a = claimPeriod(rows, r), b = claimPeriod(rows, priorRange(r))
  // Same rule as the board header (claimTotals in lib/claims.ts): open = anything not closed, so the tile and the list agree.
  const open = rows.filter(c => c.stage !== 'closed')
  // A receipt only matters before the channel decides.
  const preDecision = open.filter(c => c.stage !== 'decided' && c.stage !== 'settle')
  const waiting = rows.filter(c => (c.outcome === 'won' || c.outcome === 'partial') && !c.paid_on)
  const noReceipt = preDecision.filter(c => !c.receipts).length
  return [
    { key: 'open', label: 'Open', value: open.length, unit: 'count' },
    { key: 'filed', label: 'Filed', value: a.filed, prior: b.filed, unit: 'count' },
    { key: 'closed', label: 'Decided', value: a.closed, prior: b.closed, unit: 'count', sub: `${a.won} won · ${a.lost} lost` },
    { key: 'paid', label: 'Paid out', value: a.paidUsd, prior: b.paidUsd, unit: 'usd', sub: a.paidN + (a.paidN === 1 ? ' claim' : ' claims') },
    { key: 'waiting', label: 'Awaiting payout', value: Math.round(waiting.reduce((s, c) => s + Number(c.amount_sought || 0), 0)), unit: 'usd', sub: waiting.length + (waiting.length === 1 ? ' claim' : ' claims') },
    { key: 'receipt', label: 'Missing receipt', value: noReceipt, unit: 'count', alert: noReceipt > 0, sub: 'not decided yet' },
  ]
}

// ALL REVIEWS (Jon 2026-12-17: "all available reviews except for the ones that are pulled out due to them not being active
// on that listing"). Every channel counts, a review a person dismissed included. Left out: reviews excluded because the
// listing is no longer active, and reviews the channel itself removed (no longer available anywhere).
export function reviewSkip(r: { removed_at?: string | null; exclude_reason?: string | null }): boolean {
  return !!r.removed_at || /listing no longer active|removed by the channel/i.test(String(r.exclude_reason || ''))
}
export type ReviewRow = { channel?: string | null; rating: number | null; at: string | null; replyAt: string | null; hasReply: boolean; skip: boolean }

function reviewPeriod(rows: ReviewRow[], r: Range) {
  const inside = rows.filter(x => !x.skip && inR(x.at, r))
  const rated = inside.filter(x => typeof x.rating === 'number')
  const replyHrs = inside.filter(x => x.replyAt).map(x => hrs(x.at, x.replyAt)).filter(h => h >= 0)
  return { n: inside.length, avg: rated.length ? Math.round((rated.reduce((a, x) => a + (x.rating as number), 0) / rated.length) * 100) / 100 : null, under4: rated.filter(x => (x.rating as number) < 4).length, replyHrs: r1(mean(replyHrs)) }
}

export function reviewKpis(rows: ReviewRow[], r: Range, now: string): Kpi[] {
  const a = reviewPeriod(rows, r), b = reviewPeriod(rows, priorRange(r))
  const cutoff = t(now) - 30 * 864e5
  const waiting = rows.filter(x => !x.skip && !x.hasReply && t(x.at) >= cutoff).length
  return [
    { key: 'new', label: 'New reviews', value: a.n, prior: b.n, unit: 'count' },
    { key: 'avg', label: 'Average rating', value: a.avg, prior: b.avg, unit: 'stars' },
    { key: 'under4', label: 'Under 4 stars', value: a.under4, prior: b.under4, unit: 'count' },
    { key: 'replyHrs', label: 'Time to reply', value: a.replyHrs, prior: b.replyHrs, unit: 'hours' },
    { key: 'waiting', label: 'Needs a reply', value: waiting, unit: 'count', sub: 'last 30 days' },
    ...channelKpis(rows, r),
  ]
}

// RATING BY CHANNEL at the top of Reviews (Jon 2026-12-17: "I wanna see the channel ratings at the top of the KPIs").
// One small entry per channel with reviews in the range or the prior period, most reviews first.
export function channelKpis(rows: ReviewRow[], r: Range): Kpi[] {
  const p = priorRange(r)
  const by = new Map<string, { a: number[]; b: number[] }>()
  for (const x of rows) {
    if (x.skip || typeof x.rating !== 'number') continue
    const inA = inR(x.at, r), inB = inR(x.at, p)
    if (!inA && !inB) continue
    const ch = String(x.channel || '').trim() || 'Other'
    const e = by.get(ch) || { a: [], b: [] }
    if (inA) e.a.push(x.rating); else e.b.push(x.rating)
    by.set(ch, e)
  }
  const avg = (v: number[]) => v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 100) / 100 : null
  return Array.from(by.entries()).sort((x, y) => y[1].a.length - x[1].a.length || y[1].b.length - x[1].b.length || x[0].localeCompare(y[0]))
    .map(([ch, e]) => ({ row: 'channels' as const, key: 'ch:' + ch, label: ch, value: avg(e.a), prior: avg(e.b), unit: 'stars' as const, sub: e.a.length + (e.a.length === 1 ? ' review' : ' reviews') }))
}

// ── CALLS DESK (board 9, Jon 2026-12-17) ────────────────────────────────────────────────────────────
// Phones from talkroute_calls; welcome / after-stay calls from the guest_calls log (done = reached or voicemail,
// counted on the day the call was due). answerSec is Talkroute's ring-to-answer, when its events carry it.
export type CallKpiRow = { direction: string | null; result: string | null; call_at: string; external_number: string; answerSec?: number | null }
export type CallTallyIn = { done: number; due: number }
const numK = (s: any) => String(s || '').replace(/\D/g, '').slice(-10)
function callPeriod(rows: CallKpiRow[], r: Range) {
  const inb = rows.filter(c => String(c.direction).toLowerCase() === 'inbound' && inR(c.call_at, r))
  const answered = inb.filter(c => String(c.result || '').toLowerCase() === 'answered')
  const waits = answered.map(c => c.answerSec).filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
  const missed = inb.filter(c => /^(missed|hangup)$/i.test(String(c.result || '')))
  let back = 0
  for (const m of missed) {
    const k = numK(m.external_number), at = t(m.call_at)
    if (k.length < 7) continue
    if (rows.some(c => numK(c.external_number) === k && t(c.call_at) > at && t(c.call_at) - at <= 3600e3 && (String(c.direction).toLowerCase() === 'outbound' || String(c.result || '').toLowerCase() === 'answered'))) back++
  }
  const missedK = missed.filter(m => numK(m.external_number).length >= 7).length
  return { inbound: inb.length, answered: answered.length, waitSec: mean(waits), missed: missedK, back }
}
export function callKpis(rows: CallKpiRow[], r: Range, welcome: CallTallyIn | null, post: CallTallyIn | null): Kpi[] {
  const a = callPeriod(rows, r), b = callPeriod(rows, priorRange(r))
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null)
  return [
    { key: 'in', label: 'Calls in', value: a.inbound, prior: b.inbound, unit: 'count' },
    { key: 'answered', label: 'Answered', value: pct(a.answered, a.inbound), prior: pct(b.answered, b.inbound), unit: 'pct', sub: (a.inbound - a.answered) + ' not answered' },
    { key: 'wait', label: 'Avg time to answer', value: a.waitSec == null ? null : Math.round(a.waitSec), prior: b.waitSec == null ? null : Math.round(b.waitSec), unit: 'sec', note: a.waitSec == null ? 'Talkroute did not log ring times' : undefined },
    { key: 'back', label: 'Missed calls returned', value: pct(a.back, a.missed), prior: pct(b.back, b.missed), unit: 'pct', sub: a.missed ? a.back + ' of ' + a.missed + ' within 1 hour' : 'no missed calls' },
    { key: 'welcome', label: 'Welcome calls done', value: welcome ? welcome.done : null, unit: 'count', sub: welcome ? 'of ' + welcome.due + ' due' : undefined, note: welcome ? undefined : 'Not tracked yet' },
    { key: 'post', label: 'After-stay calls done', value: post ? post.done : null, unit: 'count', sub: post ? 'of ' + post.due + ' due' : undefined, note: post ? undefined : 'Not tracked yet' },
  ]
}

// ── LOST & FOUND (board 10, Jon 12-17: KPIs on top). Real columns only; "held over 30 days" is as of now, not the range.
export type LfKpiRow = { created_at?: string | null; found_date?: string | null; contacted_at?: string | null; sent_at?: string | null; status?: string | null; resolved_at?: string | null; paid_at?: string | null; shipping_paid?: boolean | null; shipping_cost?: number | string | null }
const LF_CLOSED = ['returned', 'donated', 'discarded', 'not_lost_found']
function lfPeriod(rows: LfKpiRow[], r: Range) {
  const found = rows.filter(x => inR(x.created_at, r))
  const contacted = found.filter(x => !!x.contacted_at)
  const waits = contacted.map(x => hrs(x.created_at, x.contacted_at)).filter(h => Number.isFinite(h) && h >= 0)
  const back = rows.filter(x => inR(x.sent_at, r) || (String(x.status || '') === 'returned' && !x.sent_at && inR(x.resolved_at, r))).length
  const paid = rows.filter(x => x.shipping_paid && inR(x.paid_at, r))
  const usd = paid.reduce((a, x) => a + (Number(x.shipping_cost) || 0), 0)
  return { found: found.length, contacted: contacted.length, wait: mean(waits), back, paid: paid.length, usd }
}
export function lostFoundKpis(rows: LfKpiRow[], r: Range, nowISO: string): Kpi[] {
  const a = lfPeriod(rows, r), b = lfPeriod(rows, priorRange(r))
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null)
  const cutoff = t(nowISO) - 30 * 86400e3
  const old = rows.filter(x => !LF_CLOSED.includes(String(x.status || '')) && !x.sent_at && t(String(x.found_date || '').slice(0, 10) + 'T12:00:00Z') < cutoff).length
  return [
    { key: 'found', label: 'Items found', value: a.found, prior: b.found, unit: 'count' },
    { key: 'contacted', label: 'Guest contacted', value: pct(a.contacted, a.found), prior: pct(b.contacted, b.found), unit: 'pct', sub: a.found ? a.contacted + ' of ' + a.found : 'nothing found' },
    { key: 'wait', label: 'Avg time to contact', value: r1(a.wait), prior: r1(b.wait), unit: 'hours', note: a.wait == null ? 'No guest contacted in this range' : undefined },
    { key: 'back', label: 'Returned', value: a.back, prior: b.back, unit: 'count', sub: 'shipped or picked up' },
    { key: 'usd', label: 'Shipping paid by guests', value: Math.round(a.usd * 100) / 100, prior: Math.round(b.usd * 100) / 100, unit: 'usd', sub: a.paid + ' paid' },
    { key: 'old', label: 'Held over 30 days', value: old, unit: 'count', sub: 'right now' },
  ]
}
