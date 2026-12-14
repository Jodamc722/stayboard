// node lib/__tests__/billing-engineer.test.mjs
// THE BILLING ENGINEER (Jon, 2026-12-09): what bills, which finished tasks are missing their cost, who
// is asked and in which language, once a day, the weekly capture score, and where Eve sends a billing
// question.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../billing-engineer-rules.ts')
const { routeSpecialist } = await import('../eve/specialists.ts')
const { houseRule, isAcFilterName, isOnboardingCleanName, normCfg, DEFAULT_CFG, missingCost, byPerson, langFor, canSendToday, nudgeText, weeklyScores, personScores, needsRefresher, weekOf, dataQuestions, STANDING_QUESTIONS } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── What bills (Jon, 2026-12-09) ──
eq('onboarding clean bills, even in housekeeping', houseRule('housekeeping', 'Onboarding Clean — Arya 1615 - Studio')?.verdict, 'bill')
eq('post-onboarding ready check is not an onboarding clean', isOnboardingCleanName('Post-Onboarding Ready Check — Boynton - 1'), false)
eq('A/C filter change does not bill', houseRule('maintenance', 'A/C filter change — 101/1 Lucerne - STU')?.verdict, 'no')
eq('moved filter change does not bill', houseRule('maintenance', '[Moved to Oct 15] A/C filter change — Arya 2004/2 - Studio')?.verdict, 'no')
ok('Spanish filter change', isAcFilterName('Cambio de filtro A/C'))
ok('a fridge water filter is not an A/C filter', !isAcFilterName('Replace fridge water filter'))
ok('air filter', isAcFilterName('Replace air filter'))
eq('routine exterior clean does not bill', houseRule('maintenance', 'Property Exterior Clean: Eden')?.verdict, 'no')
eq('exterior pressure wash bills', houseRule('maintenance', 'Property Exterior Clean: Eden', 'pressure washed the walkway')?.verdict, 'bill')
eq('a sofa deep clean is still housekeeping, not billed', houseRule('housekeeping', 'Sofa deep clean')?.verdict, 'no')
eq('a unit deep clean bills (at the cleaning fee)', houseRule('housekeeping', 'Deep Clean - post departure')?.verdict, 'bill')
eq('a battery change is a question, not a charge', houseRule('maintenance', 'Replace smart lock batteries')?.verdict, 'maybe')
eq('in-house pest control always bills', houseRule('maintenance', 'Pest control - roaches')?.verdict, 'bill')
eq('housekeeping delivery does not bill', houseRule('housekeeping', 'Deliver towels')?.verdict, 'no')
eq('a maintenance repair is left to the model', houseRule('maintenance', 'Field Reported Priority/kitchen faucet leaking'), null)
eq('pest control always bills', houseRule('maintenance', 'In house pest control')?.verdict, 'bill')

// ── Settings ──
eq('default is propose', DEFAULT_CFG.mode, 'propose')
eq('junk becomes propose', normCfg({ mode: 'yolo' }).mode, 'propose')
eq('send when asked', normCfg({ mode: 'send' }).mode, 'send')
eq('lookback clamps', normCfg({ lookbackDays: 99 }).lookbackDays, 3)
eq('language keys normalised', normCfg({ lang: { 'Óscar  Arciniegas': 'es', bad: 'fr' } }).lang, { 'oscar arciniegas': 'es' })

// ── Missing costs ──
const today = '2026-12-09'
const T = (o) => ({ id: 'x', name: 'Field Reported Priority/door handle', unit: 'Eden 2104', department: 'maintenance', finishedDay: '2026-12-08', doer: 'Oscar Arciniegas', vendor: false, verdict: 'bill', costEntered: false, decided: false, ...o })
const cfg = normCfg({})
ok('finished yesterday, billable, no cost → missing', missingCost(T({}), today, 3))
ok('cost entered → not missing', !missingCost(T({ costEntered: true }), today, 3))
ok('a person decided $0 → not missing', !missingCost(T({ decided: true }), today, 3))
ok('vendor → not nudged', !missingCost(T({ vendor: true }), today, 3))
ok('nobody named → not nudged', !missingCost(T({ doer: null }), today, 3))
ok('too old → not nudged', !missingCost(T({ finishedDay: '2026-12-01' }), today, 3))
ok('not finished → not nudged', !missingCost(T({ finishedDay: null }), today, 3))
ok('maybe → not nudged', !missingCost(T({ verdict: 'maybe' }), today, 3))
ok('housekeeping → not nudged', !missingCost(T({ department: 'housekeeping', name: 'Deep clean' }), today, 3))
ok('onboarding clean in housekeeping → nudged', missingCost(T({ department: 'housekeeping', name: 'Onboarding Clean Boynton 8' }), today, 3))
{
  const g = byPerson([T({ id: '1' }), T({ id: '2', finishedDay: '2026-12-07', unit: 'Rustic 9' }), T({ id: '3', doer: 'George Paz' }), T({ id: '4', doer: 'Opal Works', vendor: true })], today, cfg)
  eq('grouped per person, oldest first', Object.keys(g).sort(), ['George Paz', 'Oscar Arciniegas'])
  eq('oldest first', g['Oscar Arciniegas'].map(t => t.id), ['2', '1'])
  const g2 = byPerson([T({ id: '1' })], today, normCfg({ skip: ['oscar arciniegas'] }))
  eq('skipped people are left out', Object.keys(g2), [])
}

