// node --experimental-strip-types lib/__tests__/one-page-upkeep.test.mjs
import { upkeepMarket, upkeepTiles, upkeepList, hubInMarket, hubCard, countAge } from '../one-page-upkeep-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }

const P = (key, o = {}) => ({ key, label: key, units: 10, late: 0, soon: 0, ok: 10, booked: 0, none: 0, late90plus: 0, healthPct: 100, setup: null, mode: 'suggest', ...o })

ok('all -> all', upkeepMarket('All') === 'all')
ok('north stays North', upkeepMarket('North') === 'North')

let t = upkeepTiles([P('pm_audit', { healthPct: 72.4, late: 3, late90plus: 1 }), P('deep_clean', { healthPct: 50, late: 5 })])
ok('two tiles', t.length === 2 && t[0].key === 'pm' && t[1].key === 'deep')
ok('pm pct rounded', t[0].pct === 72 && t[0].late === 3 && t[0].late90plus === 1)
ok('tiles are draft', t.every(x => x.draft === true))
t = upkeepTiles([P('pm_audit', { mode: 'off' })])
ok('off program -> dash not 0%', t[0].pct === null && t[0].late === 0)
ok('missing program -> dash', t[1].pct === null)
ok('unset scope -> dash', upkeepTiles([P('pm_audit', { setup: 'scope' })])[0].pct === null)
ok('no units -> dash', upkeepTiles([P('pm_audit', { units: 0 })])[0].pct === null)

const l = upkeepList([P('a', { late: 1 }), P('b', { late: 4 }), P('c', { mode: 'off', late: 9 }), P('d', { late: 1, soon: 3 }), P('e', { setup: 'empty' })])
ok('list drops off/unset', l.map(x => x.key).join() === 'b,d,a', l.map(x => x.key))

ok('miami hub', hubInMarket('Miami', 'Miami') && !hubInMarket('Broward', 'Miami'))
ok('palm beach hub on North', hubInMarket('Palm Beach', 'North') && !hubInMarket('Broward', 'North'))
ok('broward hub on Broward', hubInMarket('Broward', 'Broward'))
ok('all shows all', hubInMarket('Palm Beach', 'All'))

const line = (name, o = {}) => ({ name, counted: 10, countedAt: '2026-12-15T14:00:00Z', lowAt: 4, par: 12, expected: 8, fast: false, ...o })
const c = hubCard({ id: 'h', name: 'Hub', market: 'Miami' }, [
  line('Towels', { expected: 2 }), line('Soap', { expected: 4 }), line('Cups', { expected: 9 }),
  line('Pods', { lowAt: null, expected: 0 }), line('Bags', { countedAt: null, expected: null, fast: true }),
  line('Wipes', { countedAt: '2026-12-16T10:00:00Z', expected: 0, lowAt: 3 }),
])
ok('low = at or under low mark', c.low.map(x => x.name).join() === 'Wipes,Towels,Soap', c.low)
ok('no low mark -> never low', !c.low.some(x => x.name === 'Pods'))
ok('uncounted fast mover', c.uncountedFast.join() === 'Bags')
ok('last count = newest', c.lastCount === '2026-12-16T10:00:00Z' && c.counted === 5 && c.items === 6)
ok('never counted hub', hubCard({ id: 'x', name: 'X', market: 'Miami' }, [line('A', { countedAt: null })]).lastCount === null)

ok('count age', countAge('2026-12-15T14:00:00Z', '2026-12-17').label === 'Counted Dec 15' && countAge('2026-12-15', '2026-12-17').days === 2)
ok('never', countAge(null, '2026-12-17').label === 'Never counted')

console.log(`one-page-upkeep: ${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
