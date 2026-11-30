// node lib/__tests__/schedule-study.test.mjs
// THE SCHEDULE STUDY (Jon, 2026-11-30): who works which days, what they do, where, when, in what
// order — and a day and a week drafted from it.
const R = await import('../schedule-study-rules.ts')
const { studySchedule, studyLines, personLine, roleOf, orderCleans, dayTimeline, draftWeek, weekText, whoKey, clock, median, quantile, shiftYmd, DOW, dayOffMentions, clockedPattern, withSignals, evidenceLine } = R
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// small helpers
eq('median, odd and even', [median([3, 1, 2]), median([1, 2, 3, 4]), median([])], [2, 2.5, null])
eq('quantile', [quantile([1, 2, 3, 4, 5], 0.9), quantile([], 0.5)], [4.6, null])
eq('one key per person whatever the typing', [whoKey('  vilma   martinez '), whoKey('Vilma Martínez'), whoKey('Gehron  Regis')], ['vilma martinez', 'vilma martinez', 'gehron regis'])
eq('clock', [clock(660), clock(0), clock(13 * 60 + 5), clock(null)], ['11:00 AM', '12:00 AM', '1:05 PM', ''])
eq('a day forward and back', [shiftYmd('2026-11-30', 1), shiftYmd('2026-03-01', -1)], ['2026-12-01', '2026-02-28'])

// what a person is, from what they finish
eq('mostly cleans is a cleaner', roleOf({ clean: 60, inspection: 20, maintenance: 5, other: 15 }, false), 'cleaner')
eq('mostly repairs is maintenance', roleOf({ clean: 0, inspection: 18, maintenance: 299, other: 92 }, false), 'maintenance')
eq('mostly inspections is a supervisor', roleOf({ clean: 3, inspection: 147, maintenance: 72, other: 102 }, false), 'supervisor')
eq('a vendor crew is a vendor whatever it does', roleOf({ clean: 80, inspection: 0, maintenance: 0, other: 0 }, true), 'vendor')

// ── a four-week window: Mon 2026-11-02 … Sun 2026-11-29 ──
const FROM = '2026-11-02', TO = '2026-11-29'
const tasks = []
const add = (who, date, kind, building, market, startMin, minutes, extra = {}) => tasks.push({ who, date, kind, name: extra.name || (kind === 'clean' ? 'Departure Clean Checklist' : kind === 'inspection' ? 'Unit Check: ' + building : 'Fix'), startMin, endMin: startMin == null ? null : startMin + minutes, building, market, unit: extra.unit || building + ' 1', bedrooms: extra.bedrooms ?? 0, turn: !!extra.turn, vendor: extra.vendor || null })
// Ana cleans Eden every Sunday, Monday and Tuesday: a unit check at 9:30, then the turn first, one building at a time.
for (let w = 0; w < 4; w++) for (const off of [6, 0, 1]) {          // Sun, Mon, Tue of each week
  const d = shiftYmd(FROM, w * 7 + (off === 6 ? 6 : off))
  add('ana  lopez', d, 'inspection', 'Eden', 'Broward', 570, 20)
  add('ana  lopez', d, 'clean', 'Eden', 'Broward', 660, 80, { unit: 'Eden 2', turn: true })
  add('ana  lopez', d, 'clean', 'Eden', 'Broward', 746, 80, { unit: 'Eden 1' })
  add('ana  lopez', d, 'clean', 'Hendricks', 'Broward', 861, 90, { unit: 'Hendricks 4', bedrooms: 1 })
}
// Ben cleans 17WEST Thursday to Saturday.
for (let w = 0; w < 4; w++) for (const off of [3, 4, 5]) {
  const d = shiftYmd(FROM, w * 7 + off)
  add('Ben Ruiz', d, 'clean', '17WEST', 'Miami', 690, 100, { unit: '17WEST 301', bedrooms: 2 })
  add('Ben Ruiz', d, 'clean', '17WEST', 'Miami', 800, 100, { unit: '17WEST 302', bedrooms: 2, turn: true })
}
// Gus fixes things in Broward Monday to Friday.
for (let w = 0; w < 4; w++) for (const off of [0, 1, 2, 3, 4]) { const d = shiftYmd(FROM, w * 7 + off); for (let i = 0; i < 5; i++) add('Gus Paz', d, 'maintenance', 'Eden', 'Broward', 600 + i * 70, 50) }
// A vendor crew and somebody who only came twice.
for (let w = 0; w < 4; w++) add('Opal Works', shiftYmd(FROM, w * 7 + 2), 'clean', 'Capri', 'North', 840, 60, { vendor: 'Opal Works' })
for (let w = 0; w < 3; w++) add('Opal Works', shiftYmd(FROM, w * 7 + 4), 'clean', 'Capri', 'North', 840, 60, { vendor: 'Opal Works' })
add('Temp Person', FROM, 'clean', 'Eden', 'Broward', 700, 60); add('Temp Person', shiftYmd(FROM, 1), 'clean', 'Eden', 'Broward', 700, 60)
add('Old One', '2026-10-01', 'clean', 'Eden', 'Broward', 700, 60)   // outside the window