// ── Language and once a day ──
eq('hand-set wins', langFor('Oscar Arciniegas', 'en', normCfg({ lang: { 'oscar arciniegas': 'es' } })), 'es')
eq('profile next', langFor('Diana Romero', 'es', cfg), 'es')
eq('unknown → both', langFor('Gehron Regis', null, cfg), 'both')
ok('can send when not sent today', canSendToday({ 'oscar arciniegas': '2026-12-08' }, 'Oscar Arciniegas', today))
ok('cannot send twice a day', !canSendToday({ 'oscar arciniegas': today }, 'Óscar Arciniegas', today))

// ── The words ──
{
  const es = nudgeText('Oscar Arciniegas', [T({})], 'es')
  ok('Spanish greets by first name', es.startsWith('Hola Oscar'))
  ok('Spanish names the unit and task as typed', es.includes('*Eden 2104*') && es.includes('Field Reported Priority/door handle'))
  ok('Spanish says how to fix it', /agrega el costo/.test(es))
  ok('no English in a Spanish note', !/Please open/.test(es))
  const en = nudgeText('George Paz', [T({}), T({ id: '2' })], 'en')
  ok('English plural', en.includes('these 2 tasks'))
  const both = nudgeText('Gehron Regis', [T({})], 'both')
  ok('both: Spanish first, then English', both.indexOf('Hola') >= 0 && both.indexOf('Hi') > both.indexOf('Hola'))
  const many = nudgeText('X', Array.from({ length: 15 }, (_, i) => T({ id: String(i) })), 'en')
  ok('a long list is cut at twelve', many.includes('…and 3 more'))
  ok('never a scolding', !/why (isn.t|didn.t)|por qu[eé] no/i.test(es + en))
}

// ── The weekly score ──
eq('week starts Monday', weekOf('2026-12-09'), '2026-12-07')
eq('Sunday belongs to the week before', weekOf('2026-12-06'), '2026-11-30')
{
  const tasks = [
    T({ id: 'a', finishedDay: '2026-12-08', costEntered: true }),
    T({ id: 'b', finishedDay: '2026-12-08' }),
    T({ id: 'c', finishedDay: '2026-12-07', decided: true }),
    T({ id: 'd', finishedDay: '2026-12-08', verdict: 'no' }),
    T({ id: 'e', finishedDay: '2026-12-01', costEntered: true }),
    T({ id: 'f', finishedDay: '2026-12-02' }),
  ]
  const w = weeklyScores(tasks, today, 2)
  eq('this week', w[0], { week: '2026-12-07', billable: 3, captured: 2, missing: 1, score: 67 })
  eq('last week', w[1], { week: '2026-11-30', billable: 2, captured: 1, missing: 1, score: 50 })
  eq('an empty week has no score', weeklyScores([], today, 1)[0].score, null)
  const p = personScores(tasks.concat([T({ id: 'g', doer: 'George Paz', costEntered: true })]))
  eq('most missing first', p.map(x => x.name), ['Oscar Arciniegas', 'George Paz'])
  ok('refresher at three missing', needsRefresher({ name: 'x', vendor: false, billable: 5, captured: 2, missing: 3, score: 40 }) && !needsRefresher({ name: 'x', vendor: true, billable: 5, captured: 0, missing: 5, score: 0 }))
}

// ── Questions ──
ok('Karla can send', R.canSend(normCfg({}), 'Karla@stay-hospitality.com', false))
ok('a supervisor can send', R.canSend(normCfg({}), 'rhyosenis575@gmail.com', false))
ok('a cleaner cannot send', !R.canSend(normCfg({}), 'someone@x.com', false))
ok('an admin can always send', R.canSend(normCfg({ senders: [] }), 'x@y.com', true))
ok('standing questions exist and are short', STANDING_QUESTIONS.length >= 3 && STANDING_QUESTIONS.every(q => q.length < 320 && q.endsWith('?')))
ok('unknown language asked', dataQuestions(['Gehron Regis'], [])[0].includes('Gehron Regis'))
eq('nothing to ask, nothing asked', dataQuestions([], []), [])

