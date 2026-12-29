// node lib/__tests__/onboarding-auto.test.mjs
// THE ONBOARDING TASKS FOR EVERY NEW LISTING (Jon, 2026-12-21 and 12-29). Made-up listings only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../onboarding-auto-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const TODAY = '2026-12-28'
const L = (id, o = {}) => ({ id, name: o.name || 'Test Tower ' + id, building: o.building || 'Test Tower', active: o.active ?? true, listed: o.listed ?? false, createdAt: o.createdAt || '2026-12-26T15:00:00Z', fee: o.fee === undefined ? 200 : o.fee })
const T = (id, listingId, name, o = {}) => ({ id, listingId, name, department: o.dept || 'housekeeping', status: o.status || 'created', date: o.date || '2026-12-28', finishedAt: o.fin || null })
const run = (listings, o = {}) => R.planOnboarding({ today: TODAY, listings, live: {}, known: Object.fromEntries(listings.map(l => [l.id, true])), homes: Object.fromEntries(listings.map((l, i) => [l.id, 100 + i])), stays: {}, stayedBefore: {}, tasks: [], todos: [], outside: b => /garden|botanica/i.test(b), ...o, state: { made: {}, walk: {}, checks: {}, ...(o.state || {}) } })
// The clean alone: these listings are from before Dec 29, so nothing else is made for them.
const plan = (listings, o = {}) => run(listings, { ...o, state: { made: o.made || {} } })
const dates = p => p.file.map(f => f.listingId + ' ' + f.date)

// ── When ──
eq('two days before the live date', dates(plan([L('a')], { live: { a: '2027-01-02' } })), ['a 2026-12-31'])
eq('live date tomorrow: today, never earlier', dates(plan([L('a')], { live: { a: '2026-12-29' } })), ['a 2026-12-28'])
eq('a live date weeks out: filed now, dated two days before it', dates(plan([L('a')], { live: { a: '2027-01-20' } })), ['a 2027-01-18'])
eq('no live date, not listed: in three days', dates(plan([L('a')])), ['a 2026-12-31'])
eq('not listed and on no onboarding record: waits', [plan([L('a')], { known: {} }).file.length, plan([L('a')], { known: {} }).wait.length], [0, 1])
eq('no live date, listed: tomorrow', dates(plan([L('a', { listed: true })])), ['a 2026-12-29'])
eq('always before the first guest', dates(plan([L('a')], { live: { a: '2027-01-04' }, stays: { a: [{ checkIn: '2026-12-31', checkOut: '2027-01-04' }] } })), ['a 2026-12-30'])
eq('no Breezeway home yet: waits', dates(plan([L('a', { listed: true })], { homes: {} })), [])

// ── Which ──
eq('a listing that was running before gets nothing', plan([L('a', { listed: true, createdAt: '2026-08-01T00:00:00Z' })]), { file: [], wait: [] })
eq('an old listing with a late live date gets nothing', plan([L('a', { createdAt: '2026-08-01T00:00:00Z' })], { live: { a: '2027-01-02' } }), { file: [], wait: [] })
eq('made just before, still to go live: included', dates(plan([L('a', { createdAt: '2026-12-17T00:00:00Z' })], { live: { a: '2027-01-02' } })), ['a 2026-12-31'])
eq('made just before, already live: left alone', plan([L('a', { listed: true, createdAt: '2026-12-12T00:00:00Z' })], { live: { a: '2026-12-20' } }), { file: [], wait: [] })
eq('made 7 PM Eastern on Dec 21 is Dec 21', plan([L('a', { listed: true, createdAt: '2026-12-22T00:30:00Z' })]).file.length, 0)
eq('switched off: nothing', plan([L('a', { listed: true, active: false })]), { file: [], wait: [] })
eq('bookings outside Guesty: nothing', plan([L('a', { listed: true, building: 'Garden' })]), { file: [], wait: [] })
eq('guests already stayed: nothing', dates(plan([L('a', { listed: true })], { stays: { a: [{ checkIn: '2026-12-27', checkOut: '2026-12-30' }] } })), [])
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
eq('junk state reads as empty', R.cleanState('x'), { made: {}, walk: {}, checks: {}, billed: {} })

