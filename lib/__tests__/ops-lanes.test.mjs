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

// Overlay of staged changes
const base = [
  { id: '1', kind: 'departures', listingId: 'L1', assignees: ['Ana Uno'], assigneeIds: [1], done: false },
  { id: '2', kind: 'maintenance', listingId: 'L2', assignees: [], assigneeIds: [], done: false },
  { id: '3', kind: 'inspections', listingId: 'L3', assignees: ['Bea Dos'], assigneeIds: [2], done: false },
  { id: '4', kind: 'other', listingId: 'L4', assignees: ['Bea Dos'], assigneeIds: [2], done: true },
  { id: '5', kind: 'departures', listingId: 'L5', assignees: [], assigneeIds: [], done: false },
]
const names = { 1: 'Ana Uno', 2: 'Bea Dos', 3: 'Ana Tres' }
const st = { moves: [{ taskId: '1', ids: [3, 2], date: '2026-12-22', time: '', cancel: false }, { taskId: '2', ids: [], date: '2026-12-22', time: '', cancel: true }, { taskId: '3', ids: [2], date: '2026-12-23', time: '', cancel: false }, { taskId: '4', ids: [1], date: '2026-12-22', time: '', cancel: false }],
  deps: [{ listingId: 'L5', date: '2026-12-22', ids: [1] }, { listingId: 'L1', date: '2026-12-23', ids: [2] }],
  creates: [{ key: 'c1', listingId: 'L9', unit: 'Unit 9', name: 'Unit check', department: 'inspection', date: '2026-12-22', assigneeId: 2 }, { key: 'c2', listingId: 'L9', unit: 'Unit 9', name: 'Later', department: 'maintenance', date: '2026-12-24', assigneeId: null }] }
const v = L.applyStaged(base, st, '2026-12-22', id => names[id] || null, c => ({ id: 'new:' + c.key, kind: 'inspections', listingId: c.listingId, assignees: c.assigneeId ? [names[c.assigneeId]] : [], assigneeIds: c.assigneeId ? [c.assigneeId] : [], done: false }))
const by = id => v.find(x => x.id === id)
eq('move: new people, lead first', by('1').assignees, ['Ana Tres', 'Bea Dos'])
eq('move marked', by('1').pending, 'move')
eq('cancel stays, marked', [by('2').pending, by('2').assignees], ['cancel', []])
ok('moved to another day leaves this day', !by('3'))
eq('done is never changed', [by('4').assignees, by('4').pending], [['Bea Dos'], undefined])
eq('staged departure pick applies', [by('5').assignees, by('5').pending], [['Ana Uno'], 'move'])
eq('staged create joins (this day only)', [by('new:c1')?.pending, by('new:c2')], ['new', undefined])
eq('nothing staged = same tasks', L.applyStaged(base, null, '2026-12-22', () => null, () => null), base)

// Staged cancels: owner only on Push, never a move, undo takes it back
const mirror = { date: '2026-12-22', ids: [2], time: '' }
let store = S.stageChange({}, { taskId: '7', listingId: 'L7', name: 'Fix', kind: 'maintenance', market: 'Miami', mirror, after: { ...mirror, ids: [1] }, names: [], by: 'a', at: '2026-12-22T18:00:00Z' }).store
store = S.stageCancel(store, { taskId: '8', listingId: 'L8', name: 'Fix 2', kind: 'maintenance', market: 'Miami', mirror, by: 'a', at: '2026-12-22T18:01:00Z' })
eq('team push skips cancels', S.pushBatch(store, 'Miami').map(e => e.taskId), ['7'])
eq('owner push takes cancels', S.pushBatch(store, 'Miami', null, true).map(e => e.taskId), ['7', '8'])
eq('cancel survives a read back', S.readStaged(JSON.parse(JSON.stringify(store)))['8'].op, 'cancel')
eq('cancel has no patch', S.patchOf(store['8']), {})
store = S.stageCancel(store, { taskId: '7', listingId: 'L7', name: 'Fix', kind: 'maintenance', market: 'Miami', mirror, by: 'a', at: '2026-12-22T18:02:00Z' })
eq('cancel replaces a staged move', [store['7'].op, store['7'].after.ids], ['cancel', [2]])
const u = S.unstageCancel(store, '8')
ok('undo before push removes the cancel', u.removed && !u.store['8'])
const s2 = S.stageChange(store, { taskId: '7', listingId: 'L7', name: 'Fix', kind: 'maintenance', market: 'Miami', mirror, after: { ...mirror, ids: [3] }, names: [], by: 'a', at: '2026-12-22T18:03:00Z' }).store
ok('a move after a cancel replaces it', s2['7'].op === undefined && s2['7'].after.ids[0] === 3)
ok('unstageCancel leaves a move alone', !S.unstageCancel(s2, '7').removed)
eq('departure kinds refused', S.CANCEL_REFUSED_KINDS, ['departures', 'strips'])

// Board-cancelled list (only these reopen), 14 days
const now = Date.parse('2026-12-22T19:00:00Z')
const cm = S.recordCancelled({ '1': { by: 'a', at: '2026-12-01T00:00:00Z' }, '2': { by: 'a', at: '2026-12-20T00:00:00Z' }, 'x': { by: 'a', at: '2026-12-21T00:00:00Z' } }, ['3'], 'o', '2026-12-22T19:00:00Z', now)
eq('old dropped, bad id dropped, new kept', Object.keys(cm).sort(), ['2', '3'])

// A team move over the owner's staged cancel replaces it, and the owner's board is told (Vic 589)
{
  const mir = { date: '2026-12-22', ids: [5], time: '' }
  let store = S.stageCancel({}, { taskId: '77', listingId: 'L1', name: 'Fake task', kind: 'other', market: 'Miami', mirror: mir, by: 'owner@x', at: '2026-12-22T10:00:00Z' })
  const r = S.stageChange(store, { taskId: '77', listingId: 'L1', name: 'Fake task', kind: 'other', market: 'Miami', mirror: mir, after: { date: '2026-12-22', ids: [9], time: '' }, names: ['Testa'], by: 'head@x', at: '2026-12-22T10:05:00Z' })
  eq('move replaces cancel', [r.staged, r.store['77'].op, r.store['77'].replacedCancel], [true, undefined, true])
  eq('flag survives a read', S.readStaged(JSON.parse(JSON.stringify(r.store)))['77'].replacedCancel, true)
  const again = S.stageCancel(r.store, { taskId: '77', listingId: 'L1', name: 'Fake task', kind: 'other', market: 'Miami', mirror: mir, by: 'owner@x', at: '2026-12-22T10:10:00Z' })
  eq('owner cancels again: flag gone', again['77'].replacedCancel, undefined)
  const plain = S.stageChange({}, { taskId: '78', listingId: 'L1', name: 'Fake', kind: 'other', market: 'Miami', mirror: mir, after: { date: '2026-12-22', ids: [9], time: '' }, names: [], by: 'h', at: 'x' })
  eq('plain move: no flag', plain.store['78'].replacedCancel, undefined)
  const t = [{ id: '77', name: 'x', kind: 'other', unit: 'U', building: '', listingId: 'L1', assignees: ['A'], assigneeIds: [5], done: false, started: false }]
  const v = L.applyStaged(t, { moves: [{ taskId: '77', ids: [9], date: '2026-12-22', time: '', cancel: false, replaced: true }], deps: [], creates: [] }, '2026-12-22', () => 'Testa', () => null)
  eq('board marks it', [v[0].pending, v[0].replaced], ['move', true])
}

console.log(`ops-lanes: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
