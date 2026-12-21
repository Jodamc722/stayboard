// node --experimental-strip-types lib/__tests__/task-guard.test.mjs
import { judgeTask, judgeFacts, factsOf, GUARD_RULES, guardTypeOf, guardSummary, guardDetail, dayState, resolveGuardType, isOutsideGuesty, judgeOutsideGuesty } from '../task-guard-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const D = '2026-12-18'
const inHouse = [{ checkIn: '2026-12-16', checkOut: '2026-12-20' }]
const out = [{ checkIn: '2026-12-15', checkOut: D }]
const arr = [{ checkIn: D, checkOut: '2026-12-22' }]
const turn = out.concat(arr)
const lv = (t, s) => judgeTask(t, D, s).level
const F = (st, o = {}) => factsOf(D, st, o)
const J = (t, st, o) => judgeFacts(t, F(st, o))
const Y = '2026-12-17'
const leftY = [{ checkIn: '2026-12-14', checkOut: Y }]
const depOpen = [{ name: 'Departure Clean', date: D, done: false, department: 'housekeeping' }]
const depDone = [{ name: 'Departure Clean', date: D, done: true, department: 'housekeeping' }]
// STRIP
ok('strip: ok on checkout day (after checkout)', J('strip', out, { tasks: depOpen }).level === 'ok')
ok('strip: carry-over from yesterday ok', J('strip', leftY, { tasks: [] }).level === 'ok' && /carry-over/.test(J('strip', leftY, { tasks: [] }).reason))
ok('strip: no carry-over once yesterday was done', J('strip', leftY, { tasks: [{ name: 'Departure Clean', date: Y, done: true }] }).level === 'block')
ok('strip: turn day is a check', J('strip', turn, { tasks: depOpen }).level === 'warn')
ok('strip: guest in house skipped', J('strip', inHouse, { tasks: [] }).level === 'block')
ok('strip: vacant, no departure skipped', J('strip', [], { tasks: [] }).level === 'block')
// DEPARTURE
ok('departure: checkout today ok', J('departure', out, { tasks: [] }).level === 'ok')
ok('departure: carry-over ok', J('departure', leftY, { tasks: [] }).level === 'ok')
ok('departure: no checkout skipped', J('departure', inHouse, { tasks: [] }).level === 'block' && J('departure', [], { tasks: [] }).level === 'block')
// STAYOVER
ok('stayover: in house, staying ok', lv('stayover', inHouse) === 'ok')
ok('stayover: checkout day skipped', lv('stayover', out) === 'block')
ok('stayover: vacant skipped', lv('stayover', []) === 'block' && lv('stayover', arr) === 'block')
// UNIT CHECK
ok('unit check: vacant all day ok', J('unit_check', [], { tasks: [] }).level === 'ok')
ok('unit check: after a finished departure clean ok', J('unit_check', out, { tasks: depDone }).level === 'ok')
ok('unit check: departure clean not done = check', J('unit_check', out, { tasks: depOpen }).level === 'warn')
ok('unit check: arrival or in house skipped', J('unit_check', arr, { tasks: [] }).level === 'block' && J('unit_check', inHouse, { tasks: [] }).level === 'block')
ok('unit check: owner block skipped', J('unit_check', [], { tasks: [], ownerBlock: true }).level === 'block')
// DEEP CLEAN
ok('deep clean: vacant with empty nights ok', J('deep_clean', [{ checkIn: '2026-12-21', checkOut: '2026-12-25' }], { tasks: [] }).level === 'ok')
ok('deep clean: arrival today skipped', J('deep_clean', arr, { tasks: [] }).level === 'block')
ok('deep clean: in house skipped', J('deep_clean', inHouse, { tasks: [] }).level === 'block')
ok('deep clean: checkout with 0 empty nights skipped', J('deep_clean', turn, { tasks: [] }).level === 'block')
ok('deep clean: checkout then empty night = check', J('deep_clean', out, { tasks: [] }).level === 'warn')
// INSPECTION
ok('inspection: vacant ok', J('inspection', [], { tasks: [] }).level === 'ok')
ok('inspection: occupied = CCS check', J('inspection', inHouse, { tasks: [] }).level === 'warn' && /CCS/.test(J('inspection', inHouse, { tasks: [] }).reason))
ok('inspection: after departure clean ok', J('inspection', out, { tasks: depDone }).level === 'ok')
ok('inspection: turn day check', J('inspection', turn, { tasks: depOpen }).level === 'warn')
// HK AUDIT
ok('hk audit: clean finished today ok', J('hk_audit', out, { tasks: depDone }).level === 'ok')
ok('hk audit: clean still open = check', J('hk_audit', out, { tasks: depOpen }).level === 'warn')
ok('hk audit: no clean today skipped', J('hk_audit', [], { tasks: [] }).level === 'block')
// PM
ok('pm: vacant ok', J('pm_vacant', [], { tasks: [] }).level === 'ok')
ok('pm: in house skipped', J('pm_vacant', inHouse, { tasks: [] }).level === 'block')
ok('pm: owner block skipped', J('pm_vacant', [], { tasks: [], ownerBlock: true }).level === 'block')
// ONBOARDING
ok('onboarding: not live ok', J('onboarding', [], { tasks: [], live: false }).level === 'ok')
ok('onboarding: live skipped', J('onboarding', [], { tasks: [], live: true }).level === 'block')
ok('onboarding: unknown = check', J('onboarding', [], { tasks: [] }).level === 'warn')
// OTHER
ok('other: to check, never blocked', lv('other', inHouse) === 'warn')
ok('unit check named', guardTypeOf('Unit check') === 'unit_check')
ok('rule table covers every type', GUARD_RULES.length === 11)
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
ok('Cloudbeds: strip blocked, inspection check, other check', judgeOutsideGuesty('strip').level === 'block' && judgeOutsideGuesty('inspection').level === 'warn' && judgeOutsideGuesty('other').level === 'warn')
console.log(`task-guard: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
{
  const { guardTypeOf: g2, judgeFacts: j2 } = await import('../task-guard-rules.ts')
  const base = { inHouse: false, arriving: false, departing: false, ownerBlock: false, gapNights: 3, depClean: 'none', carryOver: false, cleanToday: false, cleanDoneToday: false, live: true }
  if (g2('Maintenance') !== 'maintenance' || g2('Fix AC') !== 'other') throw new Error('maintenance type')
  if (j2('maintenance', base).level !== 'ok') throw new Error('maint vacant ok')
  if (j2('maintenance', { ...base, inHouse: true }).level !== 'warn' || !/permission to enter/.test(j2('maintenance', { ...base, inHouse: true }).reason)) throw new Error('maint in house = PTE check')
  if (j2('maintenance', { ...base, departing: true }).level !== 'warn') throw new Error('maint checkout day = check')
  if (judgeOutsideGuesty('maintenance').level !== 'warn') throw new Error('maint at Cloudbeds = warn')
  console.log('task-guard maintenance: 5 pass')
}