const S = studySchedule(tasks, { from: FROM, to: TO, asOf: 'now' })
eq('the window', [S.from, S.to, S.weeks], [FROM, TO, 4])
ok('tasks outside the window are not read', S.tasks === tasks.length - 1)
eq('people with three days or more, most days first', S.people.map(p => p.name), ['Gus Paz', 'Ana Lopez', 'Ben Ruiz', 'Opal Works'])
const ana = S.people.find(p => p.name === 'Ana Lopez'), ben = S.people.find(p => p.name === 'Ben Ruiz'), gus = S.people.find(p => p.name === 'Gus Paz'), opal = S.people.find(p => p.name === 'Opal Works')
eq('roles', [ana.role, ben.role, gus.role, opal.role], ['cleaner', 'cleaner', 'maintenance', 'vendor'])
eq('the days she works', ana.usualDays, ['Sun', 'Mon', 'Tue'])
eq('the days she is off', ana.usualOff, ['Wed', 'Thu', 'Fri', 'Sat'])
eq('every week on those days', [ana.weekdays[0], ana.weekdays[1], ana.weekdays[2], ana.weekdays[3]], [1, 1, 1, 0])
eq('three days a week, three cleans a day', [ana.daysPerWeek, ana.cleansPerDay, ana.maxCleans], [3, 3, 3])
eq('her day starts with the check and ends with the last clean', [clock(ana.startsAt), clock(ana.endsAt)], ['9:30 AM', '3:51 PM'])
eq('where she works', ana.buildings.map(b => b.name), ['Eden', 'Hendricks'])
eq('what else she does', ana.otherWork, ['Unit Check'])
eq('markets', [ana.market, ben.market, gus.market], ['Broward', 'Miami', 'Broward'])
ok('everyone seen in the last three weeks is active', S.people.every(p => p.active))
eq('maintenance works the weekdays', gus.usualDays, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])

const P = S.practice
eq('the turn goes first on 24 of 36 pairs', P.turnFirstPct, 67)
eq('one building at a time', P.blockPct, 100)
eq('minutes between cleans, inside a building and moving', [P.gapSameMin, P.gapMoveMin], [8, 35])
eq('minutes a clean by size', [P.minutesByBeds.Broward.studio.med, P.minutesByBeds.Broward['1'].med, P.minutesByBeds.Miami['2'].med], [80, 90, 100])
eq('turns done by four', P.turnsBy4Pct, { Broward: 100, Miami: 100 })
eq('when the first clean starts', [clock(P.firstCleanStart.Broward), clock(P.firstCleanStart.Miami)], ['11:00 AM', '11:30 AM'])
eq('cleans a person a day', [P.cleansPerPersonDay.Broward.med, P.cleansPerPersonDay.Miami.med], [3, 2])
eq('Broward cleans by weekday, Sunday first', P.demandByDow.Broward, [3, 3.3, 3.3, 0, 0, 0, 0])
eq('Broward people by weekday', P.peopleByDow.Broward, [1, 1.3, 1.3, 0, 0, 0, 0])
eq('Miami cleans by weekday', P.demandByDow.Miami, [0, 0, 0, 0, 2, 2, 2])
ok('the vendor crew is not in the in-house numbers', !P.demandByDow.North)
eq('before eleven', [P.before11.inspection, P.before11.maintenance, P.before11.clean], [0.38, 0.63, 0])
eq('buildings worked together', P.pairs, [{ a: 'Eden', b: 'Hendricks', n: 12 }])
ok('the study reads as sentences', S.lines.length >= 5 && S.lines.some(l => /One building at a time/.test(l)) && S.lines.some(l => /Same-day turns first/.test(l)) && S.lines.some(l => /^Broward: /.test(l)))
ok('a person in a sentence', /Ana Lopez \(cleaner, Broward\): works Sun Mon Tue; 3 cleans a day \(most 3\); Eden 75%, Hendricks 25%; 9:30 AM to 3:51 PM/.test(personLine(ana)))
ok('the study never ends a sentence on nothing', studyLines(S).every(l => l.trim().length > 20))

