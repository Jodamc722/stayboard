// node lib/__tests__/owner-onboard-remind.test.mjs
import { remindState, ownerTask, onePerEmail } from '../owner-onboard-remind.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const D = 86_400_000, T0 = Date.parse('2026-11-02T15:00:00Z')
const at = d => new Date(T0 + d * D).toISOString()
const base = (over = {}) => ({ code: 'abc', custom: { ownerName: 'Maria', ownerEmail: 'maria@example.com', askHome: true, askSupplies: true, askPayout: true, gm: {}, sales: {} }, attach: {}, home: null, marks: {}, steps: [{ key: 'live', status: 'todo' }], auth: { tokens: [], sent: [], ver: 1, invitedAt: at(0) }, ...over })
const S = (r, d) => remindState(r, T0 + d * D)

let r = base()
ok('not invited → nothing', remindState(base({ auth: null }), T0 + 9 * D).plans.length === 0)
ok('day 1: start reminder planned, not due', S(r, 1).plans[0]?.kind === 'start' && !S(r, 1).plans[0].due)
ok('day 2: first start reminder due', S(r, 2).plans[0]?.due && S(r, 2).plans[0].n === 1)
r.remind = { log: [{ at: at(2), kind: 'start', owner: 'p' }] }
ok('after the 1st: 2nd waits three more days', !S(r, 4).plans[0].due && S(r, 5).plans[0].due && S(r, 5).plans[0].n === 2)
r.remind.log.push({ at: at(5), kind: 'start', owner: 'p' }, { at: at(10), kind: 'start', owner: 'p' })
// NO LIMIT (Jon, 2026-12-02): a fourth is planned at the third's spacing, and so on without end
ok('three sent: a fourth is planned, not yet due', S(r, 12).plans[0]?.n === 4 && !S(r, 12).plans[0].due && S(r, 12).escalate.length === 0)
ok('three days after the third: the team is told', S(r, 13).escalate[0]?.kind === 'start')
r.remind.log.push({ at: at(13), kind: 'escalate', about: 'start', owner: 'p' })
ok('the team is told once', S(r, 20).escalate.length === 0)
{ const third = Math.max(...r.remind.log.filter(l => l.kind === 'start').map(l => Date.parse(l.at))), dd = (third - T0) / D
  ok('the fourth is due five days after the third', !S(r, dd + 4.9).plans[0].due && S(r, dd + 5).plans[0].due && S(r, dd + 5).plans[0].n === 4, dd)
  const many = JSON.parse(JSON.stringify(r)); for (let i = 1; i <= 20; i++) many.remind.log.push({ at: at(dd + 5 * i), kind: 'start', owner: 'p' })
  const pl = remindState(many, T0 + (dd + 5 * 20 + 5) * D).plans[0]
  ok('twenty more later, the next is still planned and due', pl?.n === 24 && pl.due, pl) }

// started: the first thing still theirs
const started = base({ auth: { tokens: [], sent: [], ver: 1, invitedAt: at(0), activatedAt: at(1), lastSeenAt: at(1), pass: { salt: 's', hash: 'h' } } })
ok('in the portal with no paperwork: paperwork, whatever else is unfinished', ownerTask(started) === 'paperwork' && S(started, 4).plans[0]?.kind === 'paperwork' && S(started, 4).plans[0].due && !S(started, 3).plans[0].due)
started.auth.lastSeenAt = at(6)
ok('a visit resets the clock', !S(started, 8).plans[0].due && S(started, 9).plans[0].due)
started.remind = { log: [{ at: at(9), kind: 'paperwork', owner: 'p' }] }
started.payout = { w9: {}, ach: {}, sign: {} }
ok('paperwork in: nothing more, even with no home or supplies', ownerTask(started) === null && S(started, 30).plans.length === 0)
started.order = { status: 'sent', sentAt: at(10), lines: [], builtAt: at(10) }
ok('an unanswered order list is not chased by email', S(started, 40).plans.length === 0)
ok('paperwork not asked on the link: nothing', ownerTask(base({ custom: { ...base().custom, askPayout: false } })) === null)

