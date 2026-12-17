// node lib/__tests__/tomorrow-list-rules.test.mjs
// TOMORROW'S LIST PER MARKET (lib/tomorrow-list-rules.ts, restart plan 12-17). Fake units and ids only.
const R = await import('../tomorrow-list-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// settings
const d = R.mergeTomorrowSettings(null)
eq('off by default', d.on, false)
eq('default time', d.time, '16:57')
eq('default channel', d.channel, 'C083X66C17W')
eq('default groups', d.groups, { Miami: ['Miami'], Broward: ['Broward', 'North'] })
eq('bad time falls back', R.mergeTomorrowSettings({ time: '03:00' }).time, '16:57')
eq('good time kept', R.mergeTomorrowSettings({ time: '17:5' }).time, '16:57')
eq('good time kept 2', R.mergeTomorrowSettings({ time: '17:15' }).time, '17:15')
eq('bad tag dropped', R.mergeTomorrowSettings({ tags: { Miami: 'not a user' } }).tags.Miami, null)
eq('good tag kept', R.mergeTomorrowSettings({ tags: { Miami: 'U0TEST1234' } }).tags.Miami, 'U0TEST1234')
eq('on only when true', R.mergeTomorrowSettings({ on: 'yes' }).on, false)
eq('bad channel falls back', R.mergeTomorrowSettings({ channel: 'D123' }).channel, 'C083X66C17W')

// due
eq('off', R.tomorrowDue({ on: false, time: '16:57', nowMin: 1020, alreadyToday: false }).due, false)
eq('early', R.tomorrowDue({ on: true, time: '16:57', nowMin: 1000, alreadyToday: false }).due, false)
eq('due', R.tomorrowDue({ on: true, time: '16:57', nowMin: 1020, alreadyToday: false }).due, true)
eq('once', R.tomorrowDue({ on: true, time: '16:57', nowMin: 1020, alreadyToday: true }).due, false)
eq('too late', R.tomorrowDue({ on: true, time: '16:57', nowMin: 1017 + 125, alreadyToday: false }).due, false)

// model
const deps = [
  { unit: 'Test Tower 101', market: 'Miami', reservationId: 'r1', sameDayTurn: true, clean: { id: 'b1', status: 'not started', assignees: [] } },
  { unit: 'Test Tower 102', market: 'Miami', reservationId: 'r2', clean: { id: 'b2', status: 'not started', assignees: ['Alex Sample'] } },
  { unit: 'Test Tower 103', market: 'Miami', reservationId: 'r3', clean: null },
  { unit: 'Test Tower 104', market: 'Miami', reservationId: 'r4', clean: { id: 'b4', status: 'not started', assignees: ['Leaving Person'] } },
  { unit: 'Test Tower 105', market: 'Miami', reservationId: 'r5', extension: true, clean: null },
  { unit: 'Test Tower 106', market: 'Miami', reservationId: 'r6', clean: { id: 'b6', status: 'done', assignees: [] } },
  { unit: 'Shore 1', market: 'North', reservationId: 'r7', clean: { id: 'b7', status: 'not started', assignees: [] } },
  { unit: 'Vendor 1', market: 'Vendor', reservationId: 'r8', clean: null },
]
const arrs = [
  { unit: 'Test Tower 201', market: 'Miami', reservationId: 'r9', ownerFlag: 'owner booking' },
  { unit: 'Test Tower 202', market: 'Miami', reservationId: 'r10', ownerFlag: 'name matches owner' },
  { unit: 'Shore 2', market: 'Broward', reservationId: 'r11' },
]
const m = R.tomorrowModel('Miami', ['Miami'], deps, arrs, ['leaving person'])
eq('checkouts exclude extension and other markets', m.checkouts, 5)
eq('same day', m.sameDay, 1)
eq('arrivals', m.arrivals, 2)
eq('items order', m.items.map(i => i.unit + ':' + i.kind), ['Test Tower 101:unassigned', 'Test Tower 104:unassigned', 'Test Tower 103:no_clean', 'Test Tower 201:owner'])
eq('refs', m.items.map(i => i.ref && i.ref.kind + ':' + i.ref.id), ['bz_task:b1', 'bz_task:b4', 'reservation:r3', 'reservation:r9'])
const b = R.tomorrowModel('Broward', ['Broward', 'North'], deps, arrs, [])
eq('broward carries north', b.items.map(i => i.unit), ['Shore 1'])
eq('vendor excluded', R.tomorrowModel('All', ['Miami', 'Broward', 'North'], deps, arrs).items.some(i => i.unit === 'Vendor 1'), false)

// text
const t = R.tomorrowText(m, '2026-12-18', 'U0TEST1234')
ok('tags owner', t.text.startsWith('<@U0TEST1234> *MIAMI* tomorrow'))
ok('english head', t.text.includes('5 checkouts (1 same-day turn), 2 arrivals.'))
ok('spanish', t.text.includes('\nES: *MIAMI* mañana'))
ok('line 1', t.text.includes('1. Test Tower 101: needs a cleaner (same-day turn)'))
ok('line es', t.text.includes('1. Test Tower 101: necesita limpiador(a) (llegada el mismo día)'))
eq('refs carry both lines', t.refs[0].lines, ['1. Test Tower 101: needs a cleaner (same-day turn)', '1. Test Tower 101: necesita limpiador(a) (llegada el mismo día)'])
ok('hold name not printed', !t.text.includes('Leaving'))
eq('not quiet', t.quiet, false)
const ownerOnly = R.tomorrowText({ label: 'Miami', checkouts: 1, sameDay: 0, arrivals: 1, items: [{ kind: 'owner', unit: 'X', sameDay: false, ref: null }] }, '2026-12-18', 'U0TEST1234')
ok('no tag when nothing to staff', !ownerOnly.text.includes('<@'))
const many = { label: 'Miami', checkouts: 9, sameDay: 0, arrivals: 0, items: Array.from({ length: 8 }, (_, i) => ({ kind: 'unassigned', unit: 'U' + i, sameDay: false, ref: { kind: 'bz_task', id: 'x' + i } })) }
const mt = R.tomorrowText(many, '2026-12-18', null)
eq('max 5 lines per language', mt.text.split('\n').filter(l => /^\d\. /.test(l)).length, 10)
ok('overflow line', mt.text.includes('+3 more on the Ops board.'))
const q = R.tomorrowText({ label: 'Broward', checkouts: 2, sameDay: 0, arrivals: 1, items: [] }, '2026-12-18', 'U0TEST1234')
eq('quiet', q.quiet, true)
ok('quiet no tag', !q.text.includes('<@'))
ok('unit markup stripped', R.tomorrowText({ label: 'M', checkouts: 1, sameDay: 0, arrivals: 0, items: [{ kind: 'unassigned', unit: '<!channel> *x*', sameDay: false, ref: null }] }, '2026-12-18', null).text.includes('1. !channel x: needs'))

console.log(`tomorrow-list-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
