// node lib/__tests__/mailchimp-guard.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { guestAudienceProblem, markAudiences, pickAutoSync, ymdMinus, newContactStatus, batchMember } = await import('../mailchimp-guard.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
ok('Homeowners is blocked', !!guestAudienceProblem('Homeowners'))
ok('Home Owners is blocked', !!guestAudienceProblem('Home Owners'))
ok('Owner newsletter is blocked', !!guestAudienceProblem('Owner newsletter'))
ok('Property owners is blocked', !!guestAudienceProblem('Property Owners'))
ok('Investors is blocked', !!guestAudienceProblem('Investors 2026'))
ok('OTA Guests is fine', guestAudienceProblem('OTA Guests') === '')
ok('Stay Hospitality guests is fine', guestAudienceProblem('Stay Hospitality guests') === '')
ok('Ownership-free word like "Downtown" is fine', guestAudienceProblem('Downtown guests') === '')
ok('a blank name is blocked', !!guestAudienceProblem(''))
ok('the reason names the audience', /"Homeowners"/.test(guestAudienceProblem('Homeowners')))
const m = markAudiences([{ name: 'Homeowners' }, { name: 'OTA Guests' }])
ok('guest audiences sort first', m[0].name === 'OTA Guests' && m[0].blocked === '' && !!m[1].blocked)
ok('60 days before Dec 18 is Oct 19', ymdMinus('2026-12-18', 60) === '2026-10-19')
ok('window crosses a year', ymdMinus('2026-01-10', 20) === '2025-12-21')
const people = [
  { email: 'a', family: 'ota', lastStay: '2026-12-01' },
  { email: 'b', family: 'direct', lastStay: '2026-12-01' },
  { email: 'c', family: 'ota', lastStay: '2026-09-01' },
  { email: 'd', family: 'ota', lastStay: '' },
  { email: 'e', family: 'ota', lastStay: '2026-10-19' },
]
const picked = pickAutoSync(people, '2026-10-19').map(p => p.email).join(',')
ok('daily push takes recent OTA guests only (got ' + picked + ')', picked === 'a,e')
// Subscribed, not transactional (Eric, 2026-12-19)
ok('subscribeNew + check done -> subscribed', newContactStatus({ subscribeNew: true }, true) === 'subscribed')
ok('subscribeNew but opt-out check failed -> transactional', newContactStatus({ subscribeNew: true }, false) === 'transactional')
ok('setting off -> transactional', newContactStatus({}, true) === 'transactional')
ok('legacy consentConfirmed still subscribes', newContactStatus({ consentConfirmed: true }, true) === 'subscribed')
const bm = batchMember('a@b.com', 'subscribed', { FNAME: 'A' }, ['OTA guest'])
ok('batch member never carries status (existing members keep theirs)', !('status' in bm) && bm.status_if_new === 'subscribed')
ok('batch member carries no opt-in evidence', !('ip_opt' in bm) && !('timestamp_opt' in bm) && !('marketing_permissions' in bm))
console.log(`mailchimp-guard: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
