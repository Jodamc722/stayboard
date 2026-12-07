// node lib/__tests__/eve-learning.test.mjs
// THE LEARNING TAB (Jon, 2026-11-30): three teams teach Eve, and teaching is a weekly KPI a person.
const { DEFAULT_LEARNING, normLearning, teamOfRole, weekStartET, teamsOfTopic, teamOfRoom, pickFor, tally, shortName, TEAM_LABEL, etMidnight, weekOf, dayOf, eventsIn, partsText, boardLines, isNarration, factWorth, isYesNo, dealFor } = await import('../eve/learning-rules.ts')
const { sopText, isSopSource, teamsOfSop, isRecordsSource, recordsLines, recordsNote } = await import('../eve/sop-text.ts')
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


// THE REBUILD (2026-11-30): one pile of cards, dealt to one person
eq('who posts what where is not a lesson', [
  isNarration('Karla Valle posts a supervisor highlights list by building, naming the owner of each open item.'),
  isNarration('Roberto Chiriboga updates housekeeping task assignments in the system and posts the changes in the channel.'),
  isNarration('The housekeeping assignments for the next day are posted in this channel by Karla Valle.'),
  isNarration('Roof leaks are diagnosed by sending the roofer up first; the quote is then passed to the owner.'),
  isNarration('Unit purchases are made by following the standard procedure: inform the owner chat first.'),
], [true, true, true, false, false])
const NOW = Date.parse('2026-11-30T12:00:00Z')
eq('a rule is worth more than an observation, a narration is worth nothing, an old line less', [
  factWorth({ kind: 'rule', text: 'Guests at Elser register at the front desk.', at: '2026-11-20' }, NOW),
  factWorth({ kind: 'fact', text: 'The pool at Capri closes at 9 pm.', at: '2026-11-20' }, NOW),
  factWorth({ kind: 'rule', text: 'Karla Valle posts the assignments in this channel.', at: '2026-11-20' }, NOW),
  factWorth({ kind: 'decision', text: 'Late checkout is 1 pm at most.', at: '2026-08-01' }, NOW),
], [3, 1, 0, 2])
eq('a question that takes yes or no', [isYesNo('Karla told me in chat: "x". Should I treat that as a standing rule everywhere?'), isYesNo('What time is checkout at Botanica?'), isYesNo('Is PTE needed for a departure clean?')], [true, false, true])
const pile = [
  { id: 'q-guest', type: 'q', teams: ['ccs'], at: '2026-11-28' },
  { id: 'q-sched', type: 'q', teams: ['ops'], at: '2026-11-29' },
  { id: 'q-clash', type: 'q', teams: [], at: '2026-11-30', adminOnly: true },
  { id: 'sop-ccs', type: 'sop', teams: ['ccs'], at: '2026-11-30' },
  { id: 'sop-any', type: 'sop', teams: [], at: '2026-11-30' },
  { id: 'heard-rule', type: 'heard', teams: ['ccs'], at: '2026-11-30', worth: 3 },
  { id: 'heard-noise', type: 'heard', teams: ['ccs'], at: '2026-11-30', worth: 0 },
  { id: 'heard-ops', type: 'heard', teams: ['ops'], at: '2026-11-30', worth: 3, passedTo: 'ana@stay.com' },
  { id: 'sop-skipped', type: 'sop', teams: ['ccs'], at: '2026-11-30', skips: ['Ana@stay.com'] },
  { id: 'sop-given-away', type: 'sop', teams: ['ccs'], at: '2026-11-30', passedTo: 'ben@stay.com' },
]
eq('customer care: what was handed over, then her questions, the SOPs, what she heard; never noise, never another team\'s, never a clash', dealFor({ email: 'ana@stay.com', team: 'ccs' }, pile, 20).map(c => c.id), ['heard-ops', 'q-guest', 'sop-ccs', 'sop-any', 'heard-rule'])
eq('ops gets its own and what anyone can answer', dealFor({ email: 'ben@stay.com', team: 'ops' }, pile, 20).map(c => c.id), ['sop-given-away', 'q-sched', 'sop-any'])
eq('admin sees every team\'s and the clash; noise is still left out', dealFor({ email: 'jon@stay.com', team: 'admin', admin: true }, pile, 20).map(c => c.id).sort(), ['heard-ops', 'heard-rule', 'q-clash', 'q-guest', 'q-sched', 'sop-any', 'sop-ccs', 'sop-given-away', 'sop-skipped'].sort())
eq('the limit holds', dealFor({ email: 'ana@stay.com', team: 'ccs' }, pile, 2).length, 2)

