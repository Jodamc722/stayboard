// node lib/__tests__/api-v1-range.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../api-v1-range.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const T = '2026-12-09'
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
ok('nothing = today', eq(R.dayRange({}, T), { from: T, to: T }))
ok('date = that day', eq(R.dayRange({ date: '2026-12-01' }, T), { from: '2026-12-01', to: '2026-12-01' }))
ok('a range', eq(R.dayRange({ from: '2026-11-01', to: '2026-11-30' }, T), { from: '2026-11-01', to: '2026-11-30' }))
ok('31 days is fine', !('error' in R.dayRange({ from: '2026-10-01', to: '2026-10-31' }, T)))
ok('32 days is refused', 'error' in R.dayRange({ from: '2026-10-01', to: '2026-11-01' }, T))
ok('backwards is refused', 'error' in R.dayRange({ from: '2026-11-05', to: '2026-11-01' }, T))
ok('from alone = that one day', eq(R.dayRange({ from: '2026-11-05' }, T), { from: '2026-11-05', to: '2026-11-05' }))
ok('junk falls back to today', eq(R.dayRange({ date: 'yesterday' }, T), { from: T, to: T }))
ok('kinds', R.taskKind('housekeeping', 'Departure Clean') === 'clean' && R.taskKind('maintenance', 'Fix AC') === 'maintenance' && R.taskKind('housekeeping', 'Post-clean inspection') === 'inspection' && R.taskKind('inspection', 'x') === 'inspection' && R.taskKind('', '') === 'other')
console.log(`api-v1-range: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
