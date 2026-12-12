// node lib/__tests__/api-key-scope.test.mjs
// KEY SCOPE AND RATE (Security, 2026-12-09, before Eric's app gets a key).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const S = await import('../api-key-scope.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }

ok('unknown features are dropped, repeats too', JSON.stringify(S.cleanFeatures(['schedule', 'nope', 'schedule', 'money'])) === '["schedule","money"]')
ok('not a list means no list', S.cleanFeatures(null) === null && S.cleanFeatures('schedule') === null)
ok('an empty list stays empty (reads nothing)', Array.isArray(S.cleanFeatures([])) && S.cleanFeatures([]).length === 0)

ok('no list: every feed (the original rule)', S.scopeAllows(null, 'reservations') && S.scopeAllows(undefined, 'reviews'))
ok('a list: only its feeds', S.scopeAllows(['schedule'], 'schedule') && !S.scopeAllows(['schedule'], 'reservations'))
ok('an empty list reads nothing but me', !S.scopeAllows([], 'listings') && S.scopeAllows([], 'me'))
ok('boards must be named on the key, even a key with no list', !S.scopeAllows(null, 'boards') && !S.scopeAllows(['schedule'], 'boards') && S.scopeAllows(['boards'], 'boards'))
ok('me is always answerable', S.scopeAllows(['schedule'], 'me'))
ok('every v1 feature is a known scope', ['listings', 'reservations', 'glitches', 'schedule', 'welcome-calls', 'reviews', 'projects'].every(f => S.KEY_FEATURES.some(k => k.key === f)))

ok('dollars: owner without dollar access never gets them', !S.scopeMoney(null, false) && !S.scopeMoney(['money'], false))
ok('dollars: no list keeps the owner\'s right', S.scopeMoney(null, true))
ok('dollars: a list needs money on it', !S.scopeMoney(['reservations'], true) && S.scopeMoney(['reservations', 'money'], true))

const t0 = 1_000_000
let allowed = 0
for (let i = 0; i < 60; i++) if (S.rateHit('k1', t0 + i * 100) === 0) allowed++
ok('60 calls in a minute go through', allowed === 60)
const wait = S.rateHit('k1', t0 + 6_100)
ok('the 61st is refused with a wait', wait > 0 && wait <= 60)
ok('another key is counted on its own', S.rateHit('k2', t0 + 6_100) === 0)
ok('a minute after the first call, room again', S.rateHit('k1', t0 + 60_050) === 0)

console.log(`api-key-scope: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
