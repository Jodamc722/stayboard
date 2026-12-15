// node lib/__tests__/timecard-review.test.mjs
// The daily time card review rules: flags, who may approve, carry-over, the morning email and the Slack reminder.
const L = await import('../timecard-review-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const F = (o = {}) => ({ name: 'Ana Test', place: 'Miami', firstIn: '2026-12-13T13:00:00Z', lastOut: '2026-12-13T21:00:00Z', open: false, cards: 1, hours: 8, scheduledH: 8, kpiH: null, cleans: 0, tasks: 3, ...o })
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

// flags
eq('clean day', L.flagsFor(F()), [])
eq('scheduled, no card', L.flagsFor(F({ cards: 0, hours: 0, firstIn: null, lastOut: null, tasks: 0 })), ['no_clock_in'])
eq('missed out', L.flagsFor(F({ open: true, lastOut: null })), ['missed_out'])
eq('long day + over schedule', L.flagsFor(F({ hours: 10.2 })), ['long_day', 'over_schedule'])
eq('29 min over schedule is fine', L.flagsFor(F({ hours: 8.48 })), [])
eq('30 min over schedule', L.flagsFor(F({ hours: 8.5 })), ['over_schedule'])
eq('under schedule', L.flagsFor(F({ hours: 6.5 })), ['under_schedule'])
eq('not scheduled: no schedule flags', L.flagsFor(F({ scheduledH: 0, hours: 5 })), [])
eq('over KPI (cleaner)', L.flagsFor(F({ kpiH: 6, cleans: 3 })), ['over_kpi'])
eq('KPI within 30 min', L.flagsFor(F({ kpiH: 7.6, cleans: 4 })), [])
eq('no tasks', L.flagsFor(F({ tasks: 0 })), ['no_tasks'])
eq('no tasks, works outside Breezeway', L.flagsFor(F({ tasks: 0, outsideBz: true })), [])
eq('tasks, no card', L.flagsFor(F({ cards: 0, hours: 0, scheduledH: 0, firstIn: null, lastOut: null })), ['tasks_no_card'])

// who may approve
const mgr = { name: 'Maria Boss', email: 'm@example.com' }
eq('admin any', L.mayApprove({ name: 'Maria Boss', place: 'Miami' }, { admin: true, market: null }, mgr, same), null)
eq('manager own market', L.mayApprove({ name: 'Ana Test', place: 'Miami' }, { admin: false, market: 'Miami' }, mgr, same), null)
eq('manager other market', L.mayApprove({ name: 'Ana Test', place: 'Broward' }, { admin: false, market: 'Miami' }, mgr, same), 'This day is not in your market.')
eq('manager own card → Jon', L.mayApprove({ name: 'maria boss', place: 'Miami' }, { admin: false, market: 'Miami' }, mgr, same), 'Your own time card is approved by Jon.')
eq('unplaced not a manager', L.mayApprove({ name: 'X', place: 'Unplaced' }, { admin: false, market: 'Miami' }, mgr, same), 'This day is not in your market.')
eq('no manager name: fail closed', L.mayApprove({ name: 'Ana Test', place: 'Miami' }, { admin: false, market: 'Miami' }, { name: ' ', email: 'm@example.com' }, same), 'Set your name in the review setting first.')
eq('no manager record: fail closed', L.mayApprove({ name: 'Ana Test', place: 'Miami' }, { admin: false, market: 'Miami' }, null, same), 'Set your name in the review setting first.')
eq('KPI hidden from managers', L.forViewer({ kpiH: 6, cleans: 3, flags: ['over_kpi', 'long_day'] }, false), { kpiH: null, cleans: 0, flags: ['long_day'] })
eq('KPI shown when set', L.forViewer({ kpiH: 6, cleans: 3, flags: ['over_kpi'] }, true), { kpiH: 6, cleans: 3, flags: ['over_kpi'] })
eq('flagged needs note', L.approveRefusal({ flags: ['long_day'] }, ''), 'Add a short note: what you fixed in Homebase, or why the card is right.')
eq('flagged with note', L.approveRefusal({ flags: ['long_day'] }, 'fixed out time'), null)
eq('clean no note', L.approveRefusal({ flags: [] }, ''), null)

// carry-over
const rows = [
  { day: '2026-12-12', status: 'open', place: 'Miami' }, { day: '2026-12-13', status: 'approved', place: 'Miami' },
  { day: '2026-12-13', status: 'open', place: 'Miami' }, { day: '2026-12-11', status: 'approved', place: 'Miami' }, { day: '2026-12-10', status: 'open', place: 'Broward' },
]
eq('open days oldest first', L.openDays(rows, 'Miami'), { days: ['2026-12-12', '2026-12-13'], more: 0 })
eq('open days capped', L.openDays(rows, 'Miami', 1), { days: ['2026-12-12'], more: 1 })
eq('day not done', L.dayDone(rows, 'Miami', '2026-12-13'), false)
eq('day done', L.dayDone(rows, 'Miami', '2026-12-11'), true)
eq('empty day is not done', L.dayDone(rows, 'Broward', '2026-12-13'), false)

// email
const R = (o = {}) => ({ ...F(), day: '2026-12-13', key: 'ana test', flags: [], status: 'open', ...o })
const e = L.morningEmail('Miami', [R(), R({ key: 'bo', name: 'Bo <b>', flags: ['missed_out'], open: true, lastOut: null }), R({ key: 'cy', name: 'Cy', status: 'approved' }), R({ day: '2026-12-12', key: 'd', name: 'Di' })], 'https://x.test/timecards?place=Miami', { test: true })
eq('subject', e.subject, '[TEST] Time cards to review, Miami: 3 open across 2 days')
eq('escaped name', e.html.includes('Bo &lt;b&gt;') && !e.html.includes('<b>'), true)
eq('approved row left out', e.html.includes('>Cy<'), false)
eq('flag label in email', e.html.includes('Missed clock-out'), true)
eq('older day first', e.html.indexOf('Sat, Dec 12') < e.html.indexOf('Sun, Dec 13'), true)
eq('text link', e.text.includes('https://x.test/timecards?place=Miami'), true)

// slack
const s = L.slackReminder('Rosa, time cards', 'Miami', ['2026-12-12', '2026-12-13'], 'U0ABC1234', 'https://x.test/t')
eq('slack opener', s.startsWith("Jon's AI assistant (Rosa, time cards):"), true)
eq('slack one tag, English + Spanish', [(s.match(/<@U0ABC1234>/g) || []).length, s.includes('días de tarjetas')], [2, true])
eq('slack bad id dropped', L.slackReminder('Rosa, time cards', 'Miami', ['2026-12-12'], 'nope', 'l').includes('<@'), false)

eq('h:mm', [L.hm(9.5), L.hm(8), L.hm(0.25), L.hm(null)], ['9h 30m', '8h', '0h 15m', '–'])

// slot
eq('7:15 in slot', L.inMorningSlot(7 * 60 + 15), true)
eq('8:15 out of slot', L.inMorningSlot(8 * 60 + 15), false)

// round 2 (Jon 12-15)
eq('salaried: Breezeway work, no card is not flagged', L.flagsFor(F({ cards: 0, hours: 0, scheduledH: 0, firstIn: null, lastOut: null, tasks: 4, salaried: true })), [])
eq('not salaried: still flagged', L.flagsFor(F({ cards: 0, hours: 0, scheduledH: 0, firstIn: null, lastOut: null, tasks: 4 })), ['tasks_no_card'])
eq('shift from punch: no schedule flags', L.flagsFor(F({ hours: 1.72, scheduledH: 0, schedFromPunch: true })), [])
const card = { firstIn: '2026-12-14T15:20:08Z', lastOut: '2026-12-14T17:03:19Z' }
eq('punch-made shift detected', L.shiftFromPunch({ startAt: '2026-12-14T15:20:00Z', endAt: '2026-12-14T17:03:00Z' }, card), true)
eq('real shift on the 5-minute grid is a schedule', L.shiftFromPunch({ startAt: '2026-12-14T15:20:00Z', endAt: '2026-12-14T17:05:00Z' }, { firstIn: '2026-12-14T15:20:30Z', lastOut: '2026-12-14T17:04:40Z' }), false)
eq('far from punches is a schedule', L.shiftFromPunch({ startAt: '2026-12-14T14:00:00Z', endAt: '2026-12-14T22:30:00Z' }, card), false)
eq('no card → not from punch', L.shiftFromPunch({ startAt: '2026-12-14T15:20:00Z', endAt: '2026-12-14T17:03:00Z' }, { firstIn: null, lastOut: null }), false)
const W = { firstIn: '2026-12-14T14:02:00Z', lastOut: '2026-12-14T23:47:00Z', hours: 9.75, open: false }
eq('same facts → not edited', L.editedSince(W, { ...W, firstIn: '2026-12-14T14:02:20Z' }), false)
eq('hours changed → edited', L.editedSince(W, { ...W, hours: 8.5 }), true)
eq('open card closed → edited', L.editedSince({ ...W, open: true, lastOut: null }, W), true)
eq('was line', L.wasLine(W), 'Edited in Homebase: was 9h 45m (9:02 AM–6:47 PM)')
eq('was line, missed out', L.wasLine({ ...W, open: true, lastOut: null }), 'Edited in Homebase: was 9h 45m (9:02 AM–no clock-out)')
eq('alert text', L.alertText({ kind: 'early_in', at: '2026-12-14T14:33:00Z', line: 'clocked in 9:02 AM, 40 min before shift' }), 'Flagged 9:33 AM: clocked in 9:02 AM, 40 min before shift')
eq('link: no template → timesheets', L.homebaseLink(null, '2026-12-14', '12'), 'https://app.joinhomebase.com/timesheets')
eq('link: template filled', L.homebaseLink('https://app.joinhomebase.com/timesheets?date={date}&employee={userId}', '2026-12-14', '12'), 'https://app.joinhomebase.com/timesheets?date=2026-12-14&employee=12')
eq('link: template needs an id', L.homebaseLink('https://app.joinhomebase.com/x/{userId}', '2026-12-14', null), 'https://app.joinhomebase.com/timesheets')
eq('link: other host refused', L.homebaseLink('https://evil.test/{date}', '2026-12-14', '1'), 'https://app.joinhomebase.com/timesheets')
const e2 = L.morningEmail('Miami', [R({ alerts: [{ kind: 'early_in', at: '2026-12-14T14:33:00Z', line: 'clocked in 9:02 AM, 40 min before shift' }], was: W })], 'https://x.test/t', { reviewedSince: 3 })
eq('email: reviewed count', /3 time cards reviewed since yesterday/.test(e2.html), true)
eq('email: alert on the row', /Flagged 9:33 AM: clocked in 9:02 AM, 40 min before shift/.test(e2.html), true)
eq('email: was on the row', /Edited in Homebase: was 9h 45m/.test(e2.html), true)
eq('email: no count line when none', /reviewed since/.test(L.morningEmail('Miami', [R()], 'https://x.test/t', {}).html), false)

console.log(`timecard-review: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
