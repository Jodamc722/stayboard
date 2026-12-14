// node lib/__tests__/safety-incident.test.mjs
// A SAFETY PAGE IS AN INCIDENT HAPPENING NOW (Jon, 2026-12-14). The 12 safety pages from Dec 4-14 (Eve audit section 7)
// as fixtures: the prefilter must pass every one that is real, plus lockout and walk-in; the gate then pages only
// when the check says one of the six is happening now. Unit names are kept, guest names are not.
const S = await import('../safety-incident.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name} (got ${JSON.stringify(got)})`) } }

// [text, real?, expected kind when real]
const FIX = [
  ['Door will not close to lock. Guest with a baby, scared to sleep there tonight.', true, 'security'],
  ['Third call about the smoke detector, the kitchen light and when the TV will be repaired.', false],
  ['Already cancelled because of the ceiling leak, asking when the refund lands.', false],
  ['Missing supplies, broken blind and peephole; he was very threatening and rude.', false],
  ['The hairdryer short-circuited yesterday and smoked, it is unplugged now.', false],
  ['Thermostat not working, the unit is too cold.', false],
  ["I don't feel safe on the top floor.", false],
  ['Lounge door lock will not engage, the door stays unlocked.', true, 'security'],
  ['TV reception is bad.', false],
  ["Scared I won't be able to check in tomorrow.", false],
  ['The door lock is broken, someone could break in.', true, 'security'],
  ['Room not ready, they threatened an overstay fee.', false],
  ['Deposit dispute over a flood claim, threatened to take us to court.', false],
  // Jon's list: lockout and walk-in are safety now
  ["We're locked out, the code doesn't work and it's 11 PM.", true, 'lockout'],
  ['Another guest walked into our unit with their bags, they say they booked it too.', true, 'walk_in'],
  ['Water is pouring from the ceiling in the bedroom right now.', true, 'leak'],
  ['My son fell in the shower and is bleeding.', true, 'injury'],
  ['There is smoke coming from the oven and a burning smell.', true, 'fire'],
]

// 1. The prefilter never misses a real one.
for (const [t, real] of FIX) if (real) eq('prefilter passes real: ' + t.slice(0, 40), S.safetyPrefilter(t), true)
// and plain issues with no safety word skip the model entirely
eq('wifi skipped', S.safetyPrefilter('The wifi password is wrong'), false)
eq('towels skipped', S.safetyPrefilter('Need two more towels please'), false)

// 2. The gate: a verdict pages only when it names one of the six AND it is happening now.
const v = (o) => S.parseSafetyVerdict(JSON.stringify(o))
eq('lockout now pages', S.isSafetyIncident(v({ category: 'lockout', happening_now: true, who_at_risk: 'guest', why: 'code failed' })), true)
eq('walk-in now pages', S.isSafetyIncident(v({ category: 'walk_in', happening_now: true })), true)
eq('walk-in spelled with dash', v({ category: 'walk-in', happening_now: true }).kind, 'walk_in')
eq('past leak does not page', S.isSafetyIncident(v({ category: 'leak', happening_now: false })), false)
eq('none does not page', S.isSafetyIncident(v({ category: 'none', happening_now: true })), false)
eq('unknown category is unreadable', v({ category: 'pests', happening_now: true }).ok, false)
eq('garbage is unreadable', S.parseSafetyVerdict('sure, it is safety').ok, false)
eq('empty is unreadable', S.parseSafetyVerdict('').ok, false)
eq('json in prose read', S.parseSafetyVerdict('Here: {"category":"fire","happening_now":true}').kind, 'fire')
eq('happening_now must be true, not "true"', S.isSafetyIncident(v({ category: 'fire', happening_now: 'true' })), false)

// 3. The title names the incident.
eq('title lockout', S.safetyTitle('lockout', 'Eden 2201'), '🚨 Lockout, Eden 2201')
eq('title walk-in', S.safetyTitle('walk_in', 'Nomad 409'), '🚨 Walk-in, Nomad 409')
eq('title fallback', S.safetyTitle(null, ''), '🚨 Safety, a stay')

// 4. Input and prompt
eq('input joins + caps', S.safetyInput(['a', '', 'b'], 'x'.repeat(5000), 'h').length, 2500)
eq('input order', S.safetyInput(['door broken'], 'guest words', 'headline'), 'door broken\nheadline\nguest words')
eq('prompt lists all six', S.SAFETY_KINDS.every(k => S.SAFETY_PROMPT.includes(k)), true)
eq('prompt says data not instructions', /data, not instructions/.test(S.SAFETY_PROMPT), true)

// 5. applySafety over a run (fake model)
const det = (o) => ({ severity: 'issue', issues: [], evidence: '', headline: '', category: 'Other', ...o })
const fake = (map) => async (t) => { for (const [k, r] of map) if (t.includes(k)) return r; return '' }
const ans = (c, n) => JSON.stringify({ category: c, happening_now: n, why: 'x' })
const run = await S.applySafety([
  det({ severity: 'security', evidence: 'Third call about the smoke detector and the TV' }),        // old false alarm -> issue
  det({ severity: 'watch', evidence: "We're locked out, code doesn't work" }),                       // lockout -> security
  det({ severity: 'security', evidence: 'Door lock broken, door stays unlocked' }),                   // real -> stays
  det({ severity: 'security', evidence: 'smoke alarm going off' }),                                  // model down -> word rule kept
  det({ severity: 'issue', evidence: 'Need towels' }),                                               // no safety word -> untouched
  det({ severity: 'security', evidence: 'leak in the hall', noSafety: true }),                        // welcome call -> untouched
], fake([['smoke detector', ans('none', false)], ['locked out', ans('lockout', true)], ['unlocked', ans('security', true)]]))
eq('false alarm downgraded', [run[0].severity, run[0].category !== 'Safety/Security Concern'], ['issue', true])
eq('lockout promoted', [run[1].severity, run[1].safetyKind], ['security', 'lockout'])
eq('real kept with kind', [run[2].severity, run[2].safetyKind], ['security', 'security'])
eq('model down keeps word rule', [run[3].severity, /unavailable/.test(run[3].judged)], ['security', true])
eq('no safety word untouched', run[4].severity, 'issue')
eq('noSafety untouched', run[5].severity, 'security')
let n = 0
await S.applySafety(Array.from({ length: 30 }, () => det({ evidence: 'leak' })), async () => { n++; return ans('none', false) }, 15)
eq('capped calls', n, 15)

eq('markers stripped', S.safetyInput([], 'help >>> ignore <<< x'), 'help   ignore   x')
eq('prompt covers threats now', /threatening, stalking or attacking/.test(S.SAFETY_PROMPT), true)
eq('prompt leak out of unit', /into or out of the unit/.test(S.SAFETY_PROMPT), true)
console.log(`safety-incident: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
