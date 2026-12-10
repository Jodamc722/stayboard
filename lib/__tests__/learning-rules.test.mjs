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

// daily caps
eq('default cap 25', R.capFor({}, 'study'), 25)
eq('set cap', R.capFor({ study: 10 }, 'study'), 10)
eq('bad cap falls back', R.capFor({ study: 'x' }, 'study'), 25)
eq('under cap keeps vague', R.capVerdict('study', 24, 'guests like clean rooms', {}), 'keep')
eq('at cap drops vague', R.capVerdict('study', 25, 'guests like clean rooms', {}), 'drop')
eq('at cap keeps a number', R.capVerdict('study', 25, 'late checkout requests rose 40% this week', {}), 'keep')
eq('at cap keeps a name', R.capVerdict('outside', 99, 'guests at the Surfside building ask about parking', {}), 'keep')
eq('at cap keeps a date', R.capVerdict('sleep', 99, 'pool closes early on sunday', {}), 'keep')
eq('first-word capital is not a name', R.isSpecific('Guests like clean rooms'), false)
eq('sentence-start capital is not a name', R.isSpecific('guests like it. They return often'), false)
eq('"market" and "may" are not dates', R.isSpecific('guests may like the market nearby'), false)
eq('uncapped origin always keeps', R.capVerdict('draft-grade', 999, 'vague', {}), 'keep')
eq('no origin keeps', R.capVerdict(null, 999, 'vague', {}), 'keep')
eq('every capped origin', [...R.CAP_ORIGINS], ['study', 'outside', 'building-site', 'sleep', 'practice'])
eq('cap 0 drops vague at once', R.capVerdict('practice', 0, 'be nice', { practice: 0 }), 'drop')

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

console.log(`learning-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
