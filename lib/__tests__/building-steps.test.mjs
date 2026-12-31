// node lib/__tests__/building-steps.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const S = await import('../building-steps.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))
// Every building, name and address here is made up.
let i = 0
const rule = (category, o = {}) => ({ id: 'r' + ++i, building: 'Test Bldg', category, rule: 'Rule ' + category, todo: 'Do ' + category, applies_to: 'team', onboarding: true, sort: 10, status: 'confirmed', source: null, source_link: null, learned_on: null, send_to: null, attach: null, lead_days: null, ...o })
const prof = (o = {}) => ({ building: 'Test Bldg', city: 'Testville', own_licenses: false, email_to: 'office@test.example', email_cc: null, greeting: null, subject: null, ...o })
const rows = [rule('listing'), rule('guests'), rule('insurance', { attach: 'Insurance certificate' }), rule('approval', { attach: 'Signed agreement; Form A', send_to: 'The office', lead_days: 10 }), rule('parking', { onboarding: false })]
const city = [rule('licenses', { building: 'Testville (city)', attach: 'City form' }), rule('licenses', { building: 'Testville (city)', onboarding: false })]
{ const { steps, ask } = S.buildSteps(rows, city, prof())
  eq('order: ask, papers, approval, guests, listing', steps.map(s => s.stage), ['ask', 'license', 'insure', 'approve', 'guests', 'list'])
  eq('numbered straight through', steps.map(s => s.n), [1, 2, 3, 4, 5, 6])
  eq('one step for all the questions', steps.filter(s => s.id === S.ASK_ID).length, 1)
  ok('a known email, a city license and an answered rule are not asked', !ask.some(a => /licens|email of|parking|approve us/.test(a)) && ask.some(a => /fees/.test(a)))
  const m = S.firstMail('Test 101', prof({ subject: 'New unit {home}', email_cc: 'desk@test.example' }), steps, ask, ['Boss@test.example', 'office@test.example', 'boss@test.example'])
  eq('papers for the building only, not the city', m.attach, ['Insurance certificate', 'Signed agreement', 'Form A'])
  eq('nobody twice, and never To and Cc', [m.to, m.cc], [['office@test.example'], ['desk@test.example', 'Boss@test.example']])
  ok('subject and body', m.subject === 'New unit Test 101' && m.body.includes('- Form A') && m.body.includes('Could you please tell us'))
  ok('Gmail link holds it all', S.gmailLink(m).startsWith('https://mail.google.com/mail/?view=cm') && S.gmailLink(m).includes(encodeURIComponent('office@test.example'))) }
eq('own licenses: the city is not added twice', S.buildSteps([rule('licenses')], city, prof({ own_licenses: true })).steps.filter(s => s.stage === 'license').length, 1)
eq('own licenses kept beside the city ones when not covered', S.buildSteps([rule('licenses')], city, prof()).steps.filter(s => s.stage === 'license').length, 2)
{ const h = S.buildSteps([rule('house', { onboarding: false })], city, prof()); eq('a house asks nobody, keeps its city license', [h.ask.length, h.steps.map(s => s.stage)], [0, ['license']]) }
ok('seen but not confirmed is its own step, not a question too', (() => { const x = S.buildSteps([rule('fees', { status: 'to_confirm' })], [], null); return x.steps.some(s => s.to_confirm) && !x.ask.some(a => /fees/.test(a)) })())
eq('a new building is one step: ask', S.buildSteps([], [], null).steps.map(s => s.id), [S.ASK_ID])
ok('every question can be said to the building', S.buildSteps([], [], null).ask.every(a => S.askedOf(a)))
eq('due before the live date', S.dueFor(10, '2030-02-05', '2030-01-01'), '2030-01-26')
eq('never due before today', S.dueFor(10, '2030-01-05', '2030-01-01'), '2030-01-01')
eq('no lead or no live date, no due date', [S.dueFor(null, '2030-01-05', '2030-01-01'), S.dueFor(3, '', '2030-01-01')], [null, null])
ok('certificate for the whole building or this home only', S.isForHome('', 'Test 101') && S.isForHome('Test Tower Unit 101', 'Test 101') && !S.isForHome('Test 102', 'Test 101'))
eq('city or county rules', [S.cityKey({ city: 'Testville' }), S.cityKey({ city: 'Test County' }), S.cityKey(null)], ['Testville (city)', 'Test County (county)', null])
ok('bad email refused', !S.cleanProfile({ building: 'X', email_to: 'nope' }).ok)
eq('emails tidied', S.cleanProfile({ building: 'X', email_to: 'a@b.com; c@d.com' }).row.email_to, 'a@b.com, c@d.com')
console.log(`building-steps: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
