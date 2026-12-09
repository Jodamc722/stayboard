// node lib/__tests__/cloudbeds-health.test.mjs — Adam's Cloudbeds fixes (2026-12-09): the audit's code match and the totals backoff.
const B = await import('../garden/backoff.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }

ok('429 is a rate limit', B.isRateLimit(new Error('Cloudbeds getReservationsWithRateDetails: HTTP 429')))
ok("Cloudbeds' own words", B.isRateLimit(new Error('Cloudbeds getReservationsWithRateDetails: API rate limit exceeded')))
ok('too many requests', B.isRateLimit('Too Many Requests'))
ok('other errors are not', !B.isRateLimit(new Error('Cloudbeds getReservations: HTTP 500')) && !B.isRateLimit(null))
ok('backoff 5, 10, 20, 40, 60, 60', [1, 2, 3, 4, 5, 9].map(B.backoffMinutes).join() === '5,10,20,40,60,60')
ok('backoff never below 5', B.backoffMinutes(0) === 5)
const now = Date.parse('2026-12-09T18:00:00Z')
const c = { from: '2026-08-11', to: '2027-12-09', page: 7, at: '2026-12-09T16:00:00Z' }
ok('resumes from the saved page', B.resumePage(c, c.from, c.to, now) === 7)
ok('a moved window starts over', B.resumePage(c, '2026-08-12', c.to, now) === 1)
ok('an old cursor starts over', B.resumePage({ ...c, at: '2026-12-09T08:00:00Z' }, c.from, c.to, now) === 1)
ok('no cursor is page 1', B.resumePage(null, c.from, c.to, now) === 1)

// The audit's code match, copied from lib/garden/calendar-link (that module is server-only).
const src = (await import('node:fs')).readFileSync(new URL('../garden/calendar-link.ts', import.meta.url), 'utf8')
const s = v => (v == null ? '' : String(v))
const codeKey = eval(src.match(/export const codeKey = (.+)\n/)[1].replace(/: string \| null \| undefined/, ''))
const sameGuest = n => { const a = codeKey(n.gCode), b = codeKey(n.cRef); return a.length >= 5 && a === b }
ok('the source still has the rule', /export const sameGuest = \(n: Pick<Night, 'gCode' \| 'cRef'>\) => \{ const a = codeKey\(n\.gCode\), b = codeKey\(n\.cRef\); return a\.length >= 5 && a === b \}/.test(src))
ok('ported Airbnb: same code is one guest', sameGuest({ gCode: 'HMYTDAAAZK', cRef: 'HMYTDAAAZK' }))
ok('Booking.com code with a dash and case', sameGuest({ gCode: 'BC-EvP9Ey2Nl', cRef: 'bc evp9ey2nl' }))
ok('different codes are a real double', !sameGuest({ gCode: 'HMYTDAAAZK', cRef: '6BX2WYMVXV' }))
ok('a missing code is never "the same"', !sameGuest({ gCode: '', cRef: '' }) && !sameGuest({ gCode: 'HM1', cRef: 'HM1' }))
ok('audit excludes same guest from doubles', /add\('double', R\.nights\.filter\(n => both\(n\) && !sameGuest\(n\)\)/.test(src))
ok('alerts exclude same guest too', /conflicts: R\.nights\.filter\(n => both\(n\) && !sameGuest\(n\)\)/.test(src))

console.log(`cloudbeds-health: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
