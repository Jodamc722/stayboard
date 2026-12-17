// node --experimental-strip-types lib/__tests__/op-dismiss.test.mjs
import { applyOpDismiss, myOpDismissed } from '../one-page-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const at = '2026-12-17T21:00:00Z'
let s = applyOpDismiss(null, '2026-12-17', 'a@x', 'k1', { outcome: 'skipped', at }, '2026-12-10')
ok('hide stores who + outcome', s['2026-12-17']['a@x'].k1.outcome === 'skipped')
s = applyOpDismiss(s, '2026-12-17', 'b@x', 'k1', { outcome: 'done', at }, '2026-12-10')
ok('per person: a still skipped, b done', myOpDismissed(s, '2026-12-17', 'a@x').k1.outcome === 'skipped' && myOpDismissed(s, '2026-12-17', 'b@x').k1.outcome === 'done')
ok('someone else sees nothing', Object.keys(myOpDismissed(s, '2026-12-17', 'c@x')).length === 0)
ok('only that day', Object.keys(myOpDismissed(s, '2026-12-18', 'a@x')).length === 0)
s = applyOpDismiss(s, '2026-12-17', 'a@x', 'k1', null, '2026-12-10')
ok('bring back removes only mine', !myOpDismissed(s, '2026-12-17', 'a@x').k1 && myOpDismissed(s, '2026-12-17', 'b@x').k1)
s = applyOpDismiss({ '2026-12-01': { 'a@x': { old: { outcome: 'done', at } } }, junk: 1 }, '2026-12-17', 'a@x', 'k2', { outcome: 'done', at }, '2026-12-10')
ok('old days and junk pruned', !s['2026-12-01'] && !s.junk && s['2026-12-17'])
ok('garbage store is safe', Object.keys(myOpDismissed('nope', '2026-12-17', 'a@x')).length === 0)
console.log(`op-dismiss: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
