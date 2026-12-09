// node lib/__tests__/double-mail.test.mjs — the double-booking email: who, when, once (2026-12-09, draft for Jon).
const R = await import('../garden/double-mail-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const today = '2026-12-09'
const d = { room: '6104', from: '2026-12-11', to: '2026-12-12', detail: 'a guest on both sides. Guesty: Airbnb · Ana · HMYTDAAAZK. Cloudbeds: Expedia · Bo · Cloudbeds 6BX2WYMVXV' }
ok('a new double within 60 days is mailed', R.toMail([d], [], today).length === 1)
ok('once: a key already sent is not', R.toMail([d], [R.doubleKey(d)], today).length === 0)
ok('the same double growing a night is still the same', R.toMail([{ ...d, to: '2026-12-13' }], [R.doubleKey(d)], today).length === 0)
ok('duplicates in one pass collapse', R.toMail([d, { ...d }], [], today).length === 1)
ok('beyond 60 days waits', R.toMail([{ ...d, from: '2027-02-08', to: '2027-02-09' }], [], today).length === 0)
ok('day 60 counts', R.toMail([{ ...d, from: '2027-02-07', to: '2027-02-08' }], [], today).length === 1)
ok('an overlap already over is not mailed', R.toMail([{ ...d, from: '2026-12-01', to: '2026-12-08' }], [], today).length === 0)
ok('subject', R.subjectFor(d) === 'Action today: Room 6104 double booked nights of Dec 11 to Dec 12', R.subjectFor(d))
ok('one night', R.subjectFor({ ...d, to: d.from }) === 'Action today: Room 6104 double booked night of Dec 11')
const b = R.bodyFor(d, 'https://x.test/garden/setup')
ok('body names both bookings', /HMYTDAAAZK/.test(b) && /6BX2WYMVXV/.test(b))
ok('body says nothing was changed', /has not changed either booking/.test(b))
ok('body escapes html', !/<script/.test(R.bodyFor({ ...d, detail: 'a guest on both sides. Guesty: <script>x</script>. Cloudbeds: y' }, 'https://x')))
ok('recipients', R.DOUBLE_MAIL_TO.join() === 'lwilliams@thegardenftl.com,margaux@stay-hospitality.com,bernadette@stay-hospitality.com' && R.DOUBLE_MAIL_CC.join() === 'jon@stay-hospitality.com')
console.log(`double-mail: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
