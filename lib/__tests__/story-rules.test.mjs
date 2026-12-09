// node lib/__tests__/story-rules.test.mjs — OUR STORY rules (Slack photo channels, building match, anniversaries).
const R = await import('../story-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }

ok('social channel allowed', R.storyChannelOk('C04LTJFT8GL', 'vr-social-media-content'))
ok('#everybody allowed', R.storyChannelOk('C999', 'everybody'))
for (const n of ['housekeeping', 'maintenance', 'hkdamagereports', 'lost-and-found', 'cameras', 'vr-maintenance'])
  ok('ops channel refused: ' + n, !R.storyChannelOk('C123', n))
ok('other channel refused', !R.storyChannelOk('C123', 'random'))
ok('ops name refused even on the social id', !R.storyChannelOk('C04LTJFT8GL', 'lost-and-found'))

const B = [{ id: 'b1', label: 'Arya' }, { id: 'b2', label: 'Eden' }, { id: 'b3', label: 'Eden Roc' }, { id: 'b4', label: 'Mo' }]
ok('building by whole word', R.buildingIn('New Arya 1204 is live!', B) === 'b1')
ok('longest label wins', R.buildingIn('Sunset at Eden Roc tonight', B) === 'b3')
ok('no partial word match', R.buildingIn('Edenvale party', B) === null)
ok('short labels ignored', R.buildingIn('mo money', B) === null)
ok('nothing named', R.buildingIn('Team lunch', B) === null)

ok('years: before the day', R.yearsSince('2023-12-15', '2026-12-09') === 2)
ok('years: on the day', R.yearsSince('2023-12-09', '2026-12-09') === 3)
ok('years: never negative', R.yearsSince('2026-12-10', '2026-12-09') === 0)
ok('anniversary date', R.anniversaryOn('2023-03-04', 2) === '2025-03-04')
ok('leap-day hire in a non-leap year', R.anniversaryOn('2024-02-29', 1) === '2025-02-28')
ok('leap-day hire in a leap year', R.anniversaryOn('2024-02-29', 4) === '2028-02-29')

console.log(`story-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
