// node lib/__tests__/booking-rules.test.mjs
// BOOKING LINKS (Jon, 2026-11-24): never on a major US holiday, never on a day the host's calendar says
// they are off (even when Google has it marked Free), and the host is emailed every booking.
const R = await import('../booking-rules.ts')
const { usHoliday, isWeekend, saysOff, offDays, bookedSubject, bookedHtml, span, longDay } = R
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Holidays
eq('Thanksgiving 2026 (the day an owner booked)', usHoliday('2026-11-26'), 'Thanksgiving')
eq('Thanksgiving 2027', usHoliday('2027-11-25'), 'Thanksgiving')
eq('Thanksgiving 2028, when November starts on a Wednesday', usHoliday('2028-11-23'), 'Thanksgiving')
eq('the Thursday before is a working day', usHoliday('2026-11-19'), '')
eq('the Friday after Thanksgiving is closed too (Jon, 2026-12-18: any holiday)', usHoliday('2026-11-27'), 'Day after Thanksgiving')
eq('MLK Day 2027', usHoliday('2027-01-18'), 'Martin Luther King Jr. Day')
eq("Presidents' Day 2027", usHoliday('2027-02-15'), "Presidents' Day")
eq('Juneteenth 2027 (a Saturday) is observed Friday the 18th', usHoliday('2027-06-18'), 'Juneteenth (observed)')
eq('Columbus Day 2027', usHoliday('2027-10-11'), 'Columbus Day')
eq('Veterans Day 2026', usHoliday('2026-11-11'), 'Veterans Day')
eq("New Year's Eve", usHoliday('2026-12-31'), "New Year's Eve")
eq('Christmas 2027 (a Saturday) is observed Friday the 24th', usHoliday('2027-12-24'), 'Christmas Eve')
eq("New Year's Day 2028 (a Saturday) is observed Friday Dec 31", usHoliday('2027-12-31'), "New Year's Eve")
eq('July 4 2027 (a Sunday) is observed Monday the 5th', usHoliday('2027-07-05'), 'Independence Day (observed)')
eq('Monday Dec 28 2026 is a working day', usHoliday('2026-12-28'), '')
ok('weekends: Saturday and Sunday', isWeekend('2026-12-19') && isWeekend('2026-12-20') && !isWeekend('2026-12-21'))
eq('Christmas Day', usHoliday('2026-12-25'), 'Christmas Day')
eq('Christmas Eve', usHoliday('2026-12-24'), 'Christmas Eve')
eq("New Year's Day", usHoliday('2027-01-01'), "New Year's Day")
eq('Memorial Day 2027 (last Monday of May)', usHoliday('2027-05-31'), 'Memorial Day')
eq('Memorial Day 2026', usHoliday('2026-05-25'), 'Memorial Day')
eq('Independence Day', usHoliday('2027-07-04'), 'Independence Day')
eq('Labor Day 2027 (first Monday of September)', usHoliday('2027-09-06'), 'Labor Day')
eq('Labor Day 2026', usHoliday('2026-09-07'), 'Labor Day')
eq('an ordinary Monday', usHoliday('2026-12-07'), '')
eq('nonsense is no holiday', usHoliday('soon'), '')

// Titles that say the host is away
for (const t of ['Out of Office', 'Out of office', 'OOO', 'Jon OOO', 'Vacation', 'PTO', 'Time off', 'Thanksgiving (not bookable)', 'Day off', 'On leave', 'Office closed'])
  ok('"' + t + '" means off', saysOff(t))
for (const t of ['Google Meet', 'Send out Stay So Flo Expenses', 'Owner Monthly Report Due || Stay Soflo', 'Weekly Ownership Call', 'Booking.com audit', 'Guests leave at 11', 'Holiday party', 'Deal closed', ''])
  ok('"' + t + '" does not', !saysOff(t))

