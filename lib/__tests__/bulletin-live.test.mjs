// node lib/__tests__/bulletin-live.test.mjs — Bulletin Live mode rules (2026-12-10).
const R = await import('../bulletin-live.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const ev = (s, a) => [{ type: 'talkroute_number', createdAt: s, description: 'Incoming call to _1 (954) 526-8998_' }, ...(a ? [{ type: 'call_forward', createdAt: a, description: 'Call answered by _Support Team_' }] : []), { type: 'call_end', createdAt: a || s, description: 'Call Ended' }]
ok('answer seconds', R.answerSeconds(ev('2026-12-10T15:00:00Z', '2026-12-10T15:00:18Z')) === 18)
ok('no answer event, no seconds', R.answerSeconds(ev('2026-12-10T15:00:00Z')) === null)
ok('median even/odd', R.median([1, 3, 2]) === 2 && R.median([1, 2, 3, 4]) === 3 && R.median([]) === null)
const now = Date.parse('2026-12-10T17:00:00Z')
const C = (id, dir, res, at, num, o = {}) => ({ id, direction: dir, result: res, call_at: at, external_number: num, ...o })
const calls = [
  C('1', 'inbound', 'answered', '2026-12-10T16:30:00Z', '+1 (305) 555-1111', { events: ev('2026-12-10T16:30:00Z', '2026-12-10T16:30:10Z'), caller_name: 'Karla' }),
  C('2', 'inbound', 'answered', '2026-12-10T14:00:00Z', '3055552222', { events: ev('2026-12-10T14:00:00Z', '2026-12-10T14:00:40Z'), caller_name: 'Karla' }),
  C('3', 'inbound', 'missed', '2026-12-10T15:00:00Z', '305-555-3333', { reservation_id: 'R3' }),
  C('4', 'inbound', 'hangup', '2026-12-10T15:10:00Z', '3055554444'),
  C('5', 'outbound', null, '2026-12-10T15:20:00Z', '+13055554444'),
  C('6', 'inbound', 'missed', '2026-12-10T13:00:00Z', '3055555555'),
  C('7', 'inbound', 'answered', '2026-12-10T13:30:00Z', '3055555555', { caller_name: '' }),
  C('8', 'inbound', 'missed', '2026-12-10T16:50:00Z', '3055553333'),
]
const s = R.callStats(calls, now)
ok('counts', s.inbound === 7 && s.answered === 3 && s.missed === 3 && s.hangup === 1 && s.outbound === 1, JSON.stringify(s))
ok('answer time median and longest', s.medianAnswerSec === 25 && s.longestAnswerSec === 40)
ok('last hour', s.lastHour === 2)
ok('by ET hour', s.byHour[11] === 2 && s.byHour.reduce((a, b) => a + b, 0) === 7)
const nb = R.notCalledBack(calls, { R3: 'Ana' }, now)
ok('called back closes it', !nb.some(x => x.number === '…4444'))
ok('answered later closes it', !nb.some(x => x.number === '…5555'))
ok('one row per number, newest', nb.length === 1 && nb[0].id === '8' && nb[0].ageMin === 10, JSON.stringify(nb))
ok('number shows last 4 only', nb.every(x => /^…\d{4}$/.test(x.number)))
ok('guest first name when matched', R.notCalledBack([C('3', 'inbound', 'missed', '2026-12-10T15:00:00Z', '305-555-3333', { reservation_id: 'R3' })], { R3: 'Ana' }, now)[0].who === 'Ana')
ok('unknown caller otherwise', nb[0].who === 'Unknown caller')
ok('answered by', JSON.stringify(R.answeredBy(calls)) === '[{"who":"Karla","n":2},{"who":"Not named","n":1}]')

// messages
const t0 = Date.parse('2026-12-10T05:00:00Z')
const m = R.messageStats([
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T14:20:00Z', human_first_ms: 120000, sla_due_at: '2026-12-10T15:00:00Z' },
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T15:30:00Z', human_first_ms: 360000, sla_due_at: '2026-12-10T15:00:00Z' },
  { last_guest_at: '2026-12-10T16:00:00Z', last_host_at: '2026-12-10T12:00:00Z', awaiting: true, sla_due_at: '2026-12-10T16:30:00Z' },
  { last_guest_at: '2026-12-10T16:50:00Z', awaiting: true, sla_due_at: '2026-12-10T17:50:00Z' },
  { last_guest_at: '2026-12-09T14:00:00Z', last_host_at: '2026-12-09T14:01:00Z', human_first_ms: 1, sla_due_at: '2026-12-09T15:00:00Z' },
], t0, now)
ok('median first reply in minutes', m.medianFirstMin === 4, JSON.stringify(m))
ok('SLA: in time / replied + past due; not-yet-due waits are left out', m.withinSla === 33 && m.slaCount === 3)

// people
const P = R.peopleNow({
  tasks: [{ assignee: 'Karla Valle', name: 'Departure Clean', unit: 'Eden 2', started_at: '2026-12-10T16:20:00Z' }],
  punches: [{ name: 'Karla Valle', open: true }, { name: 'Bo Lee', open: true }, { name: 'Cy Done', open: false }],
  shifts: [{ name: 'Di Late', startAt: '2026-12-10T16:00:00Z', endAt: '2026-12-10T22:00:00Z' }, { name: 'Ed Later', startAt: '2026-12-10T20:00:00Z' }, { name: 'karla valle', startAt: '2026-12-10T13:00:00Z' }],
}, now)
const st = n => (P.find(p => p.name.toLowerCase().startsWith(n.toLowerCase())) || {}).status
ok('working with task, unit and minutes', st('Karla') === 'working' && P[0].minutes === 40 && /Eden 2/.test(P[0].detail))
ok('one row per person across sources', P.filter(p => /karla/i.test(p.name)).length === 1)
ok('available, never idle', st('Bo') === 'available' && !P.some(p => /idle/i.test(p.detail)))
ok('not in yet', st('Di') === 'not_in')
ok('done', st('Cy') === 'done')
ok('later shift not listed', !st('Ed'))
ok('order: working, available, not in, done', P.map(p => p.status).join() === 'working,available,not_in,done')

// live dot
ok('green when fresh', R.liveTone([{ source: 'Calls', at: '2026-12-10T16:55:00Z' }], now).tone === 'green')
ok('amber names the old source', JSON.stringify(R.liveTone([{ source: 'Calls', at: '2026-12-10T16:55:00Z' }, { source: 'Messages', at: '2026-12-10T16:30:00Z' }], now).old) === '["Messages"]')

// audit fixes (2026-12-10)
{
  const Q = R.peopleNow({
    tasks: [
      { assigneeId: '11', assignee: 'Maribel Ruiz', name: 'Departure Clean', unit: 'Eden 2', started_at: '2026-12-10T16:00:00Z', finished_at: '2026-12-10T16:40:00Z' },
      { assigneeId: '11', assignee: 'Maribel Ruiz', name: 'Departure Clean', unit: 'Eden 3', started_at: '2026-12-10T16:45:00Z', finished_at: null },
      { assigneeId: '11', assignee: 'Maribel R.', name: 'Departure Clean', unit: 'Eden 4', started_at: null, finished_at: null },
      { assigneeId: '11', assignee: 'Maribel Ruiz', name: 'Departure Clean', unit: 'Eden 9', status: 'deleted', started_at: null, finished_at: null },
      { assigneeId: '22', assignee: 'Opal 1', name: 'Clean', unit: 'Rustic 1', started_at: '2026-12-10T16:30:00Z', finished_at: null },
      { assigneeId: '23', assignee: 'Opal 2', name: 'Clean', unit: 'Rustic 2', started_at: null, finished_at: null },
      { assigneeId: '30', assignee: 'Zoe Ng', name: 'Clean', unit: 'Capri 1', started_at: '2026-12-10T14:00:00Z', finished_at: '2026-12-10T15:00:00Z' },
    ],
    punches: [{ name: 'Lu Break', open: false }, { name: 'Al Gone', open: false }],
    shifts: [{ name: 'Lu Break', startAt: '2026-12-10T13:00:00Z', endAt: '2026-12-10T22:00:00Z' }, { name: 'Al Gone', startAt: '2026-12-10T08:00:00Z', endAt: '2026-12-10T16:00:00Z' }],
    agencyOf: n => /^opal/i.test(n) ? 'Opal' : null,
  }, now)
  const g = n => Q.find(p => p.name.startsWith(n)) || {}
  ok('one person per Breezeway id (two spellings)', Q.filter(p => /maribel/i.test(p.name)).length === 1)
  ok('all of today, deleted dropped: 1 of 3 done', g('Maribel').total === 3 && g('Maribel').done === 1 && /1 of 3 done/.test(g('Maribel').detail), g('Maribel').detail)
  ok('working shows the running task', g('Maribel').status === 'working' && /Eden 3/.test(g('Maribel').detail))
  ok('agency crew is one card', g('Opal').team === true && g('Opal').name === 'Opal team' && Q.filter(p => /opal/i.test(p.name)).length === 1 && /1 working/.test(g('Opal').detail), JSON.stringify(g('Opal')))
  ok('punched out mid-shift = on break', g('Lu').status === 'break')
  ok('punched out after shift = done', g('Al').status === 'done')
  ok('all tasks finished, no punch = done', g('Zoe').status === 'done' && g('Zoe').detail === 'All 1 done')
}
{
  const t0b = Date.parse('2026-12-10T05:00:00Z')
  const gaps = R.replyGapsToday([
    { conversation_id: 'a', sender: 'guest', sent_at: '2026-12-10T15:00:00Z' },
    { conversation_id: 'a', sender: 'guest', sent_at: '2026-12-10T15:02:00Z' },
    { conversation_id: 'a', sender: 'host', is_automated: true, sent_at: '2026-12-10T15:01:00Z' },
    { conversation_id: 'a', sender: 'host', is_automated: false, sent_at: '2026-12-10T15:06:00Z' },
    { conversation_id: 'b', sender: 'guest', sent_at: '2026-12-09T22:00:00Z' },
    { conversation_id: 'b', sender: 'host', sent_at: '2026-12-10T13:00:00Z' },
    { conversation_id: 'c', sender: 'guest', sent_at: '2026-12-10T16:00:00Z' },
  ], t0b)
  ok('today gaps: wait from first guest msg, automated ignored, yesterday and unanswered left out', gaps.length === 1 && gaps[0] === 6 * 60000, JSON.stringify(gaps))
  ok('messageStats uses today gaps when given', R.messageStats([], t0b, now, [60000, 180000, 300000]).medianFirstMin === 3)
}

// person cards for the screensaver (mockup scene 3, 2026-12-10)
{
  const C = R.peopleNow({
    tasks: [
      { assigneeId: '5', assignee: 'Yari Bel', name: 'Departure Clean', unit: 'Eden 1206', started_at: '2026-12-10T16:32:00Z', finished_at: null, dept: 'housekeeping' },
      { assigneeId: '5', assignee: 'Yari Bel', name: 'Clean', unit: 'Eden 902', started_at: null, finished_at: null, at: '13:00:00' },
      { assigneeId: '5', assignee: 'Yari Bel', name: 'Clean', unit: 'Eden 1408', started_at: null, finished_at: null, at: '11:00:00' },
      { assigneeId: '5', assignee: 'Yari Bel', name: 'Clean', unit: 'Eden 3', started_at: null, finished_at: null },
      { assigneeId: '6', assignee: 'Mo Fix', name: 'AC check', unit: 'Botanica 118', started_at: null, finished_at: null, at: '10:30:00', dept: 'maintenance' },
    ],
    punches: [{ name: 'Mo Fix', open: true }], shifts: [{ name: 'Kay Desk', startAt: '2026-12-10T14:00:00Z', endAt: '2026-12-10T22:00:00Z' }],
    roleOf: n => /^mo/i.test(n) ? 'Maintenance lead' : null,
  }, now)
  const y = C.find(p => p.name === 'Yari Bel'), mo = C.find(p => p.name === 'Mo Fix'), kay = C.find(p => p.name === 'Kay Desk')
  ok('card: task in progress', y.task === 'Departure Clean · Eden 1206' && y.startedAt === '2026-12-10T16:32:00Z')
  ok('card: next 2 in time order, untimed last', JSON.stringify(y.next.map(n => n.label)) === JSON.stringify(['Clean · Eden 1408', 'Clean · Eden 902']))
  ok('card: role from Breezeway department', y.role === 'Housekeeping')
  ok('card: staff title wins over department', mo.role === 'Maintenance lead')
  ok('card: available keeps its next task', mo.status === 'available' && mo.next[0].at === '10:30:00')
  ok('card: not in yet carries the shift start', kay.status === 'not_in' && kay.shiftStart === '2026-12-10T14:00:00Z')
  ok('taskTime', R.taskTime('16:00:00') === '4:00' && R.taskTime('09:30') === '9:30' && R.taskTime(null) === '' && R.taskTime('00:15:00') === '12:15')
}
console.log(`bulletin-live: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