// ── The walkthrough and the problem checks (listings made from Dec 29) ──
const N = (id, o = {}) => L(id, { createdAt: '2026-12-29T18:35:00Z', ...o })
const D = (id, listingId, title, o = {}) => ({ id, listingId, title, detail: o.detail || '', priority: o.priority || 'high', createdAt: o.createdAt || '2026-12-29T18:30:00Z' })
const TODOS = [D('t1', 'a', 'Replace the broken dishwasher', { detail: 'Take photos of the model labels.' }), D('t2', 'a', 'Change the balcony lock'), D('t3', 'a', 'Walk the unit'), D('t4', 'a', 'Create and build the listing with the shared photos'), D('t5', 'a', 'Check the leak under the kitchen sink', { detail: 'Look for where the water comes from.' })]
const show = p => p.file.map(f => f.kind + ' ' + f.date + ' ' + f.task)
const at = { today: '2026-12-29' }
eq('a new unit gets its walkthrough, its checks and its clean', show(run([N('a')], { ...at, live: { a: '2027-01-05' }, todos: TODOS })), ['walk 2026-12-30 Onboarding walkthrough', 'check 2026-12-30 Onboarding check — Replace the broken dishwasher', 'check 2026-12-30 Onboarding check — leak under the kitchen sink', 'clean 2027-01-03 Onboarding clean'])
eq('the lock is a line in the walkthrough', run([N('a')], { ...at, todos: TODOS }).file[0].notes, ['Change the balcony lock'])
eq('the walkthrough is never after the clean', show(run([N('a')], { ...at, live: { a: '2026-12-31' } })), ['walk 2026-12-29 Onboarding walkthrough', 'clean 2026-12-29 Onboarding clean'])
eq('live in a month: walked a week before', show(run([N('a')], { ...at, live: { a: '2027-01-30' } })), ['walk 2027-01-23 Onboarding walkthrough', 'clean 2027-01-28 Onboarding clean'])
eq('next run: nothing twice', run([N('a')], { ...at, todos: TODOS, state: { made: { a: {} }, walk: { a: {} }, checks: { t1: {}, t5: {} } } }).file, [])
for (const n of ['Onboarding walkthrough — Test 1', 'Onboarding walkthrough · Test 1 · 2:00 PM', 'Onboarding Inspection + Inventory Audit — Test', 'Onboarding Walk-through + Inventory Check'])
  eq('a walkthrough somebody made counts: ' + n, show(run([N('a')], { ...at, tasks: [T('1', 'a', n, { dept: 'inspection' })] })).filter(x => x.startsWith('walk')), [])
eq('a check somebody made counts, with the unit after its name', show(run([N('a')], { ...at, todos: [TODOS[4]], tasks: [T('1', 'a', 'Onboarding check — leak under the kitchen sink — Test Tower a', { dept: 'inspection' })] })).filter(x => x.startsWith('check')), [])
eq('a problem written down later still gets its check', show(run([N('a')], { ...at, today: '2027-01-02', todos: [D('t9', 'a', 'Bathroom ceiling has water damage')], state: { made: { a: {} }, walk: { a: {} } } })), ['check 2027-01-03 Onboarding check — Bathroom ceiling has water damage'])
eq('an earlier listing: no walkthrough, and no check for an old to-do', show(run([L('a')], { ...at, todos: TODOS })), ['clean 2027-01-01 Onboarding clean'])
eq('an earlier listing: a check for a new one', show(run([L('a')], { ...at, today: '2026-12-31', todos: [D('t9', 'a', 'Leak under the sink', { createdAt: '2026-12-31T14:00:00Z' })], state: { made: { a: {} } } })), ['check 2027-01-01 Onboarding check — Leak under the sink'])
eq('desk work and small things make no task', ['Send the owner a progress update', 'Confirm the owner stay and block it', 'Get a quote for the broken fridge'].map(t => R.todoKind({ title: t, priority: 'high' })).concat(R.todoKind({ title: 'Leak under the sink', priority: 'normal' })), [null, null, null, null])
eq('no Breezeway home yet: all of it waits', [run([N('a')], { ...at, todos: TODOS, homes: {} }).file.length, run([N('a')], { ...at, todos: TODOS, homes: {} }).wait.length], [0, 1])
const two = [{ listingId: 'x', name: 'Bay 1201 - 1BR' }, { listingId: 'y', name: 'Bay 1502 - 2BR' }]
eq('a to-do goes to its own unit, or to nobody', [R.unitOfTodo('Bay Tower II Unit 1502', two), R.unitOfTodo('', two), R.unitOfTodo('', [two[0]])], ['y', '', 'x'])
ok('every task says to wait for access', ['walk', 'check', 'clean'].every(kind => /wait for Jon to confirm access/.test(R.taskText({ kind, notes: [] }, false))))
ok('the clean asks the office for the line only while the charge is off', /Please add that line/.test(R.taskText({ kind: 'clean', notes: [] }, false)) && /Lighthouse adds the owner charge/.test(R.taskText({ kind: 'clean', notes: [] }, true)))

// ── Moving forward until done ──
eq('nobody staying: today', R.openDay('2026-12-30', []), '2026-12-30')
eq('a guest staying through: their checkout day', R.openDay('2026-12-30', [{ checkIn: '2026-12-28', checkOut: '2027-01-03' }]), '2027-01-03')
eq('back to back stays share a turn day', R.openDay('2026-12-30', [{ checkIn: '2026-12-28', checkOut: '2027-01-03' }, { checkIn: '2027-01-03', checkOut: '2027-01-10' }]), '2027-01-03')
eq('overlapping stays: past both', R.openDay('2026-12-30', [{ checkIn: '2026-12-28', checkOut: '2027-01-03' }, { checkIn: '2027-01-01', checkOut: '2027-01-10' }]), '2027-01-10')
eq('arrival and checkout days are workable', [R.openDay('2026-12-30', [{ checkIn: '2026-12-30', checkOut: '2027-01-03' }]), R.openDay('2026-12-30', [{ checkIn: '2026-12-20', checkOut: '2026-12-30' }])], ['2026-12-30', '2026-12-30'])
ok('what moves', ['Onboarding Clean — Unit', 'Onboarding clean ', 'Onboarding walkthrough · Unit · 2:00 PM', 'Onboarding Walk-through + Inventory Check', 'Onboarding Inspection + Inventory Audit', 'Onboarding check — leak', '[Moved to Dec 19] Onboarding clean'].every(n => R.ROLLS.test(n)))
ok('what does not', ['Post-Onboarding Ready Check — Unit', 'Onboarding', 'Departure Clean', '906/1 post onboarding clean'].every(n => !R.ROLLS.test(n)))

console.log(`onboarding-auto: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