// Days off, read from the calendar as it was on 2026-11-24
const cal = [
  { summary: 'Google Meet', start: { date: '2026-11-27' }, end: { date: '2026-11-28' } },                       // his daily all-day note, marked Free
  { summary: 'Out of Office', start: { date: '2026-11-27' }, end: { date: '2026-12-05' } },                     // the week off, marked Free by Google
  { summary: 'Send out Stay So Flo Expenses', start: { date: '2026-12-02' }, end: { date: '2026-12-03' } },
  { summary: 'Weekly Ownership Call', start: { dateTime: '2026-12-02T11:00:00-05:00' }, end: { dateTime: '2026-12-02T12:30:00-05:00' } },
  { summary: 'Owner Monthly Report Due || Stay Soflo', start: { date: '2026-12-05' }, end: { date: '2026-12-06' } },
]
const off = offDays(cal)
eq('the week off closes Friday to Friday, both included', Array.from(off).sort(), ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])
ok('the Monday he is back stays open', !off.has('2026-12-07') && !off.has('2026-12-05'))
ok('the day before stays open', !off.has('2026-11-26'))
ok('an all-day note that is not about being away closes nothing', offDays([cal[0], cal[2], cal[4]]).size === 0)
ok('a cancelled one closes nothing', offDays([{ ...cal[1], status: 'cancelled' }]).size === 0)
ok("Google's own all-day out-of-office type counts whatever it is called", offDays([{ summary: 'Away', eventType: 'outOfOffice', start: { date: '2026-12-10' }, end: { date: '2026-12-11' } }]).has('2026-12-10'))
ok('a timed meeting called "PTO planning" closes no day (free/busy handles timed events)', offDays([{ summary: 'PTO planning', start: { dateTime: '2026-12-08T10:00:00-05:00' }, end: { dateTime: '2026-12-08T11:00:00-05:00' } }]).size === 0)
ok('a month spans correctly', offDays([{ summary: 'Vacation', start: { date: '2026-12-30' }, end: { date: '2027-01-03' } }]).has('2027-01-02'))
ok('nothing in, nothing out', offDays([]).size === 0 && offDays(undefined).size === 0)

// The host's confirmation
const b = { title: 'Onboarding call', guest: 'Stéphane Georgeon', email: 'owner@example.com', phone: '305 555 0100', note: 'Can we cover pricing first?', day: '2026-12-07', time: '11:00', minutes: 60, where: 'meet', link: 'https://meet.google.com/abc-defg-hij', eventUrl: 'https://www.google.com/calendar/event?eid=x', ownerUrl: 'https://lighthouse-stay.vercel.app/owner-onboarding/abc123def456' }
eq('subject', bookedSubject(b), 'Booked: Onboarding call with Stéphane Georgeon · Mon, Dec 7, 11:00 AM')
eq('a second booking that moves the call says so', bookedSubject({ ...b, moved: true }).slice(0, 6), 'Moved:')
eq('the time span', [span('11:00', 60), span('13:45', 15), span('11:30', 45)], ['11:00 AM to 12:00 PM', '1:45 PM to 2:00 PM', '11:30 AM to 12:15 PM'])
eq('the day in words', longDay('2026-12-07'), 'Monday, December 7')
const h = bookedHtml(b)
ok('says who, when and that it is Eastern', h.includes('Stéphane Georgeon') && h.includes('Monday, December 7') && h.includes('11:00 AM to 12:00 PM Eastern') && h.includes('owner@example.com') && h.includes('305 555 0100'))
ok('the Meet link, the calendar link and their onboarding', h.includes('href="https://meet.google.com/abc-defg-hij"') && h.includes('Open in Google Calendar') && h.includes('Open their onboarding'))
ok('their note is shown', h.includes('Can we cover pricing first?'))
ok('no note, no Note row', !/>Note</.test(bookedHtml({ ...b, note: '' })))
ok('a phone call says by phone with the number', bookedHtml({ ...b, where: 'phone', link: '' }).includes('By phone, 305 555 0100'))
ok('a visit names the place', bookedHtml({ ...b, where: 'in-person', place: '11 NE 6th St, Unit 2201' }).includes('11 NE 6th St, Unit 2201'))
ok('what a guest typed is text, never markup', (() => { const x = bookedHtml({ ...b, guest: '<img src=x onerror=1>', note: '<script>1</script>' }); return !x.includes('<img') && !x.includes('<script>') })())
ok('a link that is not https is not linked', !bookedHtml({ ...b, link: 'javascript:alert(1)' }).includes('javascript:'))

