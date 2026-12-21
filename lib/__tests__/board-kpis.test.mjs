// Board KPI strips: pure rules (node --experimental-strip-types).
import { rangeFor, priorRange, glitchKpis, claimKpis, reviewKpis, channelKpis, reviewSkip, callKpis } from '../board-kpis-rules.ts'
let pass = 0, fail = 0
const eq = (name, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const r = rangeFor('7d', '2026-12-17')
eq('7d from', r.from, '2026-12-11T05:00:00.000Z'); eq('7d to', r.to, '2026-12-18T05:00:00.000Z')
eq('prior', priorRange(r), { from: '2026-12-04T05:00:00.000Z', to: '2026-12-11T05:00:00.000Z' })
eq('today', rangeFor('today', '2026-12-17').from, '2026-12-17T05:00:00.000Z')
eq('custom', rangeFor('custom', '2026-12-17', { from: '2026-12-01', to: '2026-12-02' }), { from: '2026-12-01T05:00:00.000Z', to: '2026-12-03T05:00:00.000Z' })
eq('custom bad falls back to 7d', rangeFor('custom', '2026-12-17', { from: '2026-12-05', to: '2026-12-01' }).from, '2026-12-11T05:00:00.000Z')
const G = [
  { created_at: '2026-12-12T10:00:00Z', status: 'closed', closed_at: '2026-12-12T14:00:00Z', history: [{ action: 'pushed_to_breezeway', at: '2026-12-12T11:00:00Z' }, { action: 'moved', to: 'closed', at: '2026-12-12T14:00:00Z' }, { action: 'moved', to: 'with_ops', at: '2026-12-13T09:00:00Z' }, { action: 'moved', to: 'closed', at: '2026-12-13T10:00:00Z' }], refund_approved: 50, refund_approved_at: '2026-12-13T00:00:00Z' },
  { created_at: '2026-12-14T10:00:00Z', status: 'open', history: [] },
  { created_at: '2026-12-05T10:00:00Z', status: 'closed', closed_at: '2026-12-06T10:00:00Z', closed_at_estimated: false, history: [] },
  { created_at: '2026-12-01T10:00:00Z', status: 'closed', closed_at: '2026-12-15T10:00:00Z', closed_at_estimated: true, history: [] },
]
const gk = Object.fromEntries(glitchKpis(G, r).map(k => [k.key, k]))
eq('opened', [gk.opened.value, gk.opened.prior], [2, 1])
eq('closed', [gk.closed.value, gk.closed.prior, gk.closed.sub], [2, 1, '100% of opened'])
eq('close hrs skips estimated', [gk.closeHrs.value, gk.closeHrs.prior], [4, 24])
eq('to task', gk.taskHrs.value, 1)
eq('refunds', [gk.refunds.value, gk.refunds.sub], [50, '1 refund'])
eq('reopened', gk.reopened.value, 1)
const C = [
  { stage: 'submitted', submitted_on: '2026-12-12', receipts: 0 },
  { stage: 'draft', receipts: 2 },
  { stage: 'settle', outcome: 'won', decided_on: '2026-12-13', amount_sought: 800 },
  { stage: 'closed', outcome: 'denied', decided_on: '2026-12-14' },
  { stage: 'closed', outcome: 'partial', decided_on: '2026-12-02', paid_on: '2026-12-15', amount_paid: 300 },
]
const ck = Object.fromEntries(claimKpis(C, r).map(k => [k.key, k]))
eq('open (same as the board header)', ck.open.value, 3); eq('filed', ck.filed.value, 1)
eq('decided', [ck.closed.value, ck.closed.sub, ck.closed.prior], [2, '1 won · 1 lost', 0])
eq('paid', [ck.paid.value, ck.paid.sub], [300, '1 claim'])
eq('waiting', [ck.waiting.value, ck.waiting.sub], [800, '1 claim'])
eq('no receipt', [ck.receipt.value, ck.receipt.alert], [1, true])
const R = [
  { rating: 5, at: '2026-12-12T00:00:00Z', replyAt: '2026-12-12T06:00:00Z', hasReply: true, skip: false },
  { rating: 3, at: '2026-12-13T00:00:00Z', replyAt: null, hasReply: false, skip: false },
  { rating: 1, at: '2026-12-13T00:00:00Z', replyAt: null, hasReply: false, skip: true },
  { rating: 4, at: '2026-12-06T00:00:00Z', replyAt: null, hasReply: true, skip: false },
]
const rk = Object.fromEntries(reviewKpis(R, r, '2026-12-17T12:00:00Z').map(k => [k.key, k]))
eq('reviews new', [rk.new.value, rk.new.prior], [2, 1]); eq('avg', rk.avg.value, 4); eq('under4', rk.under4.value, 1)
eq('reply hrs', [rk.replyHrs.value, rk.replyHrs.prior], [6, null]); eq('waiting', rk.waiting.value, 1)
const CH = [
  { channel: 'Airbnb', rating: 5, at: '2026-12-15T10:00:00Z', skip: false }, { channel: 'Airbnb', rating: 4, at: '2026-12-16T10:00:00Z', skip: false },
  { channel: 'Vrbo', rating: 3, at: '2026-12-15T10:00:00Z', skip: false }, { channel: 'Vrbo', rating: 5, at: '2026-12-08T10:00:00Z', skip: false },
  { channel: 'Booking.com', rating: 1, at: '2026-12-15T10:00:00Z', skip: true },
]
const ck2 = channelKpis(CH, r)
eq('channels order + values', ck2.map(k => [k.label, k.value, k.prior, k.sub, k.row]), [['Airbnb', 4.5, null, '2 reviews', 'channels'], ['Vrbo', 3, 5, '1 review', 'channels']])
eq('skip inactive + channel-removed only', [reviewSkip({ exclude_reason: 'listing no longer active' }), reviewSkip({ exclude_reason: 'removed by the channel' }), reviewSkip({ removed_at: '2026-12-01' }), reviewSkip({ exclude_reason: null })], [true, true, true, false])
const CALLS = [
  { direction: 'inbound', result: 'answered', call_at: '2026-12-15T14:00:00Z', external_number: '3055550001', answerSec: 10 },
  { direction: 'inbound', result: 'answered', call_at: '2026-12-15T15:00:00Z', external_number: '3055550002', answerSec: 20 },
  { direction: 'inbound', result: 'missed', call_at: '2026-12-15T16:00:00Z', external_number: '3055550003' },
  { direction: 'outbound', result: 'answered', call_at: '2026-12-15T16:30:00Z', external_number: '+1 305-555-0003' },
  { direction: 'inbound', result: 'hangup', call_at: '2026-12-15T17:00:00Z', external_number: '3055550004' },
  { direction: 'outbound', result: 'answered', call_at: '2026-12-15T19:00:00Z', external_number: '3055550004' },
  { direction: 'inbound', result: 'answered', call_at: '2026-12-08T14:00:00Z', external_number: '3055550009', answerSec: 30 },
]
const cc = Object.fromEntries(callKpis(CALLS, r, { done: 3, due: 4 }, null).map(k => [k.key, k]))
eq('calls in', [cc.in.value, cc.in.prior], [4, 1])
eq('answered pct', [cc.answered.value, cc.answered.prior], [50, 100])
eq('avg answer', [cc.wait.value, cc.wait.prior], [15, 30])
eq('missed back within 1h', [cc.back.value, cc.back.sub], [50, '1 of 2 within 1 hour'])
eq('welcome + post not tracked', [cc.welcome.value, cc.welcome.sub, cc.post.value, cc.post.note], [3, 'of 4 due', null, 'Not tracked yet'])
const { lostFoundKpis } = await import('../board-kpis-rules.ts')
const LF = [
  { created_at: '2026-12-14T15:00:00Z', found_date: '2026-12-14', contacted_at: '2026-12-14T19:00:00Z', status: 'contacted' },
  { created_at: '2026-12-15T15:00:00Z', found_date: '2026-12-15', contacted_at: '2026-12-16T15:00:00Z', status: 'claimed', shipping_paid: true, paid_at: '2026-12-16T18:00:00Z', shipping_cost: 18.5 },
  { created_at: '2026-12-16T15:00:00Z', found_date: '2026-12-16', status: 'held' },
  { created_at: '2026-11-01T15:00:00Z', found_date: '2026-11-01', status: 'held' },
  { created_at: '2026-12-01T15:00:00Z', found_date: '2026-12-01', status: 'claimed', sent_at: '2026-12-15T15:00:00Z' },
  { created_at: '2026-10-01T15:00:00Z', found_date: '2026-10-01', status: 'returned', resolved_at: '2026-10-02T15:00:00Z' },
]
const lf = Object.fromEntries(lostFoundKpis(LF, r, '2026-12-17T15:00:00Z').map(k => [k.key, k]))
eq('lf found', lf.found.value, 3)
eq('lf contacted', [lf.contacted.value, lf.contacted.sub], [67, '2 of 3'])
eq('lf avg to contact (4h, 24h)', lf.wait.value, 14)
eq('lf returned in range', lf.back.value, 1)
eq('lf paid by guests', [lf.usd.value, lf.usd.sub], [18.5, '1 paid'])
eq('lf held over 30 days (open only)', lf.old.value, 1)
console.log(`board kpis: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
