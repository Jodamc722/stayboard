// node --experimental-strip-types lib/__tests__/task-guard.test.mjs
import { judgeTask, guardTypeOf, guardSummary, guardDetail, dayState, resolveGuardType, isOutsideGuesty, judgeOutsideGuesty } from '../task-guard-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const D = '2026-12-18'
const inHouse = [{ checkIn: '2026-12-16', checkOut: '2026-12-20' }]
const out = [{ checkIn: '2026-12-15', checkOut: D }]
const arr = [{ checkIn: D, checkOut: '2026-12-22' }]
const turn = out.concat(arr)
const lv = (t, s) => judgeTask(t, D, s).level
for (const t of ['strip', 'deep_clean', 'hk_audit', 'pm_vacant']) {
  ok(t + ': blocked with guest in house', lv(t, inHouse) === 'block')
  ok(t + ': warn on turn day', lv(t, turn) === 'warn' && /turn day/.test(judgeTask(t, D, turn).reason))
  ok(t + ': warn on departure day', lv(t, out) === 'warn')
  ok(t + ': ok when vacant', lv(t, []) === 'ok')
}
ok('stayover: ok with guest in house', lv('stayover', inHouse) === 'ok')
ok('stayover: blocked when empty', lv('stayover', []) === 'block')
ok('stayover: blocked on departure day', lv('stayover', out) === 'block' && /departure/.test(judgeTask('stayover', D, out).reason))
ok('stayover: blocked on arrival only', lv('stayover', arr) === 'block')
ok('departure: ok on checkout', lv('departure', out) === 'ok')
ok('departure: blocked otherwise', lv('departure', inHouse) === 'block' && lv('departure', []) === 'block')
ok('inspection: warn when occupied, CCS', lv('inspection', inHouse) === 'warn' && /CCS/.test(judgeTask('inspection', D, inHouse).reason))
ok('inspection: ok vacant', lv('inspection', []) === 'ok')
ok('onboarding: blocked with any booking that day', lv('onboarding', arr) === 'block' && lv('onboarding', out) === 'block' && lv('onboarding', inHouse) === 'block')
ok('onboarding: ok when no booking', lv('onboarding', []) === 'ok')
ok('other: never blocked', lv('other', inHouse) === 'ok')
ok('dayState: checkout morning is not in house', dayState(D, out).inHouse === false && dayState(D, out).departing)
ok('types from names', guardTypeOf('Strip unit') === 'strip' && guardTypeOf('HK audit') === 'hk_audit' && guardTypeOf('Onboarding clean') === 'onboarding' && guardTypeOf('Inspection') === 'inspection' && guardTypeOf('Stayover clean') === 'stayover' && guardTypeOf('Fix sink') === 'other' && guardTypeOf('Audit HK Checklist') === 'hk_audit' && guardTypeOf('Preventative Maintenance Task') === 'pm_vacant')
const sum = guardSummary([{ unit: 'Eden 1101', v: { level: 'block', reason: 'guest in house' } }, { unit: 'Eden 1102', v: { level: 'block', reason: 'guest in house' } }, { unit: 'Arya 906', v: { level: 'warn', reason: 'turn day: x' } }, { unit: 'Arya 101', v: { level: 'ok', reason: '' } }])
ok('summary: three counts that add up', sum === '1 ready · 1 to check · 2 skipped', sum)
const det = guardDetail([{ unit: 'Eden 1101', v: { level: 'block', reason: 'guest in house' } }, { unit: 'Arya 906', v: { level: 'warn', reason: 'turn day: x' } }])
ok('detail names the units', det.join('|') === 'To check: turn day (Arya 906)|Skipped: guest in house (Eden 1101)', det)
ok('preset feeds the type when the name is vague', resolveGuardType('Prep unit', { id: 'strip', name: 'Strip unit' }) === 'strip')
ok('name wins over preset', resolveGuardType('Inspection', { id: 'strip' }) === 'inspection')
ok('no preset, vague name stays other', resolveGuardType('Prep unit', null) === 'other')
ok('Cloudbeds building matched', isOutsideGuesty('Botanica 6108', '', ['Botanica', 'Garden']) && !isOutsideGuesty('Arya', 'Arya 906', ['Botanica']))
ok('Cloudbeds: strip blocked, inspection check, other ok', judgeOutsideGuesty('strip').level === 'block' && judgeOutsideGuesty('inspection').level === 'warn' && judgeOutsideGuesty('other').level === 'ok')
console.log(`task-guard: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
