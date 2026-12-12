// node lib/__tests__/saver-search.test.mjs — board search rules (screensaver v2 PR B). Fake names only.
const R = await import('../saver-search.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }

ok('query too short', R.normQ('a') === null && R.normQ('') === null && R.normQ(null) === null)
ok('query cleaned', R.normQ('  Álpha  <Tower>! ') === 'alpha tower', R.normQ('  Álpha  <Tower>! '))
ok('query capped', R.normQ('x'.repeat(99)).length === 40)
ok('unit slash kept', R.normQ('1418/1') === '1418/1')
ok('exact = 3', R.matchScore('alpha tower', 'Alpha Tower') === 3)
ok('word start = 2', R.matchScore('alp', 'Alpha Tower') === 2 && R.matchScore('alpha 50', 'Alpha Tower 502') === 2)
ok('contains = 1', R.matchScore('pha', 'Alpha') === 1)
ok('every word must hit', R.matchScore('alpha bravo', 'Alpha Tower') === 0)
ok('accents fold', R.matchScore('jose', 'José Delta') === 2)
const items = [
  { kind: 'unit', key: 'u1', label: 'Alpha 502' }, { kind: 'person', key: 'p1', label: 'Alpha Echo' },
  { kind: 'building', key: 'Alpha', label: 'Alpha' }, { kind: 'person', key: 'p2', label: 'Bravo Foxtrot' },
  { kind: 'person', key: 'p3', label: 'alpha echo' },
]
const h = R.rankHits('alpha', items)
ok('exact building first, then people, then units', h.map(x => x.kind).join() === 'building,person,unit', h.map(x => x.kind).join())
ok('duplicate people collapse', h.filter(x => x.kind === 'person').length === 1)
ok('max hits', R.rankHits('a', Array.from({ length: 20 }, (_, i) => ({ kind: 'unit', key: 'u' + i, label: 'Alpha ' + i })), 5).length === 5)
ok('no hit', R.rankHits('zulu', items).length === 0)
ok('building word', R.buildingOf('Alpha Tower') === 'Alpha' && R.buildingOf(null) === '')
ok('same person exact', R.samePerson('Alpha Echo', 'alpha echo'))
ok('same person first+last', R.samePerson('Alpha B. Echo', 'Alpha Echo'))
ok('different last name', !R.samePerson('Alpha Echo', 'Alpha Golf'))
ok('first name alone never matches', !R.samePerson('Alpha', 'Alpha Echo'))
ok('task states', R.taskState({ finished_at: 'x' }) === 'done' && R.taskState({ started_at: 'x' }) === 'running' && R.taskState({ status: 'created' }) === 'open' && R.taskState({ status: 'In Progress' }) === 'running')
ok('working when a task runs', R.personStatus([{ state: 'running' }], { open: true }) === 'working')
ok('clocked in, nothing running', R.personStatus([{ state: 'open' }], { open: true }) === 'clocked in')
ok('clocked out = done', R.personStatus([], { open: false, clockOut: 'x' }) === 'done')
ok('all tasks done, no punch = done', R.personStatus([{ state: 'done' }], null) === 'done')
ok('nothing = not in', R.personStatus([{ state: 'open' }], null) === 'not in')

console.log('saver-search: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
