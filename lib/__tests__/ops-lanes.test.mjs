// node --experimental-strip-types lib/__tests__/ops-lanes.test.mjs
// /ops piece 1: Day lanes (lib/ops-lanes-rules). Fake people only.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const L = await import('../ops-lanes-rules.ts')
const S = await import('../desk-stage-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Groups
eq('housekeeping', L.laneGroup('housekeeping', false), 'hk')
eq('inspector', L.laneGroup('inspection', false), 'insp')
eq('supervisor', L.laneGroup('supervision', true), 'insp')
eq('maintenance', L.laneGroup('maintenance', true), 'maint')
eq('unknown with cleans = housekeeping', L.laneGroup(null, true), 'hk')
eq('unknown, no cleans = other', L.laneGroup('other', false), 'other')

// Budget: departure cleans only, split when shared, matched by id (two "Ana"s)
const tasks = [
  { kind: 'departures', assignees: ['Ana Uno'], assigneeIds: [1], kpiMin: 120 },
  { kind: 'departures', assignees: ['Ana Uno', 'Bea Dos'], assigneeIds: [1, 2], kpiMin: 180 },
  { kind: 'departures', assignees: ['Ana Tres'], assigneeIds: [3], kpiMin: 60 },
  { kind: 'strips', assignees: ['Ana Uno'], assigneeIds: [1], kpiMin: 90 },
  { kind: 'inspections', assignees: ['Ana Uno'], assigneeIds: [1] },
  { kind: 'departures', assignees: ['Cy Old'], kpiMin: null },
]
eq('lead budget = 120 + 180/2', L.budgetMin(tasks, 'Ana Uno', 1), 210)
eq('helper budget = 180/2', L.budgetMin(tasks, 'Bea Dos', 2), 90)
eq('other Ana by id', L.budgetMin(tasks, 'Ana Tres', 3), 60)
eq('no ids on the row: by name, 2 h default', L.budgetMin(tasks, 'Cy Old', null), 120)
eq('id wins over the name', L.budgetMin(tasks, 'Ana Uno', 3), 60)

// Hours line
const h = L.laneHours(true, 210, 240, true)
eq('kpi parts', h.parts, ['Budget 3.5 h', '4 h clocked'])
eq('over budget', h.word, { text: '+0.5 h over budget', over: true })
eq('left', L.laneHours(true, 240, 120, true).word, { text: '2 h left', over: false })
eq('not on kpi: clocked only', L.laneHours(false, 210, 60, true), { parts: ['1 h clocked'], word: null })
eq('not clocked in', L.laneHours(true, 120, null, true).parts, ['Budget 2 h', 'not clocked in'])
eq('homebase loading, no cleans', L.laneHours(true, 0, null, false).parts, ['clocked: loading'])

// Who gets a lane
const info = { 'Ana Uno': { area: 'Miami' }, 'Bea Dos': { area: 'Broward' }, 'Cy Old': { area: null } }
eq('all markets = everyone on shift', L.laneNames(['Ana Uno', 'Bea Dos', 'Cy Old'], [], info, null).sort(), ['Ana Uno', 'Bea Dos', 'Cy Old'])
eq('Miami: area match, 0 tasks still a lane', L.laneNames(['Ana Uno', 'Bea Dos', 'Cy Old'], [], info, ['Miami']), ['Ana Uno'])
eq('holding work earns a lane', L.laneNames(['Ana Uno', 'Bea Dos'], ['Cy Old'], info, ['Miami']).sort(), ['Ana Uno', 'Cy Old'])
const g = L.groupLanes([{ p: 'Zed', group: 'hk' }, { p: 'Abe', group: 'hk' }, { p: 'Max', group: 'maint' }])
eq('groups in order, by name, empty left out', g.map(x => [x.k, x.rows.map(r => r.p)]), [['hk', ['Abe', 'Zed']], ['maint', ['Max']]])

// Push log keeps the reasons (capped)
const fails = Array.from({ length: 25 }, (_, i) => ({ taskId: String(i), name: 'Unit ' + i, reason: 'Breezeway said no (status 500).' }))
const log = S.logPush([], { at: '2026-12-22T19:00:00Z', by: 'a@b.c', market: 'All', tried: 30, pushed: 5, failed: 25, fails })
eq('fails kept, capped at 20', log[0].fails.length, 20)
eq('reason kept', log[0].fails[0].reason, 'Breezeway said no (status 500).')
const log2 = S.logPush(log, { at: '2026-12-22T19:05:00Z', by: 'a@b.c', market: 'All', tried: 1, pushed: 1, failed: 0 })
ok('clean push has no fails', !log2[0].fails && log2.length === 2)

console.log(`ops-lanes: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
