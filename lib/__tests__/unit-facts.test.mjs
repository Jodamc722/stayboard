// node lib/__tests__/unit-facts.test.mjs — PROPERTY FAQ rules (lib/unit-facts-rules): facts, missing questions,
// answers back, and who an agent may give a code to.
const R = await import('../unit-facts-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }

const row = { id: 'L1', building: 'Arya', unit: '1204', nickname: 'Arya 1204', address_full: '123 Main St #1204, Miami FL', bedrooms: 2, bathrooms: 2, max_occupancy: 6,
  raw: { wifiName: 'StayGuest', wifiPassword: 'sunny22', parkingInstructions: 'Spot 14, garage level 2', checkInInstructions: 'Enter 4417# at the door',
    customFields: [{ fieldId: R.CF.doorCode, value: '4417' }, { fieldId: R.CF.oldCode, value: '9981' }, { fieldId: R.CF.lastInspection, value: '11/3/2026' }] } }
const scrub = s => s.replace(/\d{4}#?/g, '[redacted]')
const u = R.extractUnit(row, scrub)
ok('wifi name', u.wifiName === 'StayGuest')
ok('wifi password kept as a secret', u.secrets.wifi_password === 'sunny22')
ok('door code from the custom field', u.secrets.door_code === '4417' && u.sources.door_code === 'guesty:custom')
ok('old code read', u.oldDoorCode === '9981')
ok('codes stripped from check-in steps', u.checkInSteps === 'Enter [redacted] at the door', u.checkInSteps)
ok('inspection date parsed', u.lastInspection === '2026-11-03')
ok('no program code', !u.secrets.program_code)

// ── v2: the ten core questions (Jon, 2026-12-09: "Should not ask 100s of questions")
ok('ten core questions: 4 building, 6 unit', R.CORE.length === 10 && R.CORE.filter(q => q.level === 'building').length === 4)
ok('question keys unique', new Set(R.ALL_QUESTIONS.map(q => q.key)).size === R.ALL_QUESTIONS.length)
const base = { listingId: 'L1', building: 'Arya', wifiName: 'StayGuest', hasWifiPassword: true }
const open0 = R.openCore(base, new Set())
ok('Guesty Wi-Fi is never asked', !open0.some(q => q.key === 'u_wifi') && open0.length === 9)
ok('no Wi-Fi password → asked', R.openCore({ ...base, hasWifiPassword: false }, new Set()).some(q => q.key === 'u_wifi'))
ok('answered building fact covers the building', !R.openCore(base, new Set(['b:Arya|b_entry'])).some(q => q.key === 'b_entry'))
ok('answered unit fact', !R.openCore(base, new Set(['L1|u_breaker'])).some(q => q.key === 'u_breaker'))
ok('tow company in Guesty parking → not asked', !R.openCore(base, new Set(), 'Garage. Towing by Beach Tow 305-555').some(q => q.key === 'b_parking'))
ok('no building → no building questions', R.openCore({ ...base, building: '' }, new Set()).every(q => q.level === 'unit'))
ok('targets', R.targetOf(R.QUESTION.b_ac, 'L1', 'Arya') === 'b:Arya' && R.targetOf(R.QUESTION.u_breaker, 'L1', 'Arya') === 'L1')
ok('same as', R.sameAs('Same as unit 1204') === '1204' && R.sameAs('same as #12B.') === '12B' && R.sameAs('same as 1204 but left side') === null)
ok("don't know", R.isDontKnow("Don't know") && R.isDontKnow('dont know') && R.isDontKnow('idk') && R.isDontKnow('?') && R.isDontKnow('Don’t know') && !R.isDontKnow('under the sink'))
ok('issue topics', R.issueTopics('Maintenance - HVAC/Temperature').includes('hvac') && R.issueTopics('Maintenance - Water Heater').includes('hot_water') && R.issueTopics('Other', 'wifi not working').includes('wifi'))
const sig = { issues: { L1: ['hvac'] }, arrivals: new Set(['L2']), revenue: { Arya: 100, Eden: 50 } }
const sAc = R.scoreItem(R.QUESTION.u_ac_filter, ['L1'], 'Arya', sig, 100), sBr = R.scoreItem(R.QUESTION.u_water_shutoff, ['L1'], 'Arya', sig, 100)
ok('a recent guest issue ranks first', sAc.score > 1000 && sAc.why === 'recent guest issue' && sBr.score < 1000)
ok('arrival beats revenue', R.scoreItem(R.QUESTION.u_breaker, ['L2'], 'Eden', sig, 100).score > R.scoreItem(R.QUESTION.u_breaker, ['L3'], 'Arya', sig, 100).score)
const items = Array.from({ length: 30 }, (_, i) => ({ target: 'L' + i, key: 'u_breaker', building: i < 4 ? 'Eden' : 'Arya', listingId: 'L' + i, unit: String(100 + i), score: 30 - i, why: 'backlog' }))
const rs = [{ id: 'sup', name: 'Supervisor', emails: [], buildings: ['Eden'] }, { id: 'b', name: 'Bernadette', emails: [], buildings: 'all' }, { id: 'k', name: 'Karla', emails: [], buildings: 'all' }, { id: 'ccs', name: 'CCS', emails: [], buildings: 'all', pool: true }]
const plan = R.planBatch(items, rs, new Set(), { perDay: 5, day: 0 })
const n = plan.reduce((t, p) => t + p.items.length, 0)
ok('cap: 5 per responder', plan.every(p => p.items.length <= 5) && n === 19, String(n))
ok('supervisor gets their own building first', plan.find(p => p.responder.id === 'sup').items.every(i => i.building === 'Eden'))
ok('never the same question twice', new Set(plan.flatMap(p => p.items.map(i => i.target + i.key))).size === n)
ok('top priority is asked', plan.some(p => p.items.some(i => i.target === 'L4')))
ok('busy items skipped', !R.planBatch(items.slice(0, 2), rs, new Set(['L0|u_breaker'])).some(p => p.items.some(i => i.target === 'L0')))
ok('rotation changes who is first', R.planBatch(items.slice(5, 6), rs.slice(1), new Set(), { day: 0 })[0].responder.id !== R.planBatch(items.slice(5, 6), rs.slice(1), new Set(), { day: 1 })[0].responder.id)
const txt = R.askText('Karla', items.slice(0, 2), 'https://x/faq?view=questions')
ok('ask text numbered, how to answer, no codes', /\n1\. Eden 100: Where is the breaker/.test(txt) && /Don't know/.test(txt) && /Never post a door code/.test(txt))
ok('Slack never asks for the Wi-Fi password', !/password/i.test(R.askText('K', [{ ...items[0], key: 'u_wifi' }], 'x').split('\n')[1].replace(/Put the password in Lighthouse/, '')))
ok('escalate on dont know', R.shouldEscalate([{ status: 'dont_know' }]))
ok('escalate after two unanswered batches', R.shouldEscalate([{ status: 'expired' }, { status: 'expired' }]) && !R.shouldEscalate([{ status: 'expired' }, { status: 'asked' }]))
ok('weekly cap and one per unit', R.pickEscalations([{ listingId: 'A', score: 1 }, { listingId: 'B', score: 3 }, { listingId: 'C', score: 2 }], new Set(['B']), 8, 10).join() === 'C,A')
ok('cap reached → none', R.pickEscalations([{ listingId: 'A', score: 1 }], new Set(), 10, 10).length === 0)

const qs = [R.QUESTION.u_breaker, R.QUESTION.u_water_heater, R.QUESTION.u_trips]
const desc = R.checkDescription(qs, 'https://x/facts/abc')
ok('description links the form and numbers the questions', /facts\/abc/.test(desc) && /\n1\. Where is the breaker/.test(desc) && /\n3\. Anything a guest/.test(desc))
const ans = R.parseAnswers('1: hall closet\n2) Hot water: turn the red valve left\ntakes 2 minutes\n3 - none', qs)
ok('answers by number', ans.u_breaker === 'hall closet' && ans.u_trips === 'none')
ok('continuation lines join', ans.u_water_heater === 'Hot water: turn the red valve left\ntakes 2 minutes', ans.u_water_heater)
ok('unknown numbers ignored', Object.keys(R.parseAnswers('9: hi', qs)).length === 0)
ok('wifi split by slash', JSON.stringify(R.splitWifi('StayGuest / sunny22')) === JSON.stringify({ name: 'StayGuest', password: 'sunny22' }))
ok('wifi split by labels', JSON.stringify(R.splitWifi('Network: Stay Guest 5G Password: sunny22')) === JSON.stringify({ name: 'Stay Guest 5G', password: 'sunny22' }), JSON.stringify(R.splitWifi('Network: Stay Guest 5G Password: sunny22')))
ok('none', R.isNone('N/A') && R.isNone('none.') && !R.isNone('nonexistent'))
ok('access types', R.accessType('Use the Salto app') === 'Salto' && R.accessType('key in the lockbox') === 'Lockbox' && R.accessType('check in at the front desk') === 'Front desk' && R.accessType('enter the door code on the keypad') === 'Smart lock')
ok('stale inspection', R.inspectionStale(null, '2026-12-09') && R.inspectionStale('2026-08-01', '2026-12-09') && !R.inspectionStale('2026-11-03', '2026-12-09'))

const list = [
  { email: 'karla@stay-hospitality.com' }, { access_role: 'cs' }, { email: 'ryan@stay-hospitality.com', slack_id: 'U0A1VPVFJ23' },
  { email: 'old@stay-hospitality.com', revoked_at: '2026-12-01' }, { email: 'fd@stay-hospitality.com', scope: 'building', building: 'Arya' }, { phone: '(305) 555-0101' },
]
ok('by email, any case', R.codeShareAllowed(list, { email: 'Karla@Stay-Hospitality.com' }, 'Eden'))
ok('by role (CCS)', R.codeShareAllowed(list, { email: 'new@x.com', accessRole: 'cs' }, 'Eden'))
ok('by Slack id', R.codeShareAllowed(list, { slackId: 'U0A1VPVFJ23' }, null))
ok('revoked refused', !R.codeShareAllowed(list, { email: 'old@stay-hospitality.com' }, 'Eden'))
ok('building scope: in', R.codeShareAllowed(list, { email: 'fd@stay-hospitality.com' }, 'arya'))
ok('building scope: out', !R.codeShareAllowed(list, { email: 'fd@stay-hospitality.com' }, 'Eden'))
ok('by phone digits', R.codeShareAllowed(list, { phone: '+1 305-555-0101' }, null))
ok('stranger refused', !R.codeShareAllowed(list, { email: 'tech@vendor.com', slackId: 'U999' }, 'Arya'))
ok('empty asker refused', !R.codeShareAllowed(list, {}, 'Arya'))

// ── Guesty checkInInstructions is an object (Hank 12-11: "[object Object]" on 234 units) ──
const ci = (cii, cf = []) => R.extractUnit({ id: 'L9', raw: { checkInInstructions: cii, customFields: cf } }, scrub).checkInSteps
ok('object: notes used', ci({ primaryCheckIn: 'DOOR_CODE', alternativeCheckIn: null, notes: 'Use the keypad at the lobby' }) === 'Use the keypad at the lobby')
ok('object: never [object Object]', !/object Object/.test(ci({ primaryCheckIn: 'OTHER', notes: '' })))
ok('object: empty notes fall to custom entry', ci({ primaryCheckIn: 'DOOR_CODE', notes: '' }, [{ fieldId: R.CF.entry, value: 'Salto app on your phone' }]) === 'Salto app on your phone')
ok('object: nothing else gives the method', ci({ primaryCheckIn: 'DOOR_CODE', notes: '' }) === 'Check-in by door code')
ok('object: OTHER with nothing is empty', ci({ primaryCheckIn: 'OTHER', notes: '' }) === '')
ok('object: codes in notes still scrubbed', ci({ primaryCheckIn: 'DOOR_CODE', notes: 'Enter 4417# at the door' }) === 'Enter [redacted] at the door')
ok('string still works', ci('Front desk gives keys') === 'Front desk gives keys')
ok('method feeds access type', R.accessType('Check-in by reception') === 'Front desk' && R.accessType('Check-in by door code') === 'Smart lock')
ok('method kept beside notes', R.extractUnit({ id: 'L9', raw: { checkInInstructions: { primaryCheckIn: 'RECEPTION', notes: 'Ask at the lobby' } } }).checkInMethod === 'Check-in by reception')

console.log(`unit-facts: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
