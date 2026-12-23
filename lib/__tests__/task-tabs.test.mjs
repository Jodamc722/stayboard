// node lib/__tests__/task-tabs.test.mjs
// The scheduler's task tabs (lib/task-tabs-rules) — Jon, 2026-12-16: "Assign tasks other than departure cleans in the
// scheduler without impacting its primary goal (departure cleans and KPIs) … Inspections … Same with stripping units."
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const T = await import('../task-tabs-rules.ts')
const N = await import('../task-names.ts')
const P = await import('../schedule-prompt-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

// ── 1. One tab per task, real names from the mirror ───────────────────────────────────────────
const names = [
  ['Departure Clean Checklist', 'housekeeping', 'departures'], ['Departure Clean Checklist  ⚠ SAME-DAY TURN', 'housekeeping', 'departures'],
  ['Departure Clean Checklist / long stay check out', 'housekeeping', 'departures'], ['Limpieza de salida', 'housekeeping', 'departures'],
  ['Strip & Walkthrough: Linens, Trash, & Report', 'housekeeping', 'strips'], ['Strip & Walkthrough / change door code', 'housekeeping', 'strips'],
  ['Unit Check', 'inspection', 'inspections'], ['Unit Check / long stay arrival', 'inspection', 'inspections'], ['Audit Scoring HK', 'inspection', 'inspections'], ['Field reported: inspect unit', 'maintenance', 'maintenance'],
  ['Inspección de Llegada de HK || Arrival Inspection HK', 'inspection', 'inspections'], ['Departure inspection', 'inspection', 'inspections'],
  ['In house pest control', 'maintenance', 'maintenance'], ['Preventative Maintenance Task', 'maintenance', 'maintenance'], ['Replace weather strip on door', 'maintenance', 'maintenance'],
  ['Pool towels — put fresh towels out at the Capri pool', 'housekeeping', 'other'], ['Trash Pickup / Takeout', 'housekeeping', 'other'],
]
eq('every sample lands on its tab', names.map(([n, d]) => T.taskTabOf(n, d)), names.map(x => x[2]))

// ── 2. THE DEPARTURE BOARD AND ITS KPIs DO NOT MOVE ────────────────────────────────────────────
// The board counts with isDepartureCleanName (lib/schedule-build via lib/breezeway → lib/task-names). The tabs use
// the same function, so: the Departures tab is exactly the board's set, no task tab ever holds a departure clean,
// and creating inspections/strips/maintenance never changes the departure count.
const mk = (id, name, department, extra = {}) => ({ id, name, department, status: 'created', date: '2026-12-21', listingId: 'L' + id, unit: 'U' + id, building: '17WEST', market: 'Miami', assignees: [], reportUrl: null, done: false, ...extra })
const tasks = names.map(([n, d], i) => mk(String(i), n, d))
const boardCount = ts => ts.filter(t => N.isDepartureCleanName(t.name)).length
eq('the Departures tab is exactly what the board counts', tasks.filter(t => T.taskTabOf(t.name, t.department) === 'departures').map(t => t.id), tasks.filter(t => N.isDepartureCleanName(t.name)).map(t => t.id))
for (const tab of T.PLAN_TABS) eq('no departure clean on the ' + tab + ' tab', T.tabList(tasks, tab).groups.flatMap(g => g.tasks).filter(t => N.isDepartureCleanName(t.name)).length, 0)
eq('every task is on exactly one tab', T.PLAN_TABS.reduce((a, tab) => a + T.tabList(tasks, tab).counts.total, 0) + boardCount(tasks), tasks.length)
const created = [mk('n1', 'Unit Check / long stay arrival', 'inspection'), mk('n2', 'Strip & Walkthrough: Linens, Trash, & Report', 'housekeeping'), mk('n3', 'Preventative Maintenance Task', 'maintenance')]
eq('creating tab tasks leaves the departure count unchanged', boardCount([...tasks, ...created]), boardCount(tasks))
eq('…and they show on their tabs', ['inspections', 'strips', 'maintenance'].map(t => T.tabList([...tasks, ...created], t).counts.total - T.tabList(tasks, t).counts.total), [1, 1, 1])
eq('lib/breezeway and lib/billing still export the same rules (moved, not changed)', [N.isDepartureCleanName('Departure inspection'), N.isDepartureCleanName('Departure Clean Checklist'), N.isStripName('weather strip'), N.isStripName('Strip & Walkthrough'), N.isUnitCheckName('Unit-Check')], [false, true, false, true, true])

// ── 3. The list: counts and grouping ───────────────────────────────────────────────────────────
const L = T.tabList([mk('a', 'Unit Check', 'inspection', { assignees: ['Guillermo Hernandez'] }), mk('b', 'Unit Check', 'inspection', { building: 'Eden' }), mk('c', 'Unit Check', 'inspection', { status: 'finished', done: true, assignees: ['X'] }), mk('d', 'Unit Check', 'inspection', { status: 'deleted' })], 'inspections')
eq('counts: deleted left out, assigned/unassigned/done', L.counts, { total: 3, assigned: 2, unassigned: 1, done: 1 })
eq('grouped by building', L.groups.map(g => g.building + ':' + g.tasks.length), ['17WEST:2', 'Eden:1'])
eq('done status', [T.isDoneStatus('finished'), T.isDoneStatus('created'), T.isDoneStatus('created', '2026-12-01'), T.isDeadStatus('deleted')], [true, false, true, true])

// ── 4. THE FORMAT: a template per tab ──────────────────────────────────────────────────────────
const rows = [
  { name: 'Unit Check', type_department: 'inspection', template_id: '401372', priority: 'normal', n: 517 },
  { name: 'Unit Check', type_department: 'inspection', template_id: '401372', priority: 'high', n: 14 },
  { name: 'Unit Check / long stay arrival', type_department: 'inspection', template_id: '401372', priority: 'normal', n: 900 },
  { name: 'Arrival Inspection HK', type_department: 'inspection', template_id: '5', priority: 'normal', n: 50 },
  { name: 'Strip & Walkthrough: Linens, Trash, & Report', type_department: 'housekeeping', template_id: '289609', priority: 'normal', n: 443 },
  { name: 'Departure Clean Checklist', type_department: 'housekeeping', template_id: '1', priority: 'normal', n: 4771 },
  { name: 'Preventative Maintenance Task', type_department: 'maintenance', template_id: '356708', priority: 'normal', n: 8 },
  { name: 'In house pest control', type_department: 'maintenance', template_id: null, priority: 'normal', n: 70 },
]
eq('inspections: the most-used plain name, its template and priority (a labelled name does not count)', T.pickDefaultTemplate(rows, 'inspections'), { title: 'Unit Check', department: 'inspection', priority: 'normal', templateId: 401372 })
eq('strips: Strip & Walkthrough, template 289609 (never the departure clean)', T.pickDefaultTemplate(rows, 'strips'), { title: 'Strip & Walkthrough: Linens, Trash, & Report', department: 'housekeeping', priority: 'normal', templateId: 289609 })
eq('maintenance: by count', T.pickDefaultTemplate(rows, 'maintenance').title, 'In house pest control')
eq('nothing in the mirror: the fixed default', T.pickDefaultTemplate([], 'strips'), T.STATIC_TEMPLATES.strips)
eq('the setting wins; a broken setting does not', [T.templatesFor({ inspections: { title: 'Audit HK Checklist', department: 'inspection', priority: 'high', templateId: '77' } }, {}).inspections, T.templatesFor({ inspections: { title: '' } }, {}).inspections.title], [{ title: 'Audit HK Checklist', department: 'inspection', priority: 'high', templateId: 77 }, 'Unit Check'])
eq('the label goes after the name the team\'s way', [T.withLabel('Unit Check', 'long stay arrival'), T.withLabel('Unit Check', ' / check ac filter'), T.withLabel('Unit Check', null)], ['Unit Check / long stay arrival', 'Unit Check / check ac filter', 'Unit Check'])

// ── 5. The prompt on a tab: template, label, guest rule, strips on checkout days ─────────────
const today = '2026-12-16'
const units = [{ listingId: 'L403', unit: '17WEST - 403 - 3BR', building: '17WEST' }, { listingId: 'L407', unit: '17WEST - 407 - 1BR', building: '17WEST' }, { listingId: 'L409', unit: '17WEST - 409 - 3BR', building: '17WEST' }]
const stays = [
  { listingId: 'L403', id: 's1', guest: 'Ann', ci: '2026-12-15', co: '2026-12-22', coTime: '11:00', ciTime: '16:00' },
  { listingId: 'L407', id: 's2', guest: 'Bob', ci: '2026-12-10', co: '2026-12-14', coTime: '10:00', ciTime: '16:00' }, // vacant all next week
  { listingId: 'L409', id: 's3', guest: 'Cy', ci: '2026-12-19', co: '2027-01-02', coTime: '11:00', ciTime: '16:00' },
]
const roster = [{ id: 283509, name: 'Guillermo Hernandez' }, { id: 7, name: 'Maria Lopez' }]
const insp = P.buildProposal({ intent: P.keywordParse('Create inspections for 17 West, label long stay arrival, assign to Guillermo next week', today), today, units, stays, blocks: [], openTasks: [], roster, tab: 'inspections', template: T.STATIC_TEMPLATES.inspections })
eq('inspections tab: the template name + the label, its template id, Guillermo', [insp.title, insp.templateId, insp.department, insp.assignee && insp.assignee.id], ['Unit Check / long stay arrival', 401372, 'inspection', 283509])
eq('inspections tab: checkout day, vacant day, guest all week skipped', insp.rows.map(r => r.date || r.skip), ['2026-12-22', '2026-12-20', 'guest or owner in the unit every day Dec 20–Dec 26 — inspection not allowed (next checkout Jan 2 11am)'])
eq('the question', insp.question, 'Assign inspections for 17 West 403, 407 to Guillermo?')
const strip = P.buildProposal({ intent: P.keywordParse('Strip every 17 West unit next week, assign to Maria', today), today, units, stays, blocks: [], openTasks: [
  { id: 'dc', name: 'Departure Clean Checklist', status: 'created', scheduled_date: '2026-12-22', reference_property_id: 'L403', type_department: 'housekeeping' },
], roster, tab: 'strips', template: T.STATIC_TEMPLATES.strips })
eq('strips tab: lands on the checkout day only; a vacant unit has no checkout', strip.rows.map(r => r.date || r.skip), ['2026-12-22', 'no checkout Dec 20–Dec 26', 'no checkout Dec 20–Dec 26 (next checkout Jan 2 11am)'])
eq('strips tab: an open departure clean is not a duplicate strip; the format is the strip template', [strip.rows[0].skip, strip.title, strip.templateId, strip.noun], [null, 'Strip & Walkthrough: Linens, Trash, & Report', 289609, 'strip'])
const dup = P.buildProposal({ intent: P.keywordParse('Strip every 17 West unit next week', today), today, units, stays, blocks: [], openTasks: [
  { id: 'st', name: 'Strip & Walkthrough / change door code', status: 'created', scheduled_date: '2026-12-22', reference_property_id: 'L403', type_department: 'housekeeping' },
], roster, tab: 'strips', template: T.STATIC_TEMPLATES.strips })
eq('strips tab: an open strip is a duplicate', dup.rows[0].skip, 'already has an open strip task: "Strip & Walkthrough / change door code" on Dec 22 (#st)')

console.log(`task-tabs: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
