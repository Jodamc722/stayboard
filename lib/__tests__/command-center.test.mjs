// node lib/__tests__/command-center.test.mjs
const R = await import('../command-center-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const T = (o) => ({ id: 'x', name: 'n', kind: 'departures', unit: 'U', building: 'B', market: 'Miami', listingId: 'l', assignees: [], status: '', done: false, started: false, sameDay: false, ai: false, aiSource: null, offShift: [], reportUrl: null, ...o })
const tasks = [
  T({ id: '1', assignees: ['Elyanis'], sameDay: true }),
  T({ id: '2', assignees: ['Yunisleidi'], offShift: ['Yunisleidi'] }),
  T({ id: '3', assignees: [], market: 'Broward' }),
  T({ id: '4', assignees: ['Roberto'], kind: 'inspections', ai: true }),
  T({ id: '5', assignees: ['Elyanis'], done: true }),
]
const on = { Elyanis: { label: '9–5', market: '' }, Roberto: { label: '8–4', market: '' } }
const all = R.lanesOf(tasks, on, { market: 'All', person: 'all', kind: 'all' })
ok('unassigned lane first', all[0].person === 'Unassigned')
ok('off-shift person is flagged', all.find(l => l.person === 'Yunisleidi').flag.startsWith('Off today'))
ok('market filter', R.lanesOf(tasks, on, { market: 'Broward', person: 'all', kind: 'all' }).length === 1)
ok('kind filter', R.lanesOf(tasks, on, { market: 'All', person: 'all', kind: 'inspections' }).map(l => l.person).join() === 'Roberto')
ok('person filter', R.lanesOf(tasks, on, { market: 'All', person: 'Elyanis', kind: 'all' }).length === 1)
ok('done sinks to the end of a lane', all.find(l => l.person === 'Elyanis').tasks.at(-1).id === '5')
ok('tone: ai', R.toneOf(tasks[3]) === 'ai')
ok('tone: needs a person (unassigned)', R.toneOf(tasks[2]) === 'now')
ok('tone: needs a person (off shift)', R.toneOf(tasks[1]) === 'now')
ok('tone: team', R.toneOf(tasks[0]) === 'team')
const n = R.numbersOf(tasks)
ok('numbers', n.cleans === 4 && n.cleansDone === 1 && n.sameDayOpen === 1 && n.offShift === 1 && n.unassigned === 1 && n.aiMade === 1)
ok('ai source: unknown is a person', !R.isAiSource('unknown') && R.isAiSource('insp-prearrival'))
ok('spanish words', R.ccT('es')('Cleans') === 'Limpiezas' && R.ccT('en')('Cleans') === 'Cleans')
console.log(`command-center: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
{
  const { esTask } = await import('../command-center-rules.ts')
  const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1) } }
  ok(esTask('Departure Clean') === 'Limpieza de salida', 'departure clean')
  ok(esTask('Unit Check · GUEST IN UNIT – confirm PTE') === 'Revisión de unidad · Huésped en la unidad – confirmar permiso de entrada', 'pte name')
  ok(esTask('Strip & Walkthrough: Linens, Trash, & Report') === 'Desmonte: Ropa de cama, Basura, & Reporte', 'strip')
  console.log('command-center es: ok')
}
{
  const { typeTagOf } = await import('../command-center-rules.ts')
  const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1) } }
  ok(typeTagOf('Departure Clean', 'departures').key === 'departure', 'departure')
  ok(typeTagOf('Strip & Walkthrough: Linens, Trash, & Report', 'strips').key === 'strip', 'strip before walkthrough')
  ok(typeTagOf('Mid-Stay Clean', 'other').key === 'midstay', 'mid-stay')
  ok(typeTagOf('Unit Check', 'inspections').key === 'inspection', 'unit check')
  ok(typeTagOf('Deep Clean', 'other').key === 'deep', 'deep')
  ok(typeTagOf('Preventative Pest Control (In-House)', 'maintenance').key === 'pest', 'pest')
  ok(typeTagOf('Fix door', 'maintenance').key === 'maintenance', 'maintenance')
  console.log('command-center tags: ok')
}
