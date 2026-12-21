// node lib/__tests__/onboarding-auto.test.mjs
// THE ONBOARDING CLEAN FOR EVERY NEW LISTING (Jon, 2026-12-21). Made-up listings only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../onboarding-auto-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const TODAY = '2026-12-28'
const L = (id, o = {}) => ({ id, name: o.name || 'Test Tower ' + id, building: o.building || 'Test Tower', active: o.active ?? true, listed: o.listed ?? false, createdAt: o.createdAt || '2026-12-26T15:00:00Z', fee: o.fee === undefined ? 200 : o.fee })
const T = (id, listingId, name, o = {}) => ({ id, listingId, name, department: o.dept || 'housekeeping', status: o.status || 'created', date: o.date || '2026-12-28', finishedAt: o.fin || null })
const plan = (listings, o = {}) => R.planOnboardingCleans({ today: TODAY, listings, live: {}, homes: Object.fromEntries(listings.map((l, i) => [l.id, 100 + i])), firstStay: {}, stayedBefore: {}, tasks: [], made: {}, outside: b => /garden|botanica/i.test(b), ...o })
const dates = p => p.file.map(f => f.listingId + ' ' + f.date)

// ── When ──
eq('two days before the live date', dates(plan([L('a')], { live: { a: '2027-01-02' } })), ['a 2026-12-31'])
eq('live date tomorrow: today, never earlier', dates(plan([L('a')], { live: { a: '2026-12-29' } })), ['a 2026-12-28'])
eq('more than a week out waits', dates(plan([L('a')], { live: { a: '2027-01-20' } })), [])
eq('exactly a week out is filed', dates(plan([L('a')], { live: { a: '2027-01-06' } })), ['a 2027-01-04'])
eq('no live date, not listed: waits', [plan([L('a')]).file.length, plan([L('a')]).wait.length], [0, 1])
eq('no live date, listed: tomorrow', dates(plan([L('a', { listed: true })])), ['a 2026-12-29'])
eq('always before the first guest', dates(plan([L('a')], { live: { a: '2027-01-04' }, firstStay: { a: '2026-12-31' } })), ['a 2026-12-30'])
eq('no Breezeway home yet: waits', dates(plan([L('a', { listed: true })], { homes: {} })), [])

// ── Which ──
eq('a listing that was running before gets nothing', plan([L('a', { listed: true, createdAt: '2026-08-01T00:00:00Z' })]), { file: [], wait: [] })
eq('an old listing with a late live date gets nothing', plan([L('a', { createdAt: '2026-08-01T00:00:00Z' })], { live: { a: '2027-01-02' } }), { file: [], wait: [] })
eq('made just before, still to go live: included', dates(plan([L('a', { createdAt: '2026-12-17T00:00:00Z' })], { live: { a: '2027-01-02' } })), ['a 2026-12-31'])
eq('made just before, already live: left alone', plan([L('a', { listed: true, createdAt: '2026-12-12T00:00:00Z' })], { live: { a: '2026-12-20' } }), { file: [], wait: [] })
eq('made 7 PM Eastern on Dec 21 is Dec 21', plan([L('a', { listed: true, createdAt: '2026-12-22T00:30:00Z' })]).file.length, 0)
eq('switched off: nothing', plan([L('a', { listed: true, active: false })]), { file: [], wait: [] })
eq('bookings outside Guesty: nothing', plan([L('a', { listed: true, building: 'Garden' })]), { file: [], wait: [] })
eq('guests already stayed: nothing', dates(plan([L('a', { listed: true })], { firstStay: { a: '2026-12-27' } })), [])
eq('re-created home: nothing', dates(plan([L('a', { listed: true })], { stayedBefore: { a: true } })), [])
const bunk = [L('p1', { name: 'Bunk 1', listed: true }), L('p2', { name: 'Bunk 2', listed: true }), L('p12', { name: 'Bunk 1+2', listed: true })]
eq('a combined listing leaves it to its parts', plan(bunk).file.map(f => f.listingId), ['p1', 'p2'])
eq('a combined listing alone is a home', plan([bunk[2]]).file.map(f => f.listingId), ['p12'])
eq('109/110 is two units, 906/1 and 2023/4 are one', ['Bay 109/110 - 2br/2ba', 'Arya 906/1 - Studio', '2023/4 - 1BR'].map(n => R.comboParts(n).length), [2, 0, 0])

