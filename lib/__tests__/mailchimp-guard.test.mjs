// node lib/__tests__/mailchimp-guard.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { guestAudienceProblem, markAudiences } = await import('../mailchimp-guard.ts')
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
console.log(`mailchimp-guard: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
