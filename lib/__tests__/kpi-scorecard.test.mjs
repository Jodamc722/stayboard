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

// Eric's index colours (Dec 17 update): lower is better, ≤0.90 green, ≥1.10 red.
eq('index tones', [0.8, 0.9, 0.95, 1.0, 1.09, 1.1, 1.3, null].map(R.indexTone), ['good', 'good', null, null, null, 'bad', 'bad', null])
eq('no-task bands', [0.1, 0.2, 0.25, 0.3, 0.45, null].map(R.noTaskTone), ['good', 'good', 'mid', 'mid', 'bad', null])

// Supervisors + team KPIs (the doc as the sync lands it).
const hk2 = [
  { name: 'Ana Lopez', region: 'MIAMI', ranked: true, cleans: 40, score: 60, minutesPerClean: 100, noTaskShare: 0.4, untimedShare: 0.1, efficiency: 0.85, vsBudget: 1.2, points: P(60, 60, 60, 60, 60, 60) },
  { name: 'Bea Cruz', region: 'MIAMI', ranked: true, cleans: 10, score: 80, minutesPerClean: 150, noTaskShare: 0.2, untimedShare: 0, efficiency: 1.0, vsBudget: 0.9, points: P(80, 80, 80, 80, 80, 80) },
  { name: 'Agency Crew', region: 'MIAMI', ranked: true, shared: true, cleans: 90, score: 10 },
  { name: 'Eva Gil', region: 'PALMBEACH', ranked: true, cleans: 20, score: 50, minutesPerClean: 120, noTaskShare: 0.5, untimedShare: 0.2 },
  { name: 'Cleo New', region: 'PALMBEACH', ranked: false, cleans: 3, score: 90 },
]
const sups = [{ name: 'Sam Boss', region: 'MIAMI', score: 65.6, teamScore: 64.7, bonus: 0.9, ownPerWeek: 0.9, parts: { budget: 50, norm: 60, reviews: 70, noTask: 40, timer: 30, turns: 95 } }]
const doc2 = R.scorecardOf({ from: '2026-11-15', to: '2026-12-16', housekeepers: JSON.stringify(hk2), supervisors: JSON.stringify(sups),
  meta: JSON.stringify({ minCleans: 10, team: { score: 55.4, minutesPerClean: 126.7, noTaskShare: 0.455, untimedShare: 0.156 }, teamPoints: { budget: 63, norm: 62, reviews: 59, noTask: 39, timer: 22, turns: 96 } }) })
eq('supervisors parsed', doc2.supervisors.map(s => [s.name, s.score, s.teamScore, s.points.turns]), [['Sam Boss', 65.6, 64.7, 95]])
eq('old docs have no supervisors', doc.supervisors, [])
const all = R.marketKpis(doc2, 'All')
eq('All = Eric team line', [all.score, all.minutesPerClean, all.noTaskShare, all.untimedShare, all.points.timer, all.supervisor], [55.4, 126.7, 0.455, 0.156, 22, null])
const miaK = R.marketKpis(doc2, 'Miami')
eq('Miami score = supervisor team score', [miaK.score, miaK.supervisor.name, miaK.supervisor.grade, miaK.points.turns], [64.7, 'Sam Boss', 65.6, 95])
eq('Miami minutes clean-weighted, shared login out', [miaK.minutesPerClean, miaK.cleaners, miaK.cleans], [110, 2, 50])
const pb = R.marketKpis(doc2, 'North')
eq('Palm Beach (North): no supervisor, ranked only', [pb.market, pb.score, pb.supervisor, pb.cleaners], ['Palm Beach', 50, null, 1])
eq('no doc', R.marketKpis(null, 'Miami'), null)
const ppl = R.peopleOf(doc2, 'All')
eq('people: no shared login, score order, ranks by market', ppl.map(p => [p.name, p.score, p.rank, p.market]), [['Cleo New', 90, null, 'Palm Beach'], ['Bea Cruz', 80, 1, 'Miami'], ['Ana Lopez', 60, 2, 'Miami'], ['Eva Gil', 50, 1, 'Palm Beach']])
eq('people carry the indexes', R.peopleOf(doc2, 'Miami').map(p => [p.vsNorm, p.vsBudget]), [[1.0, 0.9], [0.85, 1.2]])

console.log(`kpi scorecard: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