// off switches
ok('paused', remindState(base({ remind: { paused: true, log: [] } }), T0 + 9 * D).on === false)
ok('archived', remindState(base({ archived: true }), T0 + 9 * D).on === false)
// live with the paperwork done: nothing (live with it open keeps the W-9 reminder, Jon 2026-12-16, tested below)
ok('live', remindState(base({ steps: [{ key: 'paperwork', status: 'done' }, { key: 'live', status: 'done' }] }), T0 + 9 * D).on === false)

// two owners: each on their own clock
const two = base({ owners: [{ id: 'ab12', name: 'John', email: 'john@example.com', phone: '', auth: { tokens: [], sent: [], ver: 1, invitedAt: at(4) } }] })
const p2 = S(two, 5).plans
ok('two owners, separate clocks', p2.length === 2 && p2.find(x => x.owner === 'p').due && !p2.find(x => x.owner === 'ab12').due)

// THE INTRO CALL, EVERY WEEKDAY (Jon, 2026-12-14)
{ const W = Date.parse('2026-12-15T18:00:00Z'), hr = 3_600_000
  const fresh = (o = {}) => base({ intro: { at: '2026-12-15T18:00:00Z' }, auth: { tokens: [], sent: [], ver: 1, invitedAt: '2026-12-15T18:00:00Z' }, ...o })
  const st = (r, h, opts) => remindState(r, W + h * hr, opts)
  ok('call: planned for the main owner, instead of the portal reminder', st(fresh(), 1).plans.length === 1 && st(fresh(), 1).plans[0].kind === 'call' && !st(fresh(), 1).plans[0].due)
  ok('call: due at the next morning run (18 h on)', st(fresh(), 18).plans[0].due && st(fresh(), 18).plans[0].n === 1)
  const one = fresh({ remind: { log: [{ at: new Date(W + 20 * hr).toISOString(), kind: 'call', owner: 'p' }] } })
  ok('call: the next one the following day, not two days', !st(one, 37).plans[0].due && st(one, 38).plans[0].due && st(one, 38).plans[0].n === 2)
  ok('call: stops once booked', st(fresh({ introCall: { at: '2026-12-17T11:00' } }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: stops when the team marks it done', st(fresh({ introCall: { doneAt: '2026-12-16T10:00:00Z' } }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: stops when an intro booking is logged', st(fresh({ bookings: [{ slug: 'intro-call' }] }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: stops when the onboarding call is booked', st(fresh({ call: { at: '2026-12-20T10:00' } }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: not for welcomes before the rule', st(fresh({ intro: { at: '2026-12-10T18:00:00Z' } }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: not for paperwork-only', st(fresh({ custom: { ...base().custom, paperworkOnly: true } }), 30).plans.every(p => p.kind !== 'call'))
  ok('call: not while the intro-call link is off', st(fresh(), 30, { introCallOn: false }).plans.every(p => p.kind !== 'call'))
  ok('call: paused stops it', st(fresh({ remind: { paused: true, log: [] } }), 30).plans.length === 0)
  const co = fresh({ owners: [{ id: 'ab12', name: 'John', email: 'john@example.com', phone: '', auth: { tokens: [], sent: [], ver: 1, invitedAt: '2026-12-15T18:00:00Z' } }] })
  ok('call: only the main owner; a co-owner keeps the portal reminder', st(co, 60).plans.find(p => p.owner === 'p').kind === 'call' && st(co, 60).plans.find(p => p.owner === 'ab12').kind === 'start')
  const three = fresh({ remind: { log: [1, 2, 3].map(d => ({ at: new Date(W + d * 24 * hr).toISOString(), kind: 'call', owner: 'p' })) } })
  ok('call: the team is told once after three', st(three, 6 * 24 + 1).escalate[0]?.kind === 'call' && st(three, 4 * 24).escalate.length === 0)
}

// ONE EMAIL PER ADDRESS (2026-12-15: the same owner on a link twice got every email twice)
{
  const P = { id: 'p', email: 'Doc@Yahoo.com', auth: null }, O = { id: '5unlbv', email: 'doc@yahoo.com ', auth: { pass: 'x' } }, C = { id: 'ab12', email: 'co@example.com', auth: null }, N = { id: 'zz99', email: '', auth: null }
  const one = onePerEmail([P, O, C, N])
  ok('same address twice → one account', one.filter(a => a.email.trim().toLowerCase() === 'doc@yahoo.com').length === 1)
  ok('the one with a password wins', one.some(a => a.id === '5unlbv') && !one.some(a => a.id === 'p'))
  ok('other owners and blank emails are kept, in order', one.map(a => a.id).join(',') === '5unlbv,ab12,zz99')
  ok('no password on either: the main owner wins', onePerEmail([{ id: 'q1', email: 'a@b.co' }, { id: 'p', email: 'A@b.co' }]).map(a => a.id).join() === 'p')
  const twice = base({ owners: [{ id: 'ab12', name: 'Maria', email: 'MARIA@example.com', auth: { tokens: [], sent: [], ver: 1, invitedAt: at(0) } }] })
  ok('reminders: the same inbox on the link twice gets one reminder', S(twice, 30).plans.length === 1)
}

// LIVE, PAPERWORK STILL OWED (Jon, 2026-12-16: "if we still need W-9 and ACH ... keep those going, but you can still mark it live")
{
  const K = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live']
  const stepsDone = (open = []) => K.map(k => ({ key: k, status: open.includes(k) ? 'todo' : 'done' }))
  const signed = { tokens: [], sent: [], ver: 1, invitedAt: at(0), activatedAt: at(1), lastSeenAt: at(1), pass: { salt: 's', hash: 'h' } }
  const live = (o = {}) => base({ steps: stepsDone(['paperwork']), auth: signed, intro: { at: '2026-12-14T15:00:00Z' }, ...o })
  const st = (r, d) => remindState(r, T0 + d * D, { introCallOn: true })
  ok('live + paperwork open → paperwork reminder planned', st(live(), 4).on && st(live(), 4).plans.length === 1 && st(live(), 4).plans[0].kind === 'paperwork' && st(live(), 4).plans[0].due, st(live(), 4))
  ok('live + paperwork open: same spacing as before (3 days after the last visit)', !st(live(), 3.9).plans[0].due && st(live(), 4).plans[0].due)
  ok('live + paperwork open: never the intro-call reminder, even with the welcome just sent', st(live(), 40).plans.every(p => p.kind === 'paperwork'))
  const unsigned = live({ auth: { tokens: [], sent: [], ver: 1, invitedAt: at(0) } })
  ok('live + paperwork open, owner never signed in: paperwork (not a portal set-up email), from the invite', st(unsigned, 3).plans[0]?.kind === 'paperwork' && st(unsigned, 3).plans[0].due && !st(unsigned, 2.9).plans[0].due)
  ok('live + paperwork open, never invited: nothing', st(live({ auth: null }), 30).plans.length === 0)
  ok('live + paperwork step done → nothing', !st(live({ steps: stepsDone([]) }), 30).on && st(live({ steps: stepsDone([]) }), 30).plans.length === 0)
  ok('live + paperwork step open but W-9/bank already in → nothing', !st(live({ payout: { x: 1 } }), 30).on)
  ok('live + paperwork open, paused → nothing', !st(live({ remind: { paused: true, log: [] } }), 30).on && st(live({ remind: { paused: true, log: [] } }), 30).plans.length === 0)
  ok('live + paperwork open, archived → nothing', !st(live({ archived: true }), 30).on)
  const both = live({ owners: [{ id: 'ab12', name: 'Maria', email: 'MARIA@example.com', auth: signed }] })
  ok('live + paperwork open: one reminder per inbox', st(both, 30).plans.length === 1)
  const sentOnce = live({ remind: { log: [{ at: at(4), kind: 'paperwork', owner: 'p' }] } })
  ok('live + paperwork open: the second waits four days after the first', !st(sentOnce, 7.9).plans[0].due && st(sentOnce, 8).plans[0].due && st(sentOnce, 8).plans[0].n === 2)
  ok('not live, call step open: unchanged (paperwork reminder, as before)', st(base({ steps: stepsDone(['paperwork', 'call', 'live']), auth: signed }), 4).plans[0]?.kind === 'paperwork')
}
console.log(`owner-onboard-remind: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
