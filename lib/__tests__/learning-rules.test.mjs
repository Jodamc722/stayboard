// node lib/__tests__/learning-rules.test.mjs
// The learning ledger's rules (Learning system PR 1, Jon approved 2026-12-10): clip, diffRatio, the agent desk
// hook, the memory fade-out, the daily caps and grouped approval.
const R = await import('../learning/rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

// clip
eq('clip null', R.clip(null), null)
eq('clip empty', R.clip('   '), null)
eq('clip long', R.clip('x'.repeat(5000)).length, 4000)

// diffRatio
eq('unchanged = 0', R.diffRatio('Thanks for staying with us!', 'Thanks for staying with us!'), 0)
eq('punctuation and case ignored', R.diffRatio('Thanks, Maria!', 'thanks maria'), 0)
eq('fully rewritten = 1', R.diffRatio('alpha beta gamma', 'one two three'), 1)
eq('one word of four changed', R.diffRatio('we loved having you', 'we enjoyed having you'), 0.25)
eq('missing side = null', R.diffRatio(null, 'x'), null)
eq('empty proposed vs text = 1', R.diffRatio('', 'hello'), 1)
eq('between 0 and 1', (() => { const d = R.diffRatio('a b c d e f', 'a b x d y f g'); return d > 0 && d < 1 })(), true)

// agent desk hook
eq('approved once', R.deskLearning({ review_state: 'pending', state: 'doing' }, { review_state: 'approved', state: 'doing' }), [{ action: 'approved' }])
eq('already approved: nothing', R.deskLearning({ review_state: 'approved' }, { review_state: 'approved' }), [])
eq('changes = edited with the note', R.deskLearning({ review_state: 'pending' }, { review_state: 'changes', review_note: 'tighten it' }), [{ action: 'edited', final: 'tighten it' }])
eq('done = outcome', R.deskLearning({ state: 'doing' }, { state: 'done' }), [{ action: 'outcome', outcome: 'done' }])
eq('approved and done together', R.deskLearning({ state: 'doing', review_state: 'pending' }, { state: 'done', review_state: 'approved' }).map(e => e.action), ['approved', 'outcome'])
eq('no before row still logs', R.deskLearning(null, { state: 'done' }).length, 1)

// fade-out
const NOW = Date.parse('2026-12-10T12:00:00Z'), TODAY = '2026-12-10'
const old = '2026-10-01T00:00:00Z', young = '2026-11-25T00:00:00Z'
const row = (o = {}) => ({ source: 'slack', hit_count: 0, created_at: old, superseded_by: null, expires_on: null, ...o })
eq('old unused pending fades', R.fadeCandidate(row(), true, NOW, TODAY), true)
eq('not pending never fades', R.fadeCandidate(row(), false, NOW, TODAY), false)
eq('used once never fades', R.fadeCandidate(row({ hit_count: 1 }), true, NOW, TODAY), false)
eq('under 30 days stays', R.fadeCandidate(row({ created_at: young }), true, NOW, TODAY), false)
for (const src of ['jon', 'staff', 'doc', 'telegram']) eq(`${src} never fades`, R.fadeCandidate(row({ source: src }), true, NOW, TODAY), false)
eq('superseded skipped', R.fadeCandidate(row({ superseded_by: 'x' }), true, NOW, TODAY), false)
eq('already expired skipped', R.fadeCandidate(row({ expires_on: '2026-11-01' }), true, NOW, TODAY), false)
eq('eve sleep fades', R.fadeCandidate(row({ source: 'eve' }), true, NOW, TODAY), true)

// daily caps: HARD caps (Trainer review)
eq('study default 25', R.capFor({}, 'study'), 25)
eq('practice default 25', R.capFor({}, 'practice'), 25)
eq('sleep default 10', R.capFor({}, 'sleep'), 10)
eq('outside default 10', R.capFor({}, 'outside'), 10)
eq('building-site default 10', R.capFor({}, 'building-site'), 10)
eq('set cap wins', R.capFor({ study: 10 }, 'study'), 10)
eq('bad cap falls back', R.capFor({ study: 'x' }, 'study'), 25)
eq('under cap keeps', R.capVerdict('study', 24, {}), 'keep')
eq('at cap drops', R.capVerdict('study', 25, {}), 'drop')
eq('specific text is still dropped at the cap', R.capVerdict('outside', 10, {}), 'drop')
eq('outside under 10 keeps', R.capVerdict('outside', 9, {}), 'keep')
eq('uncapped origin always keeps', R.capVerdict('draft-grade', 999, {}), 'keep')
eq('no origin keeps', R.capVerdict(null, 999, {}), 'keep')
eq('every capped origin', [...R.CAP_ORIGINS], ['study', 'outside', 'building-site', 'sleep', 'practice'])
eq('cap 0 drops at once', R.capVerdict('practice', 0, { practice: 0 }), 'drop')
eq('isSpecific still answers (tests only)', [R.isSpecific('late checkouts rose 40%'), R.isSpecific('guests may like the market nearby')], [true, false])

// grouped approval
const a = { scope: 'building:17WEST', text: 'Guests at 17 West often ask where to park the car overnight' }
const b = { scope: 'building:17WEST', text: 'Guests often ask where to park the car overnight at 17 West' }
const c = { scope: 'building:SURFSIDE', text: a.text }
const d = { scope: 'building:17WEST', text: 'Guests at 17 West never ask where to park the car overnight' }
const e = { scope: 'building:17WEST', text: 'Guests at 17 West often ask where to park the car overnight, 2 cars max' }
const f = { scope: 'building:17WEST', text: 'Pool towels run out by noon on weekends' }
eq('same words same scope group', R.sameGroup(a, b), true)
eq('other scope never groups', R.sameGroup(a, c), false)
eq('opposite never groups', R.sameGroup(a, d), false)
eq('different numbers never group', R.sameGroup(a, e), false)
eq('different subject never groups', R.sameGroup(a, f), false)
eq('clusters in order', R.clusterRows([a, f, b, c, d]), [[0, 2], [1], [3], [4]])
eq('empty list', R.clusterRows([]), [])
eq('day start', R.dayStartUTC(NOW), '2026-12-10T00:00:00.000Z')

// ── Learning PR 2: who approves, cluster rules, trainer reply ──
const V = (text, specialist, specialistTeam) => R.approverFor({ text, specialist, specialistTeam })
eq('refund is Jon', V('Offer a $50 refund when the AC fails', 'guest_care', 'ccs').who, 'jon')
eq('credit is Jon', V('Give a credit when the pool is closed', 'guest_care', 'ccs').risk, 'jon')
eq('waived fee is Jon', V('Waive the late checkout fee for repeat guests', 'guest_care', 'ccs').reasons.includes('fees'), true)
eq('door code is Jon', V('Send the door code the night before arrival', 'guest_care', 'ccs').reasons.includes('door codes or access'), true)
eq('owner is Jon', V('Tell the owner before any repair', 'maintenance', 'ops').who, 'jon')
eq('legal is Jon', V('Never mention a lawyer in a reply', 'quality', 'ccs').who, 'jon')
eq('claims is Jon', V('Open a damage claim within 14 days of checkout', 'guest_care', 'ccs').who, 'jon')
eq('billing specialist always Jon', V('Group similar tasks on one line', 'billing', 'admin').who, 'jon')
eq('owners specialist always Jon', V('Use the first name in the greeting', 'owners', 'admin').who, 'jon')
eq('tone rule goes to the team', V('Thank the guest by first name and keep it under 80 words', 'quality', 'ccs'), { risk: 'team', who: 'ccs', reasons: [] })
eq('ops rule goes to ops', V('Mention the pool heater schedule in the welcome', 'maintenance', 'ops').who, 'ops')
eq('no team falls to Jon', V('Keep replies short', null, null).who, 'jon')
const team = V('Keep replies short and warm', 'quality', 'ccs'), risky = V('Refund the cleaning fee', 'quality', 'ccs')
eq('Jon decides anything', R.canDecide(risky, { tier: 'jon' }), true)
eq('named teacher on team decides', R.canDecide(team, { tier: 'named', team: 'ccs' }), true)
eq('named teacher on other team cannot', R.canDecide(team, { tier: 'named', team: 'ops' }), false)
eq('ccs tier cannot', R.canDecide(team, { tier: 'ccs', team: 'ccs' }), false)
eq('named teacher never on Jon risk', R.canDecide(risky, { tier: 'named', team: 'ccs' }), false)
const isJon = w => w === 'jon@x.com'
eq('3 from 2 people qualifies', R.clusterQualifies(['a@x', 'b@x', 'a@x'], isJon), true)
eq('3 from one non-Jon does not', R.clusterQualifies(['a@x', 'a@x', 'a@x'], isJon), false)
eq('3 from Jon alone qualifies', R.clusterQualifies(['jon@x.com', 'JON@x.com', 'jon@x.com'], isJon), true)
eq('2 events never', R.clusterQualifies(['a@x', 'b@x'], isJon), false)
eq('system does not count', R.clusterQualifies(['a@x', 'b@x', 'system'], isJon), false)
eq('gist keeps the change', R.editGist('Unfortunately the pool was closed', 'The pool was closed'), 'unfortunately')
eq('gist of a rejection is the proposal', R.editGist('Offer late checkout', null), 'offer late checkout')
eq('reply rule', R.parseTrainerReply('Sure: {"rule":"Open with the guest\'s first name, never Dear Guest.","why":"Edited 4 times"}'), { rule: "Open with the guest's first name, never Dear Guest.", why: 'Edited 4 times' })
eq('reply none', R.parseTrainerReply('{"none":true}'), null)
eq('reply junk', R.parseTrainerReply('no json here'), null)
eq('reply too short', R.parseTrainerReply('{"rule":"be nice"}'), null)
eq('trainer cap default', R.trainerCap({}), 5)
eq('trainer cap 0 stops', R.trainerCap({ trainer: 0 }), 0)
eq('mean', R.meanOf([0.2, null, 0.4]), 0.3)
eq('mean none', R.meanOf([]), null)
eq('snoozed', R.isSnoozed({ snoozed_until: '2026-12-20' }, NOW), true)
eq('not snoozed', R.isSnoozed({}, NOW), false)
eq('agent specialist', R.agentSpecialist('review-drafts'), 'quality')
eq('proposal origins', [R.isProposalFrom('trainer'), R.isProposalFrom('agent-thread'), R.isProposalFrom('sleep')], [true, true, false])

console.log(`learning-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
