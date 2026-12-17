// node lib/__tests__/schedule-prompt.test.mjs
// Ask the scheduler (lib/schedule-prompt-rules): the keyword fallback, unit resolution, the day per unit, dedupe and
// the question. Jon, 2026-12-16: "It thinks and works, then asks: 'Would you like to assign 17 West 403, 407, 408,
// 409 to Guillermo?' and you say yes."
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const P = await import('../schedule-prompt-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const today = '2026-12-16' // a Wednesday

// ── 1. PARSING FALLBACK: the model unavailable → keywords ─────────────────────────────────────
const k1 = P.keywordParse('please assign an inspection for every unit at 17 West and assign it to a person', today)
eq('Jon\'s sentence: inspection, 17 West, every unit, nobody named, next suitable day', k1, { taskType: 'inspection', title: null, building: '17 West', units: [], assignee: null, when: { kind: 'next' }, label: null })
const k2 = P.keywordParse('assign an inspection for every unit at 17 West to Guillermo next week', today)
eq('…to Guillermo next week', [k2.taskType, k2.building, k2.assignee, k2.when], ['inspection', '17 West', 'Guillermo', { kind: 'next_week' }])
const k3 = P.keywordParse('Pest control for 403 and 407 at 17 West on Dec 18 for Maria Lopez', today)
eq('units, a month-day date and a two-word name', [k3.taskType, k3.units, k3.when, k3.assignee, k3.building], ['pest', ['403', '407'], { kind: 'date', date: '2026-12-18' }, 'Maria Lopez', '17 West'])
const k4 = P.keywordParse('HK audit at Eden tomorrow', today)
eq('audit, building, tomorrow', [k4.taskType, k4.building, k4.when], ['audit', 'Eden', { kind: 'date', date: '2026-12-17' }])
eq('a date already past in the year rolls to next year', P.keywordParse('unit check at Eden on Jan 5', today).when, { kind: 'date', date: '2027-01-05' })
eq('an ISO date is not read as a unit', P.keywordParse('preventative maintenance at Eden on 2026-12-20', today).units, [])
eq('no task word: no type', P.keywordParse('something at 17 West', today).taskType, null)
// pickIntent: the rule that decides model vs keywords
eq('model unreachable (null) → keywords', P.pickIntent(null, 'inspection at 17 West to Guillermo', today).reader, 'keywords')
eq('model JSON that says nothing → keywords', P.pickIntent({ foo: 1 }, 'inspection at 17 West', today).reader, 'keywords')
eq('model JSON that is usable → model', P.pickIntent({ taskType: 'inspection', building: '17 West', units: [], assignee: 'Guillermo', when: { kind: 'next_week' } }, 'x', today),
  { intent: { taskType: 'inspection', title: null, building: '17 West', units: [], assignee: 'Guillermo', when: { kind: 'next_week' }, label: null }, reader: 'model' })
eq('model: an unknown type is dropped, a past date becomes next, junk units dropped', P.normalizeIntent({ taskType: 'teleport', building: 'Eden', units: ['403', 'drop table'], when: { kind: 'date', date: '2026-12-01' } }, today),
  { taskType: null, title: null, building: 'Eden', units: ['403'], assignee: null, when: { kind: 'next' }, label: null })
eq('model: a bad range becomes next', P.normalizeIntent({ taskType: 'pm', building: 'Eden', when: { kind: 'range', from: '2026-12-20', to: '2026-12-18' } }, today).when, { kind: 'next' })

// ── 2. WINDOWS (weeks Sun–Sat, Eastern dates) ─────────────────────────────────────────────────
eq('next week from Wed Dec 16 = Sun Dec 20 – Sat Dec 26', (w => [w[0], w[w.length - 1], w.length])(P.windowFor({ kind: 'next_week' }, today)), ['2026-12-20', '2026-12-26', 7])
eq('this week = today – Saturday', (w => [w[0], w[w.length - 1]])(P.windowFor({ kind: 'this_week' }, today)), ['2026-12-16', '2026-12-19'])
eq('next suitable day looks 14 days ahead', (w => [w[0], w.length])(P.windowFor({ kind: 'next' }, today)), ['2026-12-16', 14])
eq('a range starting in the past starts today', P.windowFor({ kind: 'range', from: '2026-12-10', to: '2026-12-17' }, today), ['2026-12-16', '2026-12-17'])

// ── 3. UNIT RESOLUTION ────────────────────────────────────────────────────────────────────────
const units = [
  { listingId: 'L403', unit: '17WEST - 403 - 3BR', building: '17WEST' },
  { listingId: 'L407', unit: '17WEST - 407 - 1BR', building: '17WEST' },
  { listingId: 'L408', unit: '17WEST - 408 - 2BR', building: '17WEST' },
  { listingId: 'L409', unit: '17WEST - 409 - 3BR ', building: '17WEST' },
  { listingId: 'E1', unit: 'EDEN - 403 - 1BR', building: 'Eden' },
]
eq('"17 West" finds every 17WEST unit, in unit order', P.resolveUnits(units, '17 West', []).matched.map(u => u.listingId), ['L403', 'L407', 'L408', 'L409'])
eq('"17west" too', P.resolveUnits(units, '17west', []).matched.length, 4)
eq('named units inside the building', P.resolveUnits(units, '17 West', ['407', '409', '999']), { matched: [units[1], units[3]], unknown: ['999'], error: null })
eq('a number in two buildings without a building: say which', P.resolveUnits(units, null, ['403']).unknown, ['403 (in 2 buildings — say which)'])
eq('an unknown building is an error, not "every unit"', P.resolveUnits(units, 'Atlantis', []).error, 'No live unit is in a building called "Atlantis".')
eq('nothing said about where: an error', P.resolveUnits(units, null, []).error !== null, true)
eq('unitNo', [P.unitNo('17WEST - 403 - 3BR'), P.unitNo('17WEST - 409 - 3BR '), P.unitNo('Solo')], ['403', '409', 'Solo'])

// ── 4. DEDUPE ─────────────────────────────────────────────────────────────────────────────────
const win = P.windowFor({ kind: 'next_week' }, today)
const tasks = [
  { id: 't1', name: 'Unit Check', status: 'created', scheduled_date: '2026-12-22', reference_property_id: 'L408', type_department: 'inspection' },
  { id: 't2', name: 'Unit Check', status: 'finished', scheduled_date: '2026-12-21', reference_property_id: 'L403', type_department: 'inspection', finished_at: '2026-12-21T15:00:00Z' },
  { id: 't3', name: 'Pest', status: 'created', scheduled_date: '2026-12-22', reference_property_id: 'L407', type_department: 'maintenance' },
  { id: 't4', name: 'Unit Check', status: 'created', scheduled_date: '2027-01-05', reference_property_id: 'L409', type_department: 'inspection' },
  { id: 't5', name: 'Audit HK Checklist', status: 'deleted', scheduled_date: '2026-12-23', reference_property_id: 'L409', type_department: 'inspection' },
]
eq('an open inspection in the window is a duplicate', P.findOpenDupe(tasks, 'L408', 'inspection', win)?.id, 't1')
eq('a finished one is not', P.findOpenDupe(tasks, 'L403', 'inspection', win), null)
eq('another department is not', P.findOpenDupe(tasks, 'L407', 'inspection', win), null)
eq('outside the window is not; deleted is not', P.findOpenDupe(tasks, 'L409', 'inspection', win), null)

// ── 5. THE PROPOSAL, end to end ───────────────────────────────────────────────────────────────
const stays = [
  { listingId: 'L403', id: 's1', guest: 'Ann', ci: '2026-12-15', co: '2026-12-22', coTime: '11:00', ciTime: '16:00' }, // checks out Tue Dec 22
  { listingId: 'L407', id: 's2', guest: 'Bob', ci: '2026-12-18', co: '2026-12-20', coTime: '10:00', ciTime: '16:00' }, // checks out Sun Dec 20
  { listingId: 'L409', id: 's3', guest: 'Cy', ci: '2026-12-19', co: '2027-01-02', coTime: '11:00', ciTime: '16:00' },  // in all week
]
const roster = [{ id: 283509, name: 'Guillermo Hernandez', departments: ['inspection'] }, { id: 2, name: 'Maria Lopez', departments: [] }]
const p = P.buildProposal({ intent: P.keywordParse('assign an inspection for every unit at 17 West to Guillermo next week', today), today, units, stays, blocks: [], openTasks: tasks, roster })
eq('ok', p.ok, true)
eq('the question, Jon\'s way', p.question, 'Assign inspections for 17 West 403, 407 to Guillermo?')
eq('task, department, person', [p.title, p.department, p.assignee], ['Unit Check', 'inspection', { id: 283509, name: 'Guillermo Hernandez' }])
eq('403: the checkout day, after its time', [p.rows[0].date, p.rows[0].why], ['2026-12-22', 'checkout Dec 22 11am'])
eq('407: Sunday\'s checkout', [p.rows[1].date, p.rows[1].why], ['2026-12-20', 'checkout Dec 20 10am'])
eq('408: skipped, already has one', p.rows[2].skip, 'already has an open inspection task: "Unit Check" on Dec 22 (#t1)')
eq('409: skipped, guest in all week — no inspection', p.rows[3].skip, 'guest or owner in the unit every day Dec 20–Dec 26 — inspection not allowed (next checkout Jan 2 11am)')
const pm = P.buildProposal({ intent: P.keywordParse('preventative maintenance at 17 West next week', today), today, units, stays, blocks: [], openTasks: [], roster })
eq('a maintenance task keeps the plain occupied skip', pm.rows[3].skip, 'occupied or owner-blocked every day Dec 20–Dec 26 (next checkout Jan 2 11am)')
const holdP = P.buildProposal({ intent: P.keywordParse('inspection for 409 at 17 West next week', today), today, units, stays, blocks: [{ listingId: 'L409', from: '2026-12-20', to: '2026-12-21', kind: 'hold', label: 'Maintenance' }], openTasks: [], roster })
eq('the planner never proposes an inspection under a hold with a guest in', holdP.rows[0].date, null)
eq('window label', p.window.label, 'next week (Dec 20–Dec 26)')
const p2 = P.buildProposal({ intent: P.keywordParse('inspection at 17 West to Gui next week', today), today, units, stays, blocks: [], openTasks: [], roster })
eq('a name not on the roster: nobody assigned, and it says so', [p2.assignee, /Could not find "Gui"/.test(p2.assigneeNote)], [null, true])
const p3 = P.buildProposal({ intent: P.keywordParse('at 17 West next week', today), today, units, stays, blocks: [], openTasks: [], roster })
eq('no task type: a clear error', p3, { ok: false, error: 'Say what kind of task (inspection, audit, pest control, preventative maintenance, refresh…).', notes: [] })
const p4 = P.buildProposal({ intent: P.keywordParse('inspection at 17 West to Maria next week', today), today, units, stays, blocks: [], openTasks: [], roster })
eq('unique first name matches', p4.assignee && p4.assignee.id, 2)
eq('nothing left: the question says so', P.questionFor({ rows: [{ skip: 'x', date: null }], noun: 'inspection', assignee: null }, '17 West'), 'Nothing to assign — every unit was skipped (reasons below).')

console.log(`schedule-prompt: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
{
  const { dayRow } = await import('../schedule-prompt-rules.ts')
  const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1) } }
  const D = '2026-12-17'
  ok(dayRow(D, [], []).why === 'vacant' && !dayRow(D, [], []).guest, 'vacant')
  const g = dayRow(D, [{ id: 'a', guest: 'Ana', ci: '2026-12-15', co: '2026-12-20' }], [])
  ok(!!g.guest && /Guest in unit \(Ana\)/.test(g.guest), 'guest staying flagged')
  ok(dayRow(D, [{ id: 'a', ci: '2026-12-15', co: D }], []).why.startsWith('checkout today') && !dayRow(D, [{ id: 'a', ci: '2026-12-15', co: D }], []).guest, 'checkout: not flagged')
  ok(dayRow(D, [{ id: 'a', ci: '2026-12-15', co: D }, { id: 'b', ci: D, co: '2026-12-19' }], []).why.startsWith('same-day turn'), 'same-day')
  ok(dayRow(D, [{ id: 'b', ci: D, co: '2026-12-19' }], []).why.startsWith('arrival today'), 'arrival')
  ok(/Owner in unit/.test(dayRow(D, [{ id: 'o', ci: '2026-12-10', co: '2026-12-30', owner: true }], []).guest || ''), 'owner flagged')
  console.log('schedule-prompt day mode: ok')
}
