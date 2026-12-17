// node lib/__tests__/kpi-scorecard.test.mjs
// HOUSEKEEPER SCORECARD template rules (lib/kpi-scorecard.ts): reads Eric's DRR kpi-scorecard doc. Fake names.
const R = await import('../kpi-scorecard.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, a, b) => ok(name + ' ' + JSON.stringify(a), JSON.stringify(a) === JSON.stringify(b))

const P = (budget, norm, reviews, noTask, timer, turns) => ({ budget, norm, reviews, noTask, timer, turns })
const hk = [
  { name: 'Ana Lopez', region: 'MIAMI', ranked: true, shared: false, cleans: 40, score: 74.2, untimed: 2, points: P(68, 72, 80, 70, 60, 100) },
  { name: 'Bea Cruz Diaz', region: 'MIAMI', ranked: true, shared: false, cleans: 30, points: P(70, 70, 70, 70, 70, 70) },
  { name: 'Agency Crew', region: 'MIAMI', ranked: true, shared: true, cleans: 90, score: 99 },
  { name: 'Cleo Ruiz', region: 'MIAMI', ranked: false, shared: false, cleans: 4, score: 80 },
  { name: 'Dina Paz', region: 'BROWARD', ranked: true, shared: false, cleans: 50, score: 70 },
  { name: 'Eva Gil', region: 'PALMBEACH', ranked: true, shared: false, cleans: 20, score: 70 },
  { name: 'Fay Gil', region: 'PALMBEACH', ranked: true, shared: false, cleans: 10, score: 70 },
]
// What the sync lands: snake_cased keys, nested values as JSON strings.
const row = { version: '1', built_at: '2026-12-17T12:00:00Z', from: '2026-11-15', to: '2026-12-16', housekeepers: JSON.stringify(hk), meta: JSON.stringify({ weights: { budget: 20, norm: 20, reviews: 30, noTask: 15, timer: 10, turns: 5 }, minCleans: 10 }) }
const doc = R.scorecardOf(row)
ok('parses the landed row', doc && doc.housekeepers.length === 7)
eq('not a scorecard', [R.scorecardOf(null), R.scorecardOf({ rows: '[]' }), R.scorecardOf({ housekeepers: 'nope' })], [null, null, null])
ok('raw doc works too', R.scorecardOf({ housekeepers: hk, meta: {} }).housekeepers.length === 7)

eq('display names', ['Ana Lopez', 'Maria Fernanda Soto', 'Vilma M.', 'Solo', 'Ana de la Cruz'].map(R.displayName), ['Ana L.', 'Maria S.', 'Vilma M.', 'Solo', 'Ana C.'])
eq('regions', ['MIAMI', 'BROWARD', 'PALMBEACH', 'Palm Beach'].map(R.marketOfRegion), ['Miami', 'Broward', 'Palm Beach', 'Palm Beach'])
eq('score from doc rounds', R.scoreOf(hk[0]), 74)
eq('score from points', R.scoreOf(hk[1], doc.meta), 70)
eq('no points no score', R.scoreOf({ name: 'x', region: 'MIAMI' }), null)

const mia = R.leaderboard(doc, 'Miami')
eq('miami board: ranked, not shared, first + initial', mia.map(r => [r.rank, r.name, r.score]), [[1, 'Ana L.', 74], [2, 'Bea D.', 70]])
eq('palm beach ties share rank, more cleans first', R.leaderboard(doc, 'Palm Beach').map(r => [r.rank, r.name]), [[1, 'Eva G.'], [1, 'Fay G.']])
eq('North reads Palm Beach', R.leaderboard(doc, 'North').length, 2)
eq('no doc no board', R.leaderboard(null, 'Miami'), [])

const bars = R.partBars(hk[0], doc.meta)
eq('six bars in order', bars.map(b => b.part), ['budget', 'norm', 'reviews', 'noTask', 'timer', 'turns'])
eq('timer is a nudge, not red', bars[4].tone, 'nudge')
eq('tones', bars.map(b => b.tone), ['mid', 'good', 'good', 'good', 'nudge', 'good'])
eq('weights', bars.map(b => b.weight), [20, 20, 30, 15, 10, 5])

const me = R.ownCard(doc, 'ana lopez')
eq('own card', [me.name, me.market, me.score, me.rank, me.of, me.ranked], ['Ana L.', 'Miami', 74, 1, 2, true])
eq('own card nudge', me.nudge, 'Start your timer: 2 cleans without one')
eq('own card es nudge', R.ownCard(doc, 'Ana Lopez', 'es').nudge, 'Inicia tu temporizador: 2 limpiezas sin tiempo')
const cleo = R.ownCard(doc, 'Cleo Ruiz')
eq('not ranked yet', [cleo.rank, cleo.ranked, cleo.nudge], [null, false, '10 cleans to join the ranking'])
eq('shared login never ranks', R.ownCard(doc, 'Agency Crew').rank, null)
eq('unknown person', R.ownCard(doc, 'Nobody'), null)
eq('period', R.periodLabel(doc), 'Nov 15 – Dec 16')
eq('es dict', R.scT('es')('Top of the team'), 'Top del equipo')

console.log(`kpi scorecard: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