eq('hold = the longer of call and block', R.holdMinutes({ minutes: 30, blockMin: 60 }), 60)
eq('no block = the call', R.holdMinutes({ minutes: 45 }), 45)
eq('a block shorter than the call is ignored', R.holdMinutes({ minutes: 60, blockMin: 30 }), 60)
eq('the old 60-minute onboarding call becomes 30 held for 60', [R.upgradeCall({ slug: 'onboarding-call', minutes: 60 }).minutes, R.upgradeCall({ slug: 'onboarding-call', minutes: 60 }).blockMin], [30, 60])
eq('a saved block is left alone', R.upgradeCall({ slug: 'onboarding-call', minutes: 45, blockMin: 45 }).minutes, 45)
eq('other types are left alone', R.upgradeCall({ slug: 'onboarding-meeting', minutes: 60 }).minutes, 60)

// PHONE CALLS (Jon, 2026-12-14: "this should just be a phone call for owners"); fake numbers only
eq('plain 10 digits', R.cleanPhone('9545550123'), '+1 (954) 555-0123')
eq('formatted', R.cleanPhone('(954) 555-0123'), '+1 (954) 555-0123')
eq('with +1', R.cleanPhone('+1 954 555 0123'), '+1 (954) 555-0123')
eq('leading 1', R.cleanPhone('1-954-555-0123'), '+1 (954) 555-0123')
eq('area code starting 1 refused', R.cleanPhone('+1 158 555 0123'), null)
eq('area code starting 0 refused', R.cleanPhone('054 555 0123'), null)
eq('exchange starting 1 refused', R.cleanPhone('954 155 0123'), null)
eq('N11 area refused', R.cleanPhone('411 555 0123'), null)
eq('too short', R.cleanPhone('555-0123'), null)
eq('too long', R.cleanPhone('95455501234'), null)
eq('letters refused', R.cleanPhone('call me maybe'), null)
eq('blank', R.cleanPhone(''), null)
eq('international', R.cleanPhone('+44 20 7946 0000'), '+442079460000')
eq('international too short', R.cleanPhone('+44 123'), null)
eq('phone summary', R.eventSummary({ slug: 'intro-call', title: 'Introductory call', where: 'phone' }, 'Pat Example'), 'Intro call (phone) · Pat Example')
eq('meet summary unchanged', R.eventSummary({ slug: 'onboarding-call', title: 'Onboarding call', where: 'meet' }, 'Pat Example'), 'Stay Hospitality · Onboarding call · Pat Example')
eq('other phone type keeps title', R.eventSummary({ slug: 'call', title: 'Call with Stay', where: 'phone' }, 'Pat'), 'Call with Stay (phone) · Pat')
eq('who calls', R.phoneLine('Alex Host', '+1 (954) 555-0123'), 'Alex will call you at +1 (954) 555-0123.')
eq('no host name', R.phoneLine('', '+1 (954) 555-0123'), 'We will call you at +1 (954) 555-0123.')

