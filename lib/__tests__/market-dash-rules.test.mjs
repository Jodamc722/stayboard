// node lib/__tests__/market-dash-rules.test.mjs
// MARKET DASHBOARD rules (lib/market-dash-rules.ts, market dashboards PR 2). Fake units and names.
const R = await import('../market-dash-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, a, b) => ok(name + ' ' + JSON.stringify(a), JSON.stringify(a) === JSON.stringify(b))

const open = { ok: true, summary: { gatesClear: 6, gatesLate: 0, gatesTotal: 8 }, today: null }
eq('opening progress', R.ocLine(open, null, 9 * 60), { text: 'Opening: 6 of 8 checks', pct: 75, tone: 'progress' })
eq('opening late', R.ocLine({ ...open, summary: { gatesClear: 5, gatesLate: 2, gatesTotal: 8 } }, null, 10 * 60).tone, 'late')
eq('opening es', R.ocLine(open, null, 9 * 60, 'es').text, 'Apertura: 6 de 8 revisiones')
ok('opened shows time', /^Opened .+ · 6\/8$/.test(R.ocLine({ ...open, today: { openedAt: '2026-12-17T13:12:00Z' } }, null, 9 * 60).text))
eq('afternoon uses close', R.ocLine(open, { ok: true, summary: { gatesClear: 1, gatesLate: 0, gatesTotal: 5 } }, 16 * 60).text, 'Closing: 1 of 5 checks')
ok('closed', /^Day closed/.test(R.ocLine(open, { today: { closedAt: '2026-12-17T23:00:00Z' } }, 18 * 60).text))
eq('nothing', R.ocLine(null, null, 9 * 60).tone, 'none')

const progs = [
  { key: 'deep_clean', label: 'Deep clean (6 months)', group: 'housekeeping', late: 3, soon: 2, booked: 1, units: 40, mode: 'suggest', setup: null },
  { key: 'deep_90', label: 'Deep clean (90 days)', group: 'housekeeping', late: 0, soon: 4, booked: 0, units: 20, mode: 'auto', setup: null },
  { key: 'ac_filter', label: 'AC filter', group: 'ac', late: 5, soon: 0, booked: 0, units: 60, mode: 'auto', setup: null },
  { key: 'batteries', label: 'Batteries', group: 'maintenance', late: 0, soon: 0, booked: 2, units: 60, mode: 'auto', setup: null },
  { key: 'pest', label: 'Pest', group: 'maintenance', late: 9, soon: 0, booked: 0, units: 60, mode: 'off', setup: 'off' },
  { key: 'ffe', label: 'FFE audit', group: 'quality', late: 9, soon: 0, booked: 0, units: 60, mode: 'auto', setup: null },
]
const c = R.upkeepCards(progs)
eq('deep cards, late first', c.deep.map(x => x.key), ['deep_clean', 'deep_90'])
eq('pm cards', c.pm.map(x => x.key), ['ac_filter', 'batteries'])
ok('off program left out', !c.pm.some(x => x.key === 'pest'))
ok('quality left out', !c.pm.some(x => x.key === 'ffe'))
eq('empty', R.upkeepCards([]), { deep: [], pm: [] })

const tasks = [
  { id: '1', unit: 'Test 2', name: 'Inspection', kind: 'inspections', market: 'Miami', assignees: ['A'], done: false, started: false, status: '', reportUrl: null },
  { id: '2', unit: 'Test 1', name: 'Inspection', kind: 'inspections', market: 'Miami', assignees: [], done: false, started: false, status: '', reportUrl: null },
  { id: '3', unit: 'Test 3', name: 'Inspection', kind: 'inspections', market: 'Miami', assignees: ['A'], done: true, started: false, status: '', reportUrl: null },
  { id: '4', unit: 'Test 4', name: 'Inspection', kind: 'inspections', market: 'Broward', assignees: [], done: false, started: false, status: '', reportUrl: null },
  { id: '5', unit: 'Test 5', name: 'Clean', kind: 'departures', market: 'Miami', assignees: [], done: false, started: false, status: '', reportUrl: null },
]
eq('inspections order', R.inspectionsToday(tasks, 'Miami').map(x => x.id), ['2', '1', '3'])
eq('inspections multi market', R.inspectionsToday(tasks, ['Miami', 'Broward']).map(x => x.id), ['2', '4', '1', '3'])

eq('greeting', [R.greeting(8, 'Ana Gomez'), R.greeting(14, ''), R.greeting(20, 'Bo', 'es')], ['Good morning, Ana', 'Good afternoon', 'Buenas noches, Bo'])
eq('pill', [R.marketPill(['Broward', 'North']), R.marketPill(['Miami'])], ['Broward + North', 'Miami'])
eq('tabs', R.DASH_TABS.length, 7)
ok('every tab has es', R.DASH_TABS.every(k => R.DASH_TAB_LABEL[k].es))
eq('es dict', R.dashT('es')('Inspections today'), 'Inspecciones de hoy')

const gates = [{ key: 'team', label: "Who's in today", link: '/team', auto: true }, { key: 'cleans', label: 'Every clean has a person', link: '/schedule', late: true }, { key: 'money', label: 'Money due', link: '/x', signed: { by: 'a' } }, { key: 'arrivals', label: 'Flagged arrivals', link: '/r' }]
eq('oc items', R.ocItems({ summary: { gatesClear: 2, gatesLate: 1, gatesTotal: 4 }, gates }, null, 600).map(i => i.state), ['done', 'now', 'done', 'open'])
eq('oc items es', R.ocItems({ summary: {}, gates }, null, 600, 'es')[1].label, 'Cada limpieza tiene persona')
eq('oc items closed day', R.ocItems(null, { today: { closedAt: '2026-12-17T22:00:00Z' } }, 1100), [])
eq('oc items close after 3', R.ocItems({ summary: {}, gates }, { summary: { gatesTotal: 1 }, gates: [{ key: 'tomorrow_team', label: 'T', link: '/t' }] }, 16 * 60).map(i => i.key), ['tomorrow_team'])

console.log(`market dash rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
