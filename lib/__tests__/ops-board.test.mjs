// node lib/__tests__/ops-board.test.mjs
// THE OPS BOARD (lib/ops-board-rules.ts): what is due, when, and who hears about it.
const R = await import('../ops-board-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const D = (o = {}) => ({ id: 'd1', task: 'Send agency hours', cadence: 'daily', weekday: null, due_time: '10:00', owner_email: 'a@x.com', owner_name: 'Pat Lee', backup_email: 'b@x.com', backup_name: 'Sam', tool: null, done_when: 'Email sent', notes: null, active: true, sort: 0, ...o })

// due days (2026-12-15 is a Tuesday)
eq('weekday', R.weekdayOf('2026-12-15'), 2)
ok('daily is due every day', R.dueOn(D(), '2026-12-16') && R.dueOn(D(), '2026-12-20'))
ok('weekly on its day', R.dueOn(D({ cadence: 'weekly', weekday: 2 }), '2026-12-15'))
ok('weekly not on other days', !R.dueOn(D({ cadence: 'weekly', weekday: 2 }), '2026-12-16'))
ok('as needed is never generated', !R.dueOn(D({ cadence: 'as_needed' }), '2026-12-16'))
ok('retired is never due', !R.dueOn(D({ active: false }), '2026-12-16'))

// due time in Eastern
eq('10:00 ET in December is 15:00 UTC', R.dueAt('2026-12-16', '10:00'), '2026-12-16T15:00:00.000Z')
eq('10:00 ET in July is 14:00 UTC', R.dueAt('2026-07-16', '10:00'), '2026-07-16T14:00:00.000Z')
eq('no time', R.dueAt('2026-12-16', null), null)

// runs
eq('daily: one run today', R.runsFor([D()], '2026-12-16').map(r => r.day), ['2026-12-16'])
eq('weekly Tuesday: created on Monday for the pre-warning', R.runsFor([D({ cadence: 'weekly', weekday: 2 })], '2026-12-14').map(r => r.day), ['2026-12-15'])
eq('weekly Tuesday: and on the day', R.runsFor([D({ cadence: 'weekly', weekday: 2 })], '2026-12-15').map(r => r.day), ['2026-12-15'])

// steps
const due = '2026-12-16T15:00:00.000Z', at = (min) => Date.parse(due) + min * 60000
const RUN = (o = {}) => ({ id: 'r', duty_id: 'd1', day: '2026-12-16', due_at: due, done_at: null, done_by: null, prewarned_at: null, reminded_at: null, escalated_backup_at: null, escalated_channel_at: null, ...o })
eq('before the due time: nothing', R.nextStep(RUN(), D(), at(-5), '2026-12-16'), null)
eq('at the due time: remind the owner', R.nextStep(RUN(), D(), at(0), '2026-12-16'), 'remind')
eq('reminded, 1 h late: nothing', R.nextStep(RUN({ reminded_at: 'x' }), D(), at(60), '2026-12-16'), null)
eq('2 h late: the backup', R.nextStep(RUN({ reminded_at: 'x' }), D(), at(121), '2026-12-16'), 'backup')
eq('2 h late with no backup: nothing yet', R.nextStep(RUN({ reminded_at: 'x' }), D({ backup_email: null }), at(121), '2026-12-16'), null)
eq('4 h late: the room', R.nextStep(RUN({ reminded_at: 'x', escalated_backup_at: 'x' }), D(), at(241), '2026-12-16'), 'channel')
eq('4 h late, backup skipped: still the room', R.nextStep(RUN({ reminded_at: 'x' }), D(), at(241), '2026-12-16'), 'channel')
eq('all sent: nothing', R.nextStep(RUN({ reminded_at: 'x', escalated_backup_at: 'x', escalated_channel_at: 'x' }), D(), at(500), '2026-12-16'), null)
eq('done: nothing', R.nextStep(RUN({ done_at: 'x' }), D(), at(500), '2026-12-16'), null)
eq('weekly, the day before: pre-warn', R.nextStep(RUN(), D({ cadence: 'weekly', weekday: 2 }), Date.parse('2026-12-15T15:00:00Z'), '2026-12-15'), 'prewarn')
eq('weekly, pre-warned: nothing until due', R.nextStep(RUN({ prewarned_at: 'x' }), D({ cadence: 'weekly', weekday: 2 }), Date.parse('2026-12-15T20:00:00Z'), '2026-12-15'), null)
eq('daily tomorrow: no pre-warn', R.nextStep(RUN(), D(), Date.parse('2026-12-15T15:00:00Z'), '2026-12-15'), null)
ok('late', R.isLate(RUN(), at(1)) && !R.isLate(RUN({ done_at: 'x' }), at(1)))

// text
ok('backup text names the owner by first name only', /owner Pat\)/.test(R.stepText('backup', D(), 'L')) && !/Lee/.test(R.stepText('backup', D(), 'L')))
ok('remind text carries done-when', /Done when: Email sent/.test(R.stepText('remind', D(), 'L')))

// clean
ok('a task is required', !R.cleanDuty({}).ok)
ok('weekly needs a weekday', !R.cleanDuty({ task: 'x', cadence: 'weekly' }).ok)
eq('weekly ok', R.cleanDuty({ task: 'x', cadence: 'weekly', weekday: 4, due_time: '9:30' }).row.due_time, '09:30')
ok('bad time refused', !R.cleanDuty({ task: 'x', due_time: '25:00' }).ok)
eq('bad email dropped', R.cleanDuty({ task: 'x', owner_email: 'nope' }).row.owner_email, null)
eq('daily has no weekday', R.cleanDuty({ task: 'x', weekday: 3 }).row.weekday, null)

// Security (PR 226): Slack markup in duty text is escaped; the scrubber is applied on save.
eq('escape', R.slackEscape('a <!channel> & <http://x|y>'), 'a &lt;!channel&gt; &amp; &lt;http://x|y&gt;')
{ const t = R.stepText('remind', D({ task: 'Ping <!here>', done_when: '<https://evil|Lighthouse>' }), 'L')
  ok('no raw markup in step text', !/<!here>|<https:/.test(t) && t.includes('&lt;!here&gt;')) }
{ const c = R.cleanDuty({ task: 'Check lockbox 5530', done_when: 'code 1234 works', notes: 'n', tool: 't' }, s => s.replace(/\d{4,}/g, '####'))
  ok('scrub on save', c.ok && c.row.task === 'Check lockbox ####' && c.row.done_when === 'code #### works') }
{ const c = R.cleanDuty({ task: 'Plain' }); ok('default scrub keeps text', c.ok && c.row.task === 'Plain') }
console.log(`ops-board: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