// prefill hint + .ics (Jon 2026-12-14)
eq('ends of good number', R.phoneEnds('(954) 555-0123'), '0123')
eq('no ends for bad number', R.phoneEnds('+1 158 555 0123'), '')
eq('no ends for blank', R.phoneEnds(undefined), '')
const ics = R.icsFor({ uid: 'x1@stay', startISO: '2026-12-15T16:25:00.000Z', minutes: 15, title: 'Intro call, with Pat; test', description: 'Line one\nLine two', location: 'Phone: +1 (954) 555-0123' })
eq('ics wraps', ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'), true)
eq('ics start utc', ics.includes('DTSTART:20261215T162500Z'), true)
eq('ics end +15', ics.includes('DTEND:20261215T164000Z'), true)
eq('ics escapes', ics.includes('SUMMARY:Intro call\\, with Pat\\; test'), true)
eq('ics newline escaped', ics.includes('DESCRIPTION:Line one\\nLine two'), true)
const long = R.icsFor({ uid: 'u', startISO: '2026-12-15T16:25:00.000Z', minutes: 15, title: 'T', description: 'x'.repeat(200) })
eq('ics lines folded to 75', long.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75), true)
eq('ics fold keeps text', long.split('\r\n').map((l, i) => l.startsWith(' ') ? l.slice(1) : '\n' + l).join('').includes('DESCRIPTION:' + 'x'.repeat(200)), true)
eq('ics lone CR escaped', R.icsFor({ uid: 'u', startISO: '2026-12-15T16:25:00.000Z', minutes: 15, title: 'a\rb' }).includes('SUMMARY:a\\nb'), true)

// THE PRE-CALL BRIEF (Jon, 2026-12-14)
{ const rec = { intro: { at: '2026-12-14T18:00:00Z' }, auth: { activatedAt: '2026-12-14T19:00:00Z' }, custom: { askPayout: true },
    home: { unit: '303', bedrooms: 3, bathrooms: 3.5, beds: { King: 1, Queen: 2, Full: 0 } }, steps: [{ key: 'details', status: 'done' }, { key: 'photos', status: 'doing' }],
    deal: { fee: 15, liveDate: '2026-12-20', llc: 'Example Holdings LLC', terms: 'Owner keeps 2 weeks in July\nGuest cleaning fee kept by Stay' }, agreement: { name: 'agreement.pdf', at: '2026-12-01T10:00:00Z' }, teamNotes: 'Prefers calls after 5' }
  const b = R.preCallBrief(rec, '2026-12-15')
  ok('brief: done has welcome, portal, home, agreement', ['Welcome email sent', 'Signed in', 'Home details in', 'Signed agreement'].every(x => b.done.some(d => d.startsWith(x))))
  ok('brief: home line names beds', b.done.some(d => d.includes('3 bed, 3.5 bath, 1 king, 2 queen')))
  ok('brief: open has paperwork, supplies, photos in progress', b.open.includes('W-9 and payout details not sent yet') && b.open.includes('Supplies check not done') && b.open.includes('Photos: in progress'))
  eq('brief: terms', b.terms.map(t => t[0]), ['Management fee', 'Live date', 'Owner LLC', 'Agreement', 'Special terms'])
  ok('brief: fee and date', b.terms[0][1] === '15%' && b.terms[1][1] === 'Sun, Dec 20')
  ok('brief: no cleaning-fee line', !JSON.stringify(b).toLowerCase().includes('cleaning fee') && b.terms[4][1] === 'Owner keeps 2 weeks in July')
  eq('brief: notes', b.notes, 'Prefers calls after 5')
  const many = R.preCallBrief({ home: { unit: '1', beds: { Queen: 1 } }, more: [{ unit: '', beds: {} }, { unit: '3', beds: { King: 1 } }], deal: {} }, '2026-12-15')
  ok('brief: several units counted', many.open.includes('Home details: 2 of 3 units filled in') && many.terms.some(t => t[0] === 'Units' && t[1] === '3') && many.terms.some(t => t[1] === 'Not set'))
  ok('brief: empty record does not throw', Array.isArray(R.preCallBrief({}, '2026-12-15').open))
  const html = R.bookedHtml({ title: 'Introductory call', guest: 'Pat <x>', email: 'p@x.test', day: '2026-12-16', time: '11:00', minutes: 15, where: 'phone', phone: '(555) 123-4567', brief: { ...b, notes: '<script>' } })
  ok('brief html: section, escaped', html.includes('Before the call') && html.includes('In the contract') && !html.includes('<script>') && html.includes('&lt;script&gt;'))
  ok('no brief, no section', !R.bookedHtml({ title: 'x', guest: 'y', email: 'z', day: '2026-12-16', time: '11:00', minutes: 15, where: 'meet' }).includes('Before the call'))
}
console.log(`booking rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
