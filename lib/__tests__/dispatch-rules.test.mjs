// node lib/__tests__/dispatch-rules.test.mjs
// DISPATCH BOARD rules (lib/dispatch-rules.ts, market dashboards PR 1). Fake people and units.
const R = await import('../dispatch-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, a, b) => ok(name + ' ' + JSON.stringify(a), JSON.stringify(a) === JSON.stringify(b))
const T = (o) => ({ id: 't1', name: 'Departure Clean', kind: 'departures', unit: 'Test 101', building: 'Test', market: 'Miami', listingId: 'L1', assignees: [], assigneeIds: [], status: 'created', done: false, started: false, sameDay: false, ai: false, aiSource: null, offShift: [], reportUrl: null, kpiMin: 120, ...o })
const roster = [{ id: 1, name: 'Ana Gomez' }, { id: 2, name: 'Bo Diaz' }, { id: 3, name: 'Cy Ruiz Perez' }, { id: 4, name: 'Ana Lopez' }]

eq('setting default off', R.mergeDashV2(null), { on: false })
eq('setting on', R.mergeDashV2({ on: true }), { on: true })
eq('setting truthy string stays off', R.mergeDashV2({ on: 'yes' }), { on: false })

eq('roster exact', R.rosterIdFor(roster, 'Bo Diaz'), 2)
eq('roster accents/case', R.rosterIdFor(roster, 'bó díaz'), 2)
eq('roster first+last', R.rosterIdFor(roster, 'Cy Perez'), 3)
eq('roster ambiguous first', R.rosterIdFor(roster, 'Ana'), null)
eq('roster unique first', R.rosterIdFor(roster, 'Bo'), 2)
eq('roster unknown', R.rosterIdFor(roster, 'Zed'), null)

eq('fmtH', [R.fmtH(120), R.fmtH(90), R.fmtH(50)], ['2h', '1.5h', '0.8h'])
eq('plural', [R.plural(1, 'clean', 'cleans'), R.plural(2, 'clean', 'cleans')], ['1 clean', '2 cleans'])
eq('load free', R.loadOf(300, true, 2).tone, 'free')
eq('load free text', R.loadOf(300, true, 2).en, '3h free')
eq('load full', R.loadOf(470, true, 4).tone, 'full')
eq('load over', R.loadOf(540, true, 4).en, '▲ Over by 1h')
eq('load off', R.loadOf(0, false, 0).tone, 'off')
eq('load off holds', R.loadOf(120, false, 1).tone, 'offHolds')

const tasks = [
  T({ id: 'a', assignees: [] }),
  T({ id: 'b', assignees: ['Ana Gomez'], assigneeIds: [1], unit: 'Test 102' }),
  T({ id: 'c', assignees: ['Ana Gomez'], assigneeIds: [1], unit: 'Test 103', done: true }),
  T({ id: 'd', assignees: ['Bo Diaz'], assigneeIds: [2], market: 'Broward', kind: 'inspections', name: 'Quality Inspection', kpiMin: null }),
  T({ id: 'e', assignees: [], done: true }),
  T({ id: 'f', assignees: [], sameDay: true, unit: 'Test 200' }),
]
const onShift = { 'Ana Gomez': { label: '8-4', market: '' }, 'Cy Ruiz Perez': { label: '9-5', market: '' } }
const b = R.boardOf(tasks, onShift, roster, { market: 'All', kind: 'all' })
eq('tray: open unassigned, same-day first', b.tray.map(x => x.id), ['f', 'a'])
eq('columns', b.columns.map(c => c.person), ['Bo Diaz', 'Ana Gomez', 'Cy Ruiz Perez'])
const ana = b.columns.find(c => c.person === 'Ana Gomez')
eq('ana counts', [ana.open, ana.done, ana.cleans, ana.openKpiMin, ana.rosterId], [1, 1, 2, 120, 1])
eq('done last', ana.tasks.map(x => x.id), ['b', 'c'])
eq('bo off holds red first', b.columns[0].load.tone, 'offHolds')
eq('cy free full day', b.columns.find(c => c.person === 'Cy Ruiz Perez').load.en, '8h free')
const bm = R.boardOf(tasks, onShift, roster, { market: 'Broward', kind: 'all' })
eq('market filter', bm.columns.map(c => c.person), ['Bo Diaz'])
eq('market filter tray', bm.tray.length, 0)
eq('kind filter', R.boardOf(tasks, onShift, roster, { market: 'All', kind: 'inspections' }).columns.filter(c => c.tasks.length).map(c => c.person), ['Bo Diaz'])

// moves
const m1 = R.planMove(tasks[0], 2, null, '2026-12-17')
eq('tray clean -> scheduler push', [m1.ok, m1.kind, m1.url], [true, 'assign-clean', '/api/schedule/assign'])
eq('push body', m1.body, { items: [{ listingId: 'L1', date: '2026-12-17', taskId: 'a', assigneeIds: [2] }] })
eq('push undo clears', m1.undo, { taskId: 'a', assigneeIds: [] })
const m2 = R.planMove(tasks[1], 2, 1, '2026-12-17')
eq('person -> person swaps', [m2.kind, m2.body, m2.undo], ['reassign', { taskId: 'b', assigneeIds: [2] }, { taskId: 'b', assigneeIds: [1] }])
const helper = T({ id: 'h', assignees: ['Ana Gomez', 'Bo Diaz'], assigneeIds: [1, 2] })
eq('swap keeps helper', R.planMove(helper, 3, 1, 'd').body.assigneeIds, [2, 3])
eq('tray -> person on helper task adds', R.planMove(helper, 3, null, 'd').body.assigneeIds, [1, 2, 3])
eq('unassign from one column', R.planMove(helper, null, 1, 'd').body.assigneeIds, [2])
eq('unassign undo', R.planMove(helper, null, 1, 'd').undo.assigneeIds, [1, 2])
ok('done refused', !R.planMove(tasks[2], 2, 1, 'd').ok)
ok('same person refused', !R.planMove(tasks[1], 1, 1, 'd').ok)
ok('already unassigned refused', !R.planMove(tasks[0], null, null, 'd').ok)
ok('names without ids refused', !R.planMove(T({ assignees: ['Ana Gomez'], assigneeIds: [] }), 2, null, 'd').ok)
const insp = R.planMove(T({ id: 'i', kind: 'inspections', listingId: 'L1' }), 2, null, 'd')
eq('unassigned non-clean -> breezeway assign', [insp.kind, insp.body], ['reassign', { taskId: 'i', assigneeIds: [2] }])
eq('clean without listing -> breezeway assign', R.planMove(T({ id: 'n', listingId: null }), 2, null, 'd').kind, 'reassign')
ok('refusal has spanish', !!R.planMove(tasks[2], 2, 1, 'd').es)

const after = R.applyMove(tasks, 'a', [2], roster)
eq('apply move', [after[0].assignees, after[0].assigneeIds], [['Bo Diaz'], [2]])
ok('apply leaves others', after[1] === tasks[1])

const s = R.stripOf(tasks, b.columns, 7)
eq('strip', s, { cleansDone: 2, cleans: 5, toAssign: 2, sameDayOpen: 1, loadPct: Math.round(120 / 960 * 100), arrivals: 7 })
eq('strip no shifts', R.stripOf([], [], null).loadPct, null)

eq('quiet tag departure', R.quietTag({ key: 'departure', label: 'x', es: 'y', cls: 'c' }), null)
eq('quiet tag strip keeps colour', R.quietTag({ key: 'strip', label: 'Strip', es: 'D', cls: 'c' }).cls, 'c')
ok('quiet tag midstay slate', /slate/.test(R.quietTag({ key: 'midstay', label: 'M', es: 'M', cls: 'teal' }).cls))
eq('spanish', R.dispT('es')('To assign'), 'Por asignar')
eq('english', R.dispT('en')('To assign'), 'To assign')

console.log(`dispatch rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