// ── Where Eve sends it ──
eq('a missing-cost question goes to the billing engineer', routeSpecialist('Which billables are missing a cost this week?').key, 'billing')
eq('Spanish billing question', routeSpecialist('¿Esta tarea es facturable o sin costo?').key, 'billing')
eq('an owner statement still goes to owners', routeSpecialist('Is the owner statement for Oasis 1102 right, and what billables are on it?').key, 'owners')
eq('a leak still goes to maintenance', routeSpecialist('The AC is leaking again at Rustic 9, do we need a vendor?').key, 'maintenance')


// crew DMs: names are cleaned (Security 2026-12-11)
{
  const { noCodes } = await import('../briefs/field-recap.ts')
  const R2 = await import('../billing-engineer-rules.ts')
  const clean = x => R2.slackEscape(noCodes(x))
  const t = { ...T({}), name: 'Fix lock, code 4821', unit: '<!channel> 1204' }
  const txt = R2.nudgeText('Oscar', [t], 'en', clean)
  ok('door code masked in the nudge', !/4821/.test(txt))
  ok('slack mention escaped in the nudge', !/<!channel>/.test(txt) && /&lt;!channel&gt;/.test(txt))
  ok('default cleaner still escapes', !/<!channel>/.test(R2.nudgeText('Oscar', [t], 'en')))
  const co = R2.closeOutText([{ unit: '<http://x|y>', name: 'Gate code 55123 broken', missing: ['photo'] }], 'both', clean)
  ok('close-out text cleaned', !/55123/.test(co) && !/<http/.test(co))
}

// ── Gus 12-11, first send run: misfires ──
ok('PM filter cleaning is not a close-out', !R.closeOutApplies('A/C filter cleaning — 101/4 Lucerne'))
ok('extra sheets is not a close-out', !R.closeOutApplies('Guest has requested extra sheets'))
ok('locate the switch is not a close-out', !R.closeOutApplies('guest is unable to locate the switch'))
ok('a real repair is a close-out', R.closeOutApplies('Field Reported Priority/kitchen faucet leaking'))
ok('a request about a broken AC still is', R.closeOutApplies('AC not cooling'))
ok('status note gets no cost nudge', !R.costNudgeApplies({ name: 'Update status of this unit/guests arriving', type: 'repair' }))
ok('delivery note gets no cost nudge', !R.costNudgeApplies({ name: 'New items arriving to Pelican', type: 'repair' }))
ok('untyped (planned) task gets no cost nudge', !R.costNudgeApplies({ name: 'Monthly PM', type: null }))
ok('typed repair gets a cost nudge', R.costNudgeApplies({ name: 'Replace toilet flapper', type: 'repair' }))
ok('onboarding clean keeps its nudge', R.costNudgeApplies({ name: 'Onboarding Clean — Alpha 1', type: null }))
ok('old callers (no type) unchanged', R.costNudgeApplies({ name: 'Replace toilet flapper' }))
ok('doubled company name is a vendor', R.isVendorName('Opal Works Opal Works'))
ok('LLC is a vendor', R.isVendorName('Bravo Plumbing LLC'))
ok('directory label is a vendor', R.isVendorName('Charlie Delta', ['Charlie Delta']))
ok('billing vendor doer is a vendor', R.isVendorName('Echo Foxtrot', [], ['Echo Foxtrot']))
ok('a person is not a vendor', !R.isVendorName('Alpha Bravo'))
ok('a person called Marco is not a vendor', !R.isVendorName('Marco Romeo'))

// a HOUSEKEEPING task named just "Onboarding" (Jon 12-14) bills; a maintenance one, walks and post-onboarding do not
{ const R2 = await import('../billing-engineer-rules.ts')
  const v = (d, n) => R2.houseRule(d, n)?.verdict || null
  if (v('housekeeping', 'Onboarding') === 'bill' && v('housekeeping', ' onboarding ') === 'bill' && v('maintenance', 'Onboarding') !== 'bill' && v('housekeeping', 'Onboarding walk') !== 'bill' && !R2.isOnboardingCleanName('Onboarding')) pass++; else { fail++; console.log('  FAIL  bare Onboarding name') } }
console.log(`billing-engineer: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
