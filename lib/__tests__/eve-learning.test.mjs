// node lib/__tests__/eve-learning.test.mjs
// THE LEARNING TAB (Jon, 2026-11-30): three teams teach Eve, and teaching is a weekly KPI a person.
const { DEFAULT_LEARNING, normLearning, teamOfRole, weekStartET, teamsOfTopic, teamOfRoom, pickFor, tally, shortName, TEAM_LABEL, etMidnight, weekOf, dayOf, eventsIn, partsText, boardLines } = await import('../eve/learning-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// the setting
eq('no setting: five a week', normLearning(null).target, 5)
eq('a bad target falls back', [normLearning({ target: 0 }).target, normLearning({ target: 'x' }).target, normLearning({ target: 8 }).target], [5, 5, 8])
eq('roles can be replaced per team, the rest keep their default', [normLearning({ roles: { ops: ['OPS', 'supervisor'] } }).roles.ops, normLearning({ roles: { ops: ['x'] } }).roles.ccs], [['ops', 'supervisor'], ['cs', 'cs_manager', 'ccs']])

// who is on which team
const C = DEFAULT_LEARNING
eq('customer care roles', [teamOfRole(C, 'cs'), teamOfRole(C, 'CS_Manager')], ['ccs', 'ccs'])
eq('ops roles', [teamOfRole(C, 'ops'), teamOfRole(C, 'maintenance'), teamOfRole(C, 'manager')], ['ops', 'ops', 'ops'])
eq('admin roles', [teamOfRole(C, 'admin'), teamOfRole(C, 'sales'), teamOfRole(C, null, 'admin')], ['admin', 'admin', 'admin'])
eq('a viewer has no team', [teamOfRole(C, 'partner_viewer'), teamOfRole(C, null, 'member'), teamOfRole(C, '')], [null, null, null])
eq('labels', [TEAM_LABEL.ccs, TEAM_LABEL.ops, TEAM_LABEL.admin], ['Customer Care', 'Ops', 'Admin'])

// the week starts Monday, midnight Eastern
eq('a Monday is its own week', weekStartET(new Date('2026-11-30T14:00:00Z')), { ymd: '2026-11-30', iso: '2026-11-30T05:00:00.000Z' })
eq('Sunday night still belongs to the week before', weekStartET(new Date('2026-12-07T03:30:00Z')).ymd, '2026-11-30')
eq('Monday 12:01 AM Eastern starts the new one', weekStartET(new Date('2026-12-07T05:01:00Z')).ymd, '2026-12-07')
eq('in summer midnight Eastern is 04:00 UTC', weekStartET(new Date('2026-07-15T18:00:00Z')), { ymd: '2026-07-13', iso: '2026-07-13T04:00:00.000Z' })

// routing
eq('topics', [teamsOfTopic('schedule'), teamsOfTopic('guest'), teamsOfTopic('ota'), teamsOfTopic('other')], [['ops'], ['ccs'], ['ccs', 'admin'], []])
eq('rooms', [teamOfRoom('#vr-customercareteam'), teamOfRoom('#vr-broward-housekeeping'), teamOfRoom('#vr-miami-maintenance'), teamOfRoom('#owner-relations')], ['ccs', 'ops', 'ops', 'admin'])
eq('the short room names the rows carry', [teamOfRoom('Broward HK'), teamOfRoom('17West maint'), teamOfRoom('North — Capri / Lucerne / Amrit (vendor) HK')], ['ops', 'ops', 'ops'])
eq('no room: the words decide', [teamOfRoom('', 'Guests at Elser get a refund when the A/C is out'), teamOfRoom(null, 'Cleaners bring their own linen bags'), teamOfRoom('', 'The owner statement goes out on the 10th'), teamOfRoom('', 'Hello')], ['ccs', 'ops', 'admin', null])

const items = [
  { id: 'a', teams: ['ops'], at: '2026-11-01' },
  { id: 'b', teams: ['ccs'], at: '2026-11-20' },
  { id: 'c', teams: [], at: '2026-11-10' },
  { id: 'd', teams: ['ccs', 'admin'], at: '2026-11-05' },
  { id: 'e', teams: [], at: '2026-11-25' },
]
eq('customer care: theirs first (newest first), then anyone\'s; never ops alone', pickFor('ccs', items, 10).map(x => x.id), ['b', 'd', 'e', 'c'])
eq('ops: theirs, then anyone\'s', pickFor('ops', items, 10).map(x => x.id), ['a', 'e', 'c'])
eq('admin sees everything, theirs first', pickFor('admin', items, 10).map(x => x.id), ['d', 'e', 'c', 'b', 'a'])
eq('the limit holds', pickFor('ccs', items, 2).map(x => x.id), ['b', 'd'])
eq('what a person set aside stays aside', pickFor('ccs', items, 10, ['b', 'e']).map(x => x.id), ['d', 'c'])

// the count
const roster = [
  { email: 'Ana@stay.com', name: 'Ana Lopez', team: 'ccs' },
  { email: 'ben@stay.com', name: 'Ben Ruiz', team: 'ccs' },
  { email: 'cy@stay.com', name: 'Cy Diaz', team: 'ops' },
  { email: 'di@stay.com', name: 'Di Park', team: 'admin' },
]
const ev = (by, kind) => ({ by, kind, at: '2026-11-30T15:00:00Z' })
const T = tally([
  ev('ana@stay.com', 'answer'), ev('ANA@stay.com', 'lesson'), ev('ana@stay.com', 'confirm'), ev('ana@stay.com', 'reject'), ev('ana@stay.com', 'lesson'),
  ev('cy@stay.com', 'lesson'), ev('stranger@x.com', 'lesson'),
], roster, 5)
const ana = T.people.find(p => p.email === 'ana@stay.com')
eq('five of any kind meets the week', [ana.answers, ana.lessons, ana.checks, ana.total, ana.met], [1, 2, 2, 5, true])
eq('nobody is left off the board for a zero', T.people.map(p => [p.name, p.total]), [['Ana Lopez', 5], ['Cy Diaz', 1], ['Ben Ruiz', 0], ['Di Park', 0]])
eq('customer care: 5 of 10, one of two people there', T.teams[0], { team: 'ccs', label: 'Customer Care', people: 2, met: 1, taught: 5, target: 10 })
eq('ops and admin', [T.teams[1].taught, T.teams[1].target, T.teams[2].met], [1, 5, 0])
eq('teaching from off the roster is counted apart', T.others, 1)
eq('one person listed twice is one row', tally([], roster.concat([{ email: 'ana@stay.com', name: 'Ana L', team: 'ops' }]), 5).people.length, 4)

eq('names', [shortName('Maria Fernanda Segura', 'm@x.com'), shortName('', 'karla.valle@stay.com'), shortName(null, '')], ['Maria F.', 'Karla Valle', 'Someone'])
eq('a mailbox name is tidied', [shortName('', 'guillermo.stayhospitality@gmail.com'), shortName('', 'rhyosenis575@gmail.com'), shortName('', '575@x.com')], ['Guillermo', 'Rhyosenis', 'Someone'])

// SCORECARDS: the teaching week that holds a day, and the board
eq('midnight Eastern, winter and summer', [etMidnight('2026-12-01'), etMidnight('2026-07-15')], ['2026-12-01T05:00:00.000Z', '2026-07-15T04:00:00.000Z'])
eq('a Sunday belongs to the week that is closing', weekOf('2026-11-29'), { ymd: '2026-11-23', iso: '2026-11-23T05:00:00.000Z', endYmd: '2026-11-29', endIso: '2026-11-30T05:00:00.000Z', prevYmd: '2026-11-16', prevIso: '2026-11-16T05:00:00.000Z' })
eq('a Monday opens its own', [weekOf('2026-11-30').ymd, weekOf('2026-11-30').endYmd, weekOf('2026-11-30').prevYmd], ['2026-11-30', '2026-12-06', '2026-11-23'])
eq('the week the clocks change is still Monday to Monday', [weekOf('2026-11-01').iso, weekOf('2026-11-01').endIso], ['2026-10-26T04:00:00.000Z', '2026-11-02T05:00:00.000Z'])
eq('one day', dayOf('2026-11-30'), { iso: '2026-11-30T05:00:00.000Z', endIso: '2026-12-01T05:00:00.000Z' })
const evs = [{ by: 'a', kind: 'answer', at: '2026-11-30T04:59:59Z' }, { by: 'a', kind: 'answer', at: '2026-11-30T05:00:00Z' }, { by: 'a', kind: 'lesson', at: '2026-12-01T04:59:00Z' }, { by: 'a', kind: 'lesson', at: '2026-12-01T05:00:00Z' }, { by: 'a', kind: 'lesson', at: 'not a date' }]
eq('a window takes its start and leaves its end', eventsIn(evs, '2026-11-30T05:00:00.000Z', '2026-12-01T05:00:00.000Z').length, 2)
eq('what a count is made of', [partsText({ answers: 2, lessons: 1, checks: 3 }), partsText({ answers: 0, lessons: 0, checks: 1 }), partsText({ answers: 0, lessons: 0, checks: 0 })], ['2 answers · 1 lesson · 3 checks', '1 check', ''])
const B = tally([ev('ana@stay.com', 'answer'), ev('ana@stay.com', 'lesson'), ev('cy@stay.com', 'lesson'), ev('cy@stay.com', 'confirm'), ev('ben@stay.com', 'reject')], roster, 5)
const week = boardLines(B, { 'ana@stay.com': 5, 'di@stay.com': 2 }, true)
eq('equal counts share a rank, the next one skips', week.ranked.map(l => [l.name, l.rank, l.total]), [['Ana Lopez', 1, 2], ['Cy Diaz', 1, 2], ['Ben Ruiz', 3, 1]])
eq('the other period rides along', [week.ranked[0].other, week.ranked[1].other, week.unranked[0].other], [5, 0, 2])
eq('on the week a zero is listed, unranked', week.unranked.map(l => [l.name, l.rank, l.total]), [['Di Park', null, 0]])
eq('on one day it is left out', boardLines(B, {}, false).unranked, [])
eq('a line says what it is made of and whose team', [week.ranked[1].parts, week.ranked[1].team], ['1 lesson · 1 check', 'ops'])

console.log(`eve-learning: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
