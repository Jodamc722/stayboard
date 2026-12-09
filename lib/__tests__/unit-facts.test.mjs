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

const qs = R.missingQuestions(u, 0)
ok('asks program and quirks, not wifi/parking/entry', qs.map(q => q.key).join() === 'program,quirks,other', qs.map(q => q.key).join())
ok('nothing missing → no questions', R.missingQuestions({ ...u, secrets: { ...u.secrets, program_code: '1' } }, 2).length === 0)
const bare = R.extractUnit({ id: 'L2', raw: {} })
ok('a bare listing asks everything', R.missingQuestions(bare, 0).map(q => q.key).join() === 'wifi,entry,program,parking,quirks,other')

const desc = R.checkDescription(qs)
ok('description numbers the questions', /\n1\. If the lock/.test(desc) && /\n3\. Anything else/.test(desc))
const ans = R.parseAnswers('1: 5512\n2) Hot water: turn the red valve left\nbreaker is in the hall closet\n3 - none', qs)
ok('answers by number', ans.program === '5512' && ans.other === 'none')
ok('continuation lines join', ans.quirks === 'Hot water: turn the red valve left\nbreaker is in the hall closet', ans.quirks)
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

console.log(`unit-facts: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