// A person not seen for three weeks is not active
const stale = studySchedule(tasks.filter(t => t.who !== 'Ben Ruiz' || t.date <= '2026-11-07'), { from: FROM, to: TO })
ok('gone three weeks is not active', stale.people.find(p => p.name === 'Ben Ruiz').active === false)

// ── a day in the order the team runs one ──
const day = [
  { key: 'a', unit: 'Eden 2104', building: 'Eden', turn: false, minutes: 80 },
  { key: 'b', unit: 'Hendricks 3', building: 'Hendricks', turn: true, minutes: 90, due: 960 },
  { key: 'c', unit: 'Eden 1203', building: 'Eden', turn: true, minutes: 80, due: 900 },
  { key: 'd', unit: 'Eden 1107', building: 'Eden', turn: false, minutes: 80 },
  { key: 'e', unit: 'Hendricks 10', building: 'Hendricks', turn: false, minutes: 90 },
]
eq('the earliest arrival\'s building first, turns first inside it, then unit order', orderCleans(day).map(c => c.key), ['c', 'd', 'a', 'b', 'e'])
eq('no turns: the bigger building first', orderCleans(day.map(c => ({ ...c, turn: false }))).map(c => c.building), ['Eden', 'Eden', 'Eden', 'Hendricks', 'Hendricks'])
eq('nothing to order', orderCleans([]), [])
const tl = dayTimeline(orderCleans(day), { startMin: 540, gapSame: 6, gapMove: 35 })
eq('cleans start at eleven even when the shift starts at nine', clock(tl[0].start), '11:00 AM')
eq('the day, timed', tl.map(c => [c.key, clock(c.start), clock(c.end)]), [['c', '11:00 AM', '12:20 PM'], ['d', '12:26 PM', '1:46 PM'], ['a', '1:52 PM', '3:12 PM'], ['b', '3:47 PM', '5:17 PM'], ['e', '5:23 PM', '6:53 PM']])
eq('the turn that lands after its arrival is flagged, and only that one', tl.filter(c => c.late).map(c => c.key), ['b'])
eq('a late shift starts when the shift does', clock(dayTimeline([day[0]], { startMin: 780 })[0].start), '1:00 PM')

