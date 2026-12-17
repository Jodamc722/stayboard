// node lib/__tests__/brief-short.test.mjs
const R = await import('../brief-short-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
ok('ops sees every market', R.forTeam('ops', 'Miami') && R.forTeam('ops', null))
ok('care sees every market', R.forTeam('care', 'North'))
ok('broward sees broward', R.forTeam('broward', 'Broward'))
ok('broward does not see miami', !R.forTeam('broward', 'Miami'))
ok('a market team does not see unplaced rows', !R.forTeam('miami', null))
const items = [
  { id: 'a', urgent: false, firstSeen: '2026-12-10T00:00:00Z' },
  { id: 'b', urgent: true, firstSeen: '2026-12-16T00:00:00Z' },
  { id: 'c', urgent: true, firstSeen: '2026-12-14T00:00:00Z' },
]
ok('urgent first, oldest first', R.rankSlack(items).map(x => x.id).join('') === 'cba')
const now = new Date('2026-12-17T12:00:00Z').getTime()
ok('3 days', R.ageText('2026-12-14T12:00:00Z', now) === '3 days')
ok('5 hours', R.ageText('2026-12-17T07:00:00Z', now) === '5 hours')
ok('extension ask', R.isExtendAsk('Can we stay one more night?') && R.isExtendAsk('quisiera extender'))
ok('late checkout is not an extension', !R.isExtendAsk('Can we get a late checkout?'))
console.log(`brief-short: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