// ── Never twice ──
const names = ['Onboarding Clean — Test Tower a', 'Onboarding clean ', 'onboarding-clean', 'Onboarding', 'Onboarding Cleaning services', '17west - Onboarding Clean', 'Bill to Owner Clean / Onboarding Inspection', '[Moved to Dec 19] Onboarding Clean — Unit']
for (const n of names) for (const o of [{}, { status: 'finished', fin: '2026-12-27T15:00:00Z' }])
  eq('covered by "' + n + '" ' + (o.status || 'open'), plan([L('a', { listed: true })], { tasks: [T('1', 'a', n, o)] }).file.length, 0)
for (const [n, dept] of [['Post-Onboarding Ready Check — Unit: after the onboarding clean', 'inspection'], ['Onboarding Walk-through + Inventory Check', 'inspection'], ['Departure Clean', 'housekeeping'], ['Onboarding project', 'maintenance']])
  eq('not covered by "' + n + '"', plan([L('a', { listed: true })], { tasks: [T('1', 'a', n, { dept })] }).file.length, 1)
eq('a deleted clean does not cover', plan([L('a', { listed: true })], { tasks: [T('1', 'a', 'Onboarding clean', { status: 'deleted' })] }).file.length, 1)
eq('...but one we filed and somebody deleted is not filed again', plan([L('a', { listed: true })], { tasks: [T('1', 'a', 'Onboarding clean', { status: 'deleted' })], made: { a: { taskId: '1', date: TODAY } } }).file.length, 0)
eq('another home\'s clean does not cover', plan([L('a', { listed: true })], { tasks: [T('1', 'b', 'Onboarding clean')] }).file.length, 1)

// ── The charge ──
eq('the listing\'s own fee', R.onboardingPrice(L('a', { fee: 300 })).amount, 300)
eq('no fee: no charge', [R.onboardingPrice(L('a', { fee: null })).amount, R.onboardingPrice(L('a', { fee: 0 })).amount], [null, null])
eq('17 West is never billed', ['17WEST', '17 West'].map(b => R.onboardingPrice(L('a', { building: b, name: '402' })).amount), [null, null])
const done = { status: 'finished', fin: '2026-12-28T15:00:00Z' }
const none = () => false
eq('open clean: not charged yet', R.taskToCharge([T('1', 'a', 'Onboarding clean')], none), null)
eq('finished clean: charged', R.taskToCharge([T('1', 'a', 'Onboarding clean', done)], none)?.id, '1')
eq('two finished cleans: one charge', R.taskToCharge([T('2', 'a', 'Onboarding clean', { ...done, fin: '2026-12-29T15:00:00Z' }), T('1', 'a', 'Onboarding', done)], none)?.id, '1')
eq('one of them already charged: no charge', R.taskToCharge([T('1', 'a', 'Onboarding clean', done), T('2', 'a', 'Onboarding clean', done)], t => t.id === '2'), null)
eq('an open one already charged counts too', R.taskToCharge([T('1', 'a', 'Onboarding clean', done), T('2', 'a', 'Onboarding clean')], t => t.id === '2'), null)
eq('a departure clean is never the one', R.taskToCharge([T('1', 'a', 'Departure Clean', done)], none), null)
ok('a Breezeway line settles it', R.hasLines({ costs: [{ cost: 300 }] }) && R.hasLines({ rate_paid: 50 }) && !R.hasLines({ costs: [], supplies: [], rate_paid: null }))
ok('a person\'s price, line, exclusion or approval settles it', [{ override_amount: 0 }, { excluded: true }, { extra_items: [{ amount: 5 }] }, { item_overrides: { 'cost:1': 5 } }, { ops_by: 'x' }, { review_state: 'gm_approved' }].every(R.adjSettled))
ok('an untouched row does not', !R.adjSettled(null) && !R.adjSettled({ override_amount: null, excluded: false, extra_items: [], item_overrides: {}, review_state: 'open' }))
eq('junk state reads as empty', R.cleanState('x'), { made: {}, billed: {} })

console.log(`onboarding-auto: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