// ── a week from who usually works each weekday ──
const person = (name, role, market, usual, extra = {}) => ({ name, role, market, days: 20, lastDay: TO, active: true, weekdays: DOW.map(d => usual.includes(d) ? 1 : 0), usualDays: usual, usualOff: DOW.filter(d => !usual.includes(d)), daysPerWeek: usual.length, cleansPerDay: 3, maxCleans: 5, tasksPerDay: 4, mix: { clean: 10, inspection: 0, maintenance: 0, other: 0 }, buildings: [{ name: 'Eden', share: 1 }], startsAt: 600, endsAt: 960, otherWork: [], ...extra })
const team = [
  person('Ana Lopez', 'cleaner', 'Broward', ['Sun', 'Mon', 'Tue']),
  person('Bea Diaz', 'cleaner', 'Broward', ['Sun', 'Mon', 'Wed', 'Thu', 'Fri', 'Sat']),
  person('Cy Mora', 'cleaner', 'Broward', ['Fri', 'Sat', 'Sun']),
  person('Dee Sol', 'cleaner', 'Miami', ['Sun', 'Mon']),
  person('Gus Paz', 'maintenance', 'Broward', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
  person('Opal Works', 'vendor', 'North', ['Tue']),
  person('Gone Away', 'cleaner', 'Broward', ['Sun'], { active: false }),
]
const WEEK = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']   // Sun … Sat
const needs = [3, 2, 1, 1, 1, 2, 2].map((need, i) => ({ date: WEEK[i], market: 'Broward', need, cleans: need * 3 })).concat([{ date: WEEK[0], market: 'Miami', need: 2, cleans: 6 }])
const W = draftWeek(needs, team, { maxDays: 5 })
const sun = W.perDay.find(d => d.date === WEEK[0] && d.market === 'Broward')
eq('Sunday takes the three who work Sundays', sun.names.slice().sort(), ['Ana Lopez', 'Bea Diaz', 'Cy Mora'])
eq('Sunday is covered', [sun.need, sun.drafted, sun.short, sun.dow], [3, 3, 0, 'Sun'])
ok('nobody works more than five days', W.rows.every(r => r.days <= 5))
ok('the vendor crew and the person who left are not on the grid', !W.grid['Opal Works'] && !W.grid['Gone Away'])
eq('maintenance keeps its own weekdays', WEEK.map(d => W.grid['Gus Paz'][d]), ['OFF', 'W', 'W', 'W', 'W', 'W', 'OFF'])
eq('Ana on her own days', WEEK.slice(0, 3).map(d => W.grid['Ana Lopez'][d]), ['W', 'W', 'W'])
ok('a day she does not usually work is never a plain W', WEEK.slice(3).every(d => W.grid['Ana Lopez'][d] !== 'W'))
// Bea is the Thursday regular but already has her five days, so Thursday goes to someone else, marked
eq('five days is the cap, even for the regular', [W.rows.find(r => r.name === 'Bea Diaz').days, W.grid['Bea Diaz'][WEEK[4]], W.grid['Ana Lopez'][WEEK[4]]], [5, 'OFF', 'W?'])
const mia = W.perDay.find(d => d.market === 'Miami')
eq('Miami has one cleaner for a need of two: said, not hidden', [mia.drafted, mia.short], [1, 1])
ok('the shortage is a note', W.notes.some(n => /Sun 12-06 Miami: 1 short/.test(n)))
ok('Broward people are never drafted into Miami', !mia.names.some(n => ['Ana Lopez', 'Bea Diaz', 'Cy Mora'].includes(n)))
// Not their usual day is marked, never silent
const W2 = draftWeek([{ date: WEEK[3], market: 'Broward', need: 2, cleans: 6 }], team)
eq('Wednesday: the one who works it, then whoever has days left, marked', [W2.grid['Bea Diaz'][WEEK[3]], Object.values(W2.grid).filter(g => g[WEEK[3]] === 'W?').length], ['W', 1])
ok('and named in the notes', W2.notes.some(n => /Not their usual day/.test(n)))
// A name the roster already has on is on
const W3 = draftWeek([{ date: WEEK[3], market: 'Broward', need: 1, cleans: 3 }], team, { fixed: { [WEEK[3]]: ['Cy'] } })
eq('the roster wins over the pattern', W3.grid['Cy Mora'][WEEK[3]], 'W')
// Too few person-days for the week: every day is a little short, none is empty
const two = [person('Ana Lopez', 'cleaner', 'Miami', ['Sun', 'Mon', 'Tue', 'Wed', 'Thu']), person('Bea Diaz', 'cleaner', 'Miami', ['Sun', 'Mon', 'Thu', 'Fri', 'Sat'])]
const W4 = draftWeek(WEEK.map((date, i) => ({ date, market: 'Miami', need: i < 2 ? 4 : 3, cleans: 9 })), two, { maxDays: 5 })
ok('no day is left with nobody', W4.perDay.every(d => d.drafted >= 1))
eq('every person-day is used, and no more', [W4.perDay.reduce((a, d) => a + d.drafted, 0), W4.rows.map(r => r.days)], [10, [5, 5]])
ok('the two heaviest days get the second person first', W4.perDay.filter(d => d.drafted === 2).map(d => d.date).includes(WEEK[0]))
ok('every short day is said', W4.notes.filter(n => /short/.test(n)).length === 7)
const txt = weekText(W, 'Broward')
ok('the week as a table', txt.split('\n').length === 5 && /^Name\s+Sun 06\s+Mon 07/.test(txt) && /Ana L\.\s+W\s+W\s+W\s+·/.test(txt))
eq('a market with nobody is an empty table', weekText(W, 'North'), '')

// ── Slack: who said a day off, and which day ──
const TEAM = ['Ernesto Torres', 'Oscar Arciniegas', 'Vilma Martinez', 'Yoslenis Rodriguez', 'Mirian Martinez', 'Guillermo Hernandez']
const slack = dayOffMentions([
  { who: 'Ernesto Torres', date: '2026-11-24', channel: '#vr-miami-hk', text: 'Good morning. Today is my day off; I\'m only working a few hours to collect and deliver linens.' },
  { who: 'Guillermo Hernandez', date: '2026-11-23', channel: '#vr-broward-maintenance', text: 'today we have @Gehron in the field. @Oscar Arciniegas will support today in his day off starting at pompano area' },
  { who: 'Guillermo Hernandez', date: '2026-11-14', channel: '#vr-ops', text: '@Jon McGill is it ok for Monday? @Oscar Arciniegas is willing to assist Monday in his day off in that way we won\'t affect the daily operation.' },
  { who: 'Roberto Chiriboga', date: '2026-11-12', channel: '#vr-broward-housekeeping', text: '@Mirian Martínez @Vilma Martínez ( thank you Vilma for working on your day off , it is very well apreciated )' },
  { who: 'Ernesto Torres', date: '2026-10-29', channel: '#vr-miami-hk', text: 'Today, Thursday, I will be overseeing all Miami operations, as Yoslenis is on her day off.' },
  { who: 'Eve', date: '2026-11-06', channel: '#vr-maintenance-17west', text: 'Hi, today I had requested the day off (PTO). I\'m not working today.' },
  { who: 'Karla Valle', date: '2026-11-20', channel: '#vr-ops', text: 'The dishwasher delivery is scheduled for tomorrow from 1-4PM' },
  { who: 'Vilma Martinez', date: '2026-11-27', channel: '#vr-broward-housekeeping', text: 'Mañana es mi día libre, no trabajo' },
], TEAM)
eq('who and which day', slack.map(x => [x.person.split(' ')[0], x.date, x.dow]), [['Vilma', '2026-11-28', 'Sat'], ['Ernesto', '2026-11-24', 'Tue'], ['Oscar', '2026-11-23', 'Mon'], ['Oscar', '2026-11-16', 'Mon'], ['Vilma', '2026-11-12', 'Thu'], ['Yoslenis', '2026-10-29', 'Thu']])
ok('a translated post whose speaker is not on the team is left out', !slack.some(x => x.date === '2026-11-06'))
ok('a line with no day off in it is left out', !slack.some(x => /dishwasher/.test(x.quote)))
ok('the words are kept, with who said them and where', slack[1].by === 'Ernesto Torres' && slack[1].channel === '#vr-miami-hk' && /my day off/.test(slack[1].quote))
eq('nothing said, nothing found', dayOffMentions([], TEAM), [])

// ── Homebase: the days clocked ──
const cards = []
for (let w = 0; w < 4; w++) for (const off of [6, 0, 1, 2]) cards.push({ name: 'Ana  Lopez', date: shiftYmd(FROM, w * 7 + off) })   // Sun Mon Tue Wed
cards.push({ name: 'Ana  Lopez', date: shiftYmd(FROM, 6) })                                                                         // the same day twice
cards.push({ name: 'Ana  Lopez', date: '2026-10-01' })                                                                              // outside the window
const hb = clockedPattern(cards, FROM, TO)
eq('clocked weekdays, once a day, inside the window', [hb['ana lopez'].weekdays, hb['ana lopez'].days], [[1, 1, 1, 1, 0, 0, 0], 16])
const merged = withSignals([ana, ben], hb, slack.map(x => x.person === 'Vilma Martinez' ? { ...x, person: 'Ana Lopez' } : x))
const anaM = merged.people.find(p => p.name === 'Ana Lopez')
eq('Homebase carries 60%, Breezeway 40%: a Wednesday she clocks but finishes nothing', anaM.weekdays, [1, 1, 1, 0.6, 0, 0, 0])
eq('so Wednesday becomes a usual day', anaM.usualDays, ['Sun', 'Mon', 'Tue', 'Wed'])
eq('nobody in Homebase: the Breezeway pattern stands', merged.people.find(p => p.name === 'Ben Ruiz').weekdays, ben.weekdays)
ok('each source is kept apart as evidence', merged.evidence['Ana Lopez'].homebase[3] === 1 && merged.evidence['Ana Lopez'].breezeway[3] === 0 && merged.evidence['Ben Ruiz'].homebase === null && merged.evidence['Ana Lopez'].slack.length === 2)
ok('the evidence in a line', /Breezeway: finished work on 4 of 4 Suns · Homebase: clocked in 100% of Suns/.test(evidenceLine(merged.evidence['Ana Lopez'], 0, 4)) && /Slack: day off said 11-28/.test(evidenceLine(merged.evidence['Ana Lopez'], 6, 4)))
eq('no evidence, no line', evidenceLine(undefined, 0, 4), '')

// A day asked off in Slack is not drafted; a roster mark still wins
const W5 = draftWeek([{ date: WEEK[0], market: 'Broward', need: 3, cleans: 9 }], team, { off: { [WEEK[0]]: ['Ana Lopez'] } })
eq('asked off: not on, and the day says it is short', [W5.grid['Ana Lopez'][WEEK[0]], W5.perDay[0].drafted, W5.perDay[0].short], ['OFF', 2, 1])
const W6 = draftWeek([{ date: WEEK[0], market: 'Broward', need: 3, cleans: 9 }], team, { off: { [WEEK[0]]: ['Ana Lopez'] }, fixed: { [WEEK[0]]: ['Ana'] } })
eq('the roster has her on: she is on', W6.grid['Ana Lopez'][WEEK[0]], 'W')

console.log(`schedule-study: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
