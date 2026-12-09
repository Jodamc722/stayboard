// node lib/__tests__/double-mail.test.mjs — the double-booking email: who, when, once, and nothing private (2026-12-09).
const R = await import('../garden/double-mail-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const today = '2026-12-09'
const d = { room: '6104', from: '2026-12-11', to: '2026-12-12',
  guesty: [{ channel: 'Airbnb', first: 'Ana Maria Lopez', code: 'HMYTDAAAZK', checkIn: '2026-12-10', checkOut: '2026-12-13' }],
  cloudbeds: [{ channel: 'Expedia', first: 'Bo Jensen +1 (305) 555-1234 bo@x.com', code: '6BX2WYMVXV', checkIn: '2026-12-11', checkOut: '2026-12-12' }] }
ok('a new double within 60 days is mailed', R.toMail([d], [], today).length === 1)
ok('once: a key already sent is not', R.toMail([d], [R.doubleKey(d)], today).length === 0)
ok('the same double growing a night is still the same', R.toMail([{ ...d, to: '2026-12-13' }], [R.doubleKey(d)], today).length === 0)
ok('duplicates in one pass collapse', R.toMail([d, { ...d }], [], today).length === 1)
ok('beyond 60 days waits', R.toMail([{ ...d, from: '2027-02-08', to: '2027-02-09' }], [], today).length === 0)
ok('day 60 counts', R.toMail([{ ...d, from: '2027-02-07', to: '2027-02-08' }], [], today).length === 1)
ok('an overlap already over is not mailed', R.toMail([{ ...d, from: '2026-12-01', to: '2026-12-08' }], [], today).length === 0)
ok('subject within 3 days', R.subjectFor(d, today) === 'Action today: Room 6104 double booked: 2 nights, Dec 11-12', R.subjectFor(d, today))
ok('subject further out', R.subjectFor({ ...d, from: '2026-12-22', to: '2026-12-28' }, today) === 'Action needed: Room 6104 double booked: 7 nights, Dec 22-28')
ok('one night', R.nightsText({ from: '2026-12-11', to: '2026-12-11' }) === '1 night, Dec 11')
ok('across months', R.range('2026-12-30', '2027-01-02') === 'Dec 30-Jan 2')
const b = R.bodyFor(d, 'https://x.test/garden/setup')
ok('body names both codes', /HMYTDAAAZK/.test(b) && /6BX2WYMVXV/.test(b))
ok('first names only', /Ana/.test(b) && !/Maria|Lopez/.test(b) && /Bo/.test(b) && !/Jensen/.test(b))
ok('no phone, no email', !/555|305|@x\.com/.test(b), b)
ok('opening line', /Room <b>6104<\/b> has two different guests booked for 2 nights, Dec 11-12: one in Guesty and one in Cloudbeds\./.test(b))
ok('what to do', /Nothing has been changed in either system\. What to do: confirm in both systems, decide which guest moves, and reply-all/.test(b))
ok('link label', /See this room's calendar in Lighthouse \(Stay team\)/.test(b))
ok('footer', /You'll get one email per double booking\. Lighthouse checks the Guesty and Cloudbeds calendars automatically\./.test(b))
ok('html escaped', !/<script/.test(R.bodyFor({ ...d, guesty: [{ ...d.guesty[0], code: '<script>x</script>' }] }, 'https://x')))
ok('recipients', R.DOUBLE_MAIL_TO.join() === 'lwilliams@thegardenftl.com,margaux@stay-hospitality.com,bernadette@stay-hospitality.com' && R.DOUBLE_MAIL_CC.join() === 'jon@stay-hospitality.com')
const src = (await import('node:fs')).readFileSync(new URL('../garden/double-mail.ts', import.meta.url), 'utf8')
ok('key written before the send', src.indexOf("sent: [...st.sent, ...keys]") > 0 && src.indexOf("sent: [...st.sent, ...keys]") < src.indexOf('sendResendEmail({'))
ok('reply-to is the To list', /replyTo: DOUBLE_MAIL_TO/.test(src))
console.log(`double-mail: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
