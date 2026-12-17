// node --experimental-strip-types lib/__tests__/op-dismiss.test.mjs
import { applyOpDismiss, myOpDismissed, opDot, OP_DISMISS_CAP } from '../one-page-rules.ts'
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
let big = null
for (let i = 0; i < OP_DISMISS_CAP + 25; i++) big = applyOpDismiss(big, '2026-12-17', 'a@x', 'k' + i, { outcome: 'skipped', at: new Date(Date.UTC(2026, 11, 17, 0, 0, i)).toISOString() }, '2026-12-10')
const mineBig = myOpDismissed(big, '2026-12-17', 'a@x')
ok('capped per person per day', Object.keys(mineBig).length === OP_DISMISS_CAP, Object.keys(mineBig).length)
ok('cap drops the oldest, keeps the newest', !mineBig.k0 && mineBig['k' + (OP_DISMISS_CAP + 24)])
ok('unassigned clean is red', opDot('Cleans', 'amber') === 'red')
ok('guest waiting is red', opDot('Inbox', 'amber') === 'red')
ok('past-due glitch is navy', opDot('Glitches', 'rose') === 'navy')
ok('no dot stays none', opDot('Cleans', null) === null)
console.log(`op-dismiss: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