// THE COMPANY SOPs
eq('an SOP page as text she can split on its headings', sopText('<h3>Purpose</h3>\n<p>When a guest leaves belongings&nbsp;&amp; more.</p><h3>Found Items</h3><ol><li>Take a picture.</li><li>Label it &ldquo;x&rdquo;</li></ol>'), '## Purpose\n\nWhen a guest leaves belongings & more.\n\n## Found Items\n\n- Take a picture.\n\n- Label it "x"')
eq('which team is asked about which SOP', [teamsOfSop('SOP: Start & End of CCS Shift', 'sops:1 · v1 · SOP, Operations'), teamsOfSop('SOP: Claims', 'sops:1 · v1 · SOP, Finance'), teamsOfSop('SOP: Lost and Found', 'sops:1 · v1 · Operations'), teamsOfSop('SOP: Bed Bugs', 'sops:1 · v1 · Safety & Security'), teamsOfSop('New Client & Listing Onboarding', 'sops:1 · v1 · Onboarding'), teamsOfSop('Brand Standard: Team Communication (Slack)', 'sops:1 · v1 · Tools & Systems')], [['ccs'], ['ccs', 'admin'], ['ops', 'ccs'], ['ops'], ['admin'], []])
eq('only a document brought in from the SOPs waits for the team', [isSopSource('sops:abc · v2 · SOP'), isSopSource('Departure Clean Checklist.md'), isSopSource(null)], [true, false, false])


// LEARNED FROM THE RECORDS (2026-12-01)
eq('a records study is told apart from an SOP and from an upload', [isRecordsSource('records:guest-care · Sep 2 to Nov 30, 2026'), isRecordsSource('sops:abc · v2'), isRecordsSource('notes.md'), isSopSource('records:guest-care')], [true, false, false, false])
const study = ['# From the records: guest care', '', 'Intro sentence that is not a bullet.', '', '## What we tell guests', '- Standard check-in is 4:00 PM and checkout is 11:00 AM.', '- too short', '* Early check-in is never sold; it depends on housekeeping on the day.', '', '## Where the records show we fall short', '- Seven of 29 Airbnb claims were filed after day 14.'].join('\n')
eq('every bullet is one line she holds, with its section; only what we tell or do is a rule, the rest is insight', recordsLines(study + '\n## How fast and how much\n- The first human reply comes in a median of 4.6 minutes.'), [
  { section: 'What we tell guests', text: 'Standard check-in is 4:00 PM and checkout is 11:00 AM.', kind: 'rule' },
  { section: 'What we tell guests', text: 'Early check-in is never sold; it depends on housekeeping on the day.', kind: 'rule' },
  { section: 'Where the records show we fall short', text: 'Seven of 29 Airbnb claims were filed after day 14.', kind: 'insight' },
  { section: 'How fast and how much', text: 'The first human reply comes in a median of 4.6 minutes.', kind: 'insight' },
])
eq('an SOP line that leans on a tool the records no longer show gets a note; any other line gets none', [!!recordsNote('Add a Host Notes entry in Hostaway listing the refund amount.'), !!recordsNote('Create an Asana task for every glitch reported on a call.'), recordsNote('The pet fee is $100 per pet.')], [true, true, null])

// 2026-12-07: what she read in the team's replies is dealt with the SOP lines, two-ways first.
{
  const mk = (id, type, worth, fromReplies = false) => ({ id, type, teams: ['ccs'], at: '2026-12-01T00:00:00Z', passedTo: null, skips: [], worth, fromReplies })
  const dealt = dealFor({ email: 'a@x', team: 'ccs' }, [mk('sop1', 'sop'), mk('reply', 'heard', 3, true), mk('twoways', 'heard', 4, true), mk('chatter', 'heard', 2)], 10).map(c => c.id)
  ok('a line the team answers two ways comes before a written SOP, and chatter comes last', dealt[0] === 'twoways' && dealt.indexOf('reply') < dealt.indexOf('sop1') && dealt[dealt.length - 1] === 'chatter')
}

// 2026-12-07: what a sitting is made of.
{
  const { isDocHousekeeping, tapsFirst } = await import('../eve/learning-rules.ts')
  ok('a question about where a file is, is not dealt', isDocHousekeeping("Where is the referenced 'SOP: HERE' document, which the text says should be moved into this file?"))
  ok('a question about the work is', !isDocHousekeeping('Does the $350 refund approval limit apply to the gifts, partial refunds, and full refunds listed in the SOP\'s solution options?') && !isDocHousekeeping('Which properties have pet waste stations?') && !isDocHousekeeping('What counts as a critical amenity that requires an immediate call?'))
  eq('a sitting opens with taps, one typed question after every four', tapsFirst(['Q1', 'a', 'b', 'Q2', 'c', 'd', 'e', 'f', 'g', 'h'], x => x[0] !== 'Q'), ['a', 'b', 'c', 'd', 'Q1', 'e', 'f', 'g', 'h', 'Q2'])
  eq('nothing but typed questions is left as it is', tapsFirst(['Q1', 'Q2'], x => x[0] !== 'Q'), ['Q1', 'Q2'])
}

console.log(`eve-learning: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
