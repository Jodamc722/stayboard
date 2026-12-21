// node --experimental-strip-types lib/__tests__/weekly-meeting.test.mjs
import assert from 'node:assert/strict'
import { WORDS, KPI_ES, tr, kpiLabel, dayIn, flagWhy, asDeckLang } from '../weekly-meeting-words.ts'
import { readFileSync } from 'node:fs'
import { weekFrom, cleanMeeting, cleanSlide, newMeeting, mergeMeetingEdit, mergeDocEdit, mayEditSection, indexRow, completionRows, samePerson, marketWords, DEFAULT_SECTIONS } from '../weekly-meeting-rules.ts'
import { deskScope, hkTiles, upkeepLines, staffingView, staffGroupOf, missingAddons, withAddons, figureKnown, deckPhotos, photoOfWeek, photoScore } from '../weekly-meeting-rules.ts'
import { meetingWeek, parseAmount, parseDue, cleanDoc, parseBillLines, billView, hoursFlags, DEFAULT_TOPICS, KEEP_DONE_DAYS } from '../weekly-meeting-rules.ts'

let n = 0
const ok = f => { f(); n++ }
const NOW = '2026-12-21T15:00:00.000Z'

// ---- which week: the KPI week, Sunday to Saturday ----
ok(() => assert.deepEqual(meetingWeek('2026-12-21'), { from: '2026-12-13', to: '2026-12-19', prevFrom: '2026-12-06', prevTo: '2026-12-12', label: 'Dec 13 to Dec 19' }))
// Any day of the week reviews the same last full Sunday to Saturday.
ok(() => assert.equal(meetingWeek('2026-12-20').from, '2026-12-13'))
ok(() => assert.equal(meetingWeek('2026-12-26').to, '2026-12-19'))
ok(() => assert.equal(meetingWeek('2026-12-27').from, '2026-12-20'))
ok(() => assert.equal(meetingWeek('2026-12-21', 1).from, '2026-12-06'))
ok(() => assert.equal(new Date(meetingWeek('2027-03-17').from + 'T12:00:00Z').getUTCDay(), 0))
// Across a year end.
ok(() => assert.deepEqual([meetingWeek('2027-01-04').from, meetingWeek('2027-01-04').to], ['2026-12-27', '2027-01-02']))
ok(() => assert.deepEqual(weekFrom('2026-12-13').to, '2026-12-19'))

// ---- amounts and dates ----
ok(() => assert.equal(parseAmount('$5,150.94'), 5150.94))
ok(() => assert.equal(parseAmount('350'), 350))
ok(() => assert.equal(parseAmount('amount not read'), null))
ok(() => assert.equal(parseAmount(''), null))
ok(() => assert.equal(parseAmount(-4), null))
ok(() => assert.equal(parseDue('2026-12-19', '2026-12-21'), '2026-12-19'))
ok(() => assert.equal(parseDue('12/19', '2026-12-21'), '2026-12-19'))
ok(() => assert.equal(parseDue('1/17', '2026-12-21'), '2027-01-17'))
ok(() => assert.equal(parseDue('11/27/26', '2026-12-21'), '2026-11-27'))
ok(() => assert.equal(parseDue('2/30', '2026-12-21'), ''))
ok(() => assert.equal(parseDue('on receipt', '2026-12-21'), ''))

// ---- what a save may hold ----
const fresh = cleanDoc(null, NOW)
ok(() => assert.deepEqual(fresh.topics.map(t => t.title), DEFAULT_TOPICS))
ok(() => assert.ok(DEFAULT_TOPICS.includes('Uniforms')))
ok(() => assert.equal(fresh.rev, 0))
const old = new Date(Date.parse(NOW) - (KEEP_DONE_DAYS + 1) * 86400000).toISOString()
const recent = new Date(Date.parse(NOW) - 2 * 86400000).toISOString()
const doc = cleanDoc({
  rev: 4, hacked: true,
  topics: [{ id: 't1', title: '  Uniforms  ', note: 'order by Friday', extra: 1 }, { id: 't1', title: 'Linen' }, { title: '' }],
  bills: [
    { id: 'b1', vendor: 'Opal Works', invoice: '#339', amount: '$5,150.94', due: '2026-12-19', paidAt: null },
    { id: 'b2', vendor: 'Old Paid', amount: 10, paidAt: old },
    { id: 'b3', vendor: 'Just Paid', amount: 20, paidAt: recent },
    { id: 'b4', vendor: '', amount: 5 },
  ],
  actions: [{ id: 'a1', text: 'Photo dates', owner: 'Guillermo', due: 'soon' }, { id: 'a2', text: 'Done long ago', doneAt: old }, { text: '' }],
  updatedAt: NOW, updatedBy: 'jon@stay-hospitality.com',
}, NOW)
ok(() => assert.equal(doc.rev, 4))
ok(() => assert.equal(doc.hacked, undefined))
ok(() => assert.deepEqual(doc.topics.map(t => t.title), ['Uniforms', 'Linen']))
ok(() => assert.equal(new Set(doc.topics.map(t => t.id)).size, 2))
ok(() => assert.equal(doc.topics[0].extra, undefined))
ok(() => assert.deepEqual(doc.bills.map(b => b.vendor), ['Opal Works', 'Just Paid']))
ok(() => assert.equal(doc.bills[0].amount, 5150.94))
ok(() => assert.deepEqual(doc.actions.map(a => a.text), ['Photo dates']))
ok(() => assert.equal(doc.actions[0].due, ''))
// An emptied topic list is the team's choice, not a broken save.
ok(() => assert.deepEqual(cleanDoc({ rev: 1, topics: [] }, NOW).topics, []))

// ---- pasted bills ----
const pasted = parseBillLines([
  'Vendor | Invoice | Amount | Due | Note',
  'Opal Works | #339 | $5,150.94 | 12/19 | vendor says unpaid',
  'Complete Jantex | 110297, 110258 | 7,549.49 | 12/4',
  'Dryersafe\t#14\t525\t\tdue on receipt',
  ' | #1 | 5',
  'SwiftPix',
].join('\n'), '2026-12-21', NOW)
ok(() => assert.equal(pasted.bills.length, 4))
ok(() => assert.equal(pasted.skipped, 2))
ok(() => assert.deepEqual([pasted.bills[0].vendor, pasted.bills[0].invoice, pasted.bills[0].amount, pasted.bills[0].due, pasted.bills[0].note], ['Opal Works', '#339', 5150.94, '2026-12-19', 'vendor says unpaid']))
ok(() => assert.equal(pasted.bills[1].due, '2026-12-04'))
ok(() => assert.deepEqual([pasted.bills[2].amount, pasted.bills[2].due, pasted.bills[2].note], [525, '', 'due on receipt']))
ok(() => assert.deepEqual([pasted.bills[3].vendor, pasted.bills[3].amount], ['SwiftPix', null]))
ok(() => assert.equal(new Set(pasted.bills.map(b => b.id)).size, 4))

// ---- the bills table ----
const v = billView([
  { id: '1', vendor: 'No date', invoice: '', amount: 100, due: '', note: '', paidAt: null, addedAt: NOW },
  { id: '2', vendor: 'Due later', invoice: '', amount: 50, due: '2027-01-17', note: '', paidAt: null, addedAt: NOW },
  { id: '3', vendor: 'Late', invoice: '', amount: 5150.94, due: '2026-12-19', note: '', paidAt: null, addedAt: NOW },
  { id: '4', vendor: 'Later still', invoice: '', amount: null, due: '2026-12-04', note: '', paidAt: null, addedAt: NOW },
  { id: '5', vendor: 'Paid', invoice: '', amount: 9, due: '2026-12-01', note: '', paidAt: recent, addedAt: NOW },
  { id: '6', vendor: 'Due today', invoice: '', amount: 1, due: '2026-12-21', note: '', paidAt: null, addedAt: NOW },
], '2026-12-21')
ok(() => assert.deepEqual(v.open.map(b => b.vendor), ['Later still', 'Late', 'Due today', 'Due later', 'No date']))
ok(() => assert.deepEqual([v.openCount, v.overdueCount, v.noAmount], [5, 2, 1]))
ok(() => assert.equal(v.openTotal, 5301.94))
ok(() => assert.equal(v.overdueTotal, 5150.94))
ok(() => assert.equal(v.open[1].daysLate, 2))
ok(() => assert.equal(v.open[2].overdue, false))
ok(() => assert.deepEqual(v.paid.map(b => b.vendor), ['Paid']))

// ---- a lot of hours with very few tasks ----
const flags = hoursFlags([
  { name: 'Busy Cleaner', dept: 'housekeeping', hours: 40, tasks: 22, taskHours: 30 },
  { name: 'Few Tasks', dept: 'housekeeping', hours: 40, tasks: 4, taskHours: 28 },
  { name: 'No Timer', dept: 'housekeeping', hours: 38, tasks: 14, taskHours: 6 },
  { name: 'Nothing Closed', dept: 'maintenance', hours: 32, tasks: 0, taskHours: 0 },
  { name: 'Short Week', dept: 'housekeeping', hours: 8, tasks: 0, taskHours: 0 },
  { name: '', hours: 40, tasks: 0, taskHours: 0 },
])
ok(() => assert.deepEqual(flags.map(f => f.name), ['No Timer', 'Nothing Closed', 'Few Tasks']))
ok(() => assert.deepEqual(flags[0].why, ['Task time covers 16% of the clock']))
ok(() => assert.equal(flags[0].untracked, 32))
ok(() => assert.deepEqual(flags[1].why, ['No tasks closed in 32 hours', 'Task time covers 0% of the clock']))
ok(() => assert.deepEqual(flags[2].why, ['4 tasks closed in 40 hours']))
ok(() => assert.deepEqual(hoursFlags(null), []))
ok(() => assert.equal(hoursFlags([{ name: 'Few Tasks', hours: 40, tasks: 4, taskHours: 28 }], { tasksPerShift: 0.5 }).length, 0))

// ---- the presentation's words, English and Spanish ----
ok(() => assert.equal(flags[0].reasons.join(), 'lowCoverage'))
ok(() => assert.equal(tr('es', 'Bills'), 'Facturas'))
ok(() => assert.equal(tr('en', 'Bills'), 'Bills'))
ok(() => assert.equal(tr('es', 'Uniforms'), 'Uniformes'))
// A topic somebody typed stays as typed.
ok(() => assert.equal(tr('es', 'Holiday coverage'), 'Holiday coverage'))
ok(() => assert.equal(kpiLabel('es', 'occupancy', 'Occupancy'), 'Ocupación'))
ok(() => assert.equal(kpiLabel('es', 'something_new', 'Something new'), 'Something new'))
ok(() => assert.equal(dayIn('en', '2026-12-14'), 'Dec 14'))
ok(() => assert.match(dayIn('es', '2026-12-14'), /14.*dic/i))
ok(() => assert.equal(asDeckLang('fr'), 'en'))
ok(() => assert.equal(flagWhy('en', flags[1]), 'No tasks closed in 32 hours. Task time covers 0% of the clock'))
ok(() => assert.equal(flagWhy('es', flags[2]), '4 tareas cerradas en 40 horas'))
ok(() => assert.equal(flagWhy('en', flags[2]), flags[2].why.join('. ')))
// Every standing topic has a Spanish title, and no Spanish word is left empty.
for (const title of DEFAULT_TOPICS) ok(() => assert.ok(WORDS[title], 'no Spanish for topic ' + title))
for (const k of Object.keys(WORDS)) ok(() => assert.ok(String(WORDS[k]).trim(), 'empty Spanish for ' + k))
// Every label the deck asks for by a plain string is in the dictionary, and every KPI on the page has a Spanish name.
const deck = readFileSync(new URL('../../components/WeeklyDeck.tsx', import.meta.url), 'utf8')
const asked = Array.from(deck.matchAll(/\bt\('((?:[^'\\]|\\.)+)'/g)).map(m => m[1].replace(/\\'/g, "'"))
ok(() => assert.ok(asked.length > 40, 'found the deck labels'))
for (const k of new Set(asked)) ok(() => assert.ok(WORDS[k] != null, 'deck label with no Spanish: ' + k))
const keys = Array.from(deck.match(/export const GM_KPIS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)).map(m => m[1])
  .concat(Array.from(deck.match(/export const MARKET_KPIS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)).map(m => m[1]))
ok(() => assert.ok(keys.length >= 10))
for (const k of keys) ok(() => assert.ok(KPI_ES[k], 'KPI with no Spanish name: ' + k))

// Every standing section has a Spanish title (or is a place name that reads the same).
for (const sec of DEFAULT_SECTIONS) ok(() => assert.ok(WORDS[sec.title] || sec.title === 'Miami', 'no Spanish for section ' + sec.title))

// ---- the running lists: who may change what ----
const lists0 = cleanDoc({ rev: 2, topics: [{ id: 't1', title: 'Uniforms' }], bills: [{ id: 'b1', vendor: 'Opal Works', amount: 5 }], actions: [], upcoming: [{ id: 'u1', text: 'Holiday coverage plan', by: 'guillermo' }, { text: '' }] }, NOW)
ok(() => assert.deepEqual(lists0.upcoming.map(u => u.text), ['Holiday coverage plan']))
ok(() => assert.deepEqual(cleanDoc(null, NOW).upcoming, []))
const askedLists = { ...lists0, bills: [], topics: [], actions: [{ id: 'a9', text: 'Order shirts', owner: 'Yoslenis', due: '', doneAt: null, addedAt: NOW }], upcoming: [] }
ok(() => assert.deepEqual(mergeDocEdit(lists0, askedLists, true), askedLists))
const kept = mergeDocEdit(lists0, askedLists, false)
ok(() => assert.equal(kept.bills.length, 1))   // a manager cannot clear the bills
ok(() => assert.equal(kept.topics.length, 1))  // or the standing topics
ok(() => assert.equal(kept.actions.length, 1)) // but can add an action item
ok(() => assert.equal(kept.upcoming.length, 0)) // and take something off the coming-up list

// ---- a meeting ----
const m0 = newMeeting({ id: 'w20261213', from: '2026-12-13', by: 'jon@stay-hospitality.com', nowIso: NOW, editorsByTitle: { Miami: ['Yos@Example.com'], 'Broward and Palm Beach': ['gui@example.com'] } })
ok(() => assert.deepEqual(m0.sections.map(x => x.kind), ['gm', 'market', 'market', 'staffing', 'uniforms', 'lighthouse', 'onboarding', 'team', 'bills', 'pending', 'topics', 'upcoming', 'actions']))
ok(() => assert.deepEqual([m0.from, m0.to, m0.rev], ['2026-12-13', '2026-12-19', 0]))
ok(() => assert.deepEqual(m0.sections[1].editors, ['yos@example.com']))
ok(() => assert.deepEqual(m0.sections[2].markets, ['Broward', 'North']))
ok(() => assert.deepEqual(m0.sections[0].markets, []))
ok(() => assert.equal(marketWords('North'), 'Palm Beach'))
ok(() => assert.equal(new Set(m0.sections.map(x => x.id)).size, m0.sections.length))
ok(() => assert.equal(cleanMeeting({ id: '', from: '2026-12-13' }, NOW), null))
ok(() => assert.equal(cleanMeeting({ id: 'x', from: 'soon' }, NOW), null))
// A slide: known layout, https photos only, captions stay with their photo, bounded text.
const sl = cleanSlide({ id: 's1', layout: 'hologram', title: '  Roof leak  ', bullets: ['a', '', 'b'], stats: [{ value: '$2,481', label: 'Quote' }, {}], photos: ['http://x/a.jpg', 'https://ok.example/b.jpg', 'javascript:alert(1)'], caps: ['first', 'second', 'third'], extra: 1 }, 0, NOW)
ok(() => assert.deepEqual([sl.layout, sl.title, sl.bullets, sl.stats.length], ['text', 'Roof leak', ['a', 'b'], 1]))
ok(() => assert.deepEqual([sl.photos, sl.caps], [['https://ok.example/b.jpg'], ['second']]))
ok(() => assert.equal(sl.extra, undefined))
ok(() => assert.equal(cleanSlide(null, 0, NOW), null))
// Who may edit which section.
const yos = { email: 'YOS@example.com', admin: false }, gui = { email: 'gui@example.com', admin: false }, boss = { email: 'jon@stay-hospitality.com', admin: true }
ok(() => assert.equal(mayEditSection(m0.sections[1], yos), true))
ok(() => assert.equal(mayEditSection(m0.sections[2], yos), false))
ok(() => assert.equal(mayEditSection(m0.sections[0], yos), false))
ok(() => assert.equal(mayEditSection(m0.sections[0], boss), true))
// A manager's save: only their own section's slides land, whatever else was sent.
const want = JSON.parse(JSON.stringify(m0))
want.sections[1].slides = [sl]                     // their own section
want.sections[2].slides = [{ ...sl, id: 's2' }]    // someone else's
want.sections[0].title = 'Hijacked'                // the GM's title
want.sections[1].editors = ['yos@example.com', 'friend@example.com']
want.sections.pop()                                 // and a section removed
const afterYos = mergeMeetingEdit(m0, cleanMeeting(want, NOW), yos)
ok(() => assert.equal(afterYos.sections[1].slides.length, 1))
ok(() => assert.equal(afterYos.sections[2].slides.length, 0))
ok(() => assert.equal(afterYos.sections[0].title, 'GM update'))
ok(() => assert.deepEqual(afterYos.sections[1].editors, ['yos@example.com']))
ok(() => assert.equal(afterYos.sections.length, 13))
const afterGui = mergeMeetingEdit(afterYos, cleanMeeting(want, NOW), gui)
ok(() => assert.deepEqual([afterGui.sections[1].slides.length, afterGui.sections[2].slides.length], [1, 1]))
// An admin's save is taken whole, but never moves the meeting to another week or id.
const afterBoss = mergeMeetingEdit(m0, cleanMeeting({ ...want, id: 'other', from: '2026-11-01' }, NOW), boss)
ok(() => assert.deepEqual([afterBoss.id, afterBoss.from, afterBoss.sections.length, afterBoss.sections[0].title], ['w20261213', '2026-12-13', 12, 'Hijacked']))
// The next meeting copies the sections and who edits them, without last week's slides.
const m1 = newMeeting({ id: 'w20261220', from: '2026-12-20', by: 'jon', nowIso: NOW, previous: afterBoss })
ok(() => assert.deepEqual([m1.sections.length, m1.sections[0].title, m1.sections[1].slides.length], [12, 'Hijacked', 0]))
ok(() => assert.deepEqual(m1.sections[1].editors, ['yos@example.com', 'friend@example.com']))
ok(() => assert.deepEqual(indexRow(afterGui).added, 2))

// ---- completion by team member ----
ok(() => assert.equal(samePerson('Maryuris Brazon', 'maryuris brazón'), true))
ok(() => assert.equal(samePerson('Diana Romero', 'Diana R'), true))
ok(() => assert.equal(samePerson('Diana Romero', 'Diana Suarez'), false))
ok(() => assert.equal(samePerson('Diana', 'Diana Romero'), false))
ok(() => assert.equal(samePerson('Oscar Arciniegas', 'Guillermo Hernandez'), false))
const T = (assignees, status, market, dept = 'housekeeping', minutes = 60) => ({ assignees, status, market, dept, minutes })
const comp = completionRows([
  T(['Vilma Martinez'], 'finished', 'Broward'), T(['Vilma Martinez'], 'finished', 'Broward'), T(['Vilma Martinez'], 'finished', 'Miami'), T(['Vilma Martinez'], 'finished', 'Broward'),
  T(['Shaany Espinoza', 'Dayrene Mayari'], 'finished', 'Miami', 'housekeeping', 120),
  T(['Shaany Espinoza'], 'created', 'Miami'), T(['Shaany Espinoza'], 'closed', 'Miami'), T(['Shaany Espinoza'], 'deleted', 'Miami'),
  T(['Gehron Smith'], 'finished', 'Broward', 'maintenance', 5), T(['Gehron Smith'], 'finished', 'Broward', 'maintenance', 5),
  T([], 'finished', 'Miami'), T(['  '], 'finished', 'Miami'),
], [
  { name: 'Vilma Martínez', dept: 'housekeeping', hours: 8, tasks: 4, taskHours: 4 },
  { name: 'Gehron Smith', dept: 'maintenance', hours: 40, tasks: 2, taskHours: 0.2 },
])
const byName = Object.fromEntries(comp.map(r => [r.name, r]))
ok(() => assert.deepEqual(comp.map(r => r.name), ['Shaany Espinoza', 'Dayrene Mayari', 'Vilma Martinez', 'Gehron Smith']))  // Miami first; lowest completion first, then the most assigned
ok(() => assert.deepEqual([byName['Vilma Martinez'].market, byName['Vilma Martinez'].assigned, byName['Vilma Martinez'].pct, byName['Vilma Martinez'].hours, byName['Vilma Martinez'].noTask], ['Broward', 4, 100, 8, 4]))
ok(() => assert.deepEqual([byName['Shaany Espinoza'].assigned, byName['Shaany Espinoza'].finished, byName['Shaany Espinoza'].open, byName['Shaany Espinoza'].closed, byName['Shaany Espinoza'].pct], [3, 1, 1, 1, 33]))
ok(() => assert.deepEqual([byName['Dayrene Mayari'].assigned, byName['Dayrene Mayari'].taskHours, byName['Dayrene Mayari'].hours, byName['Dayrene Mayari'].flagged], [1, 2, null, false]))
ok(() => assert.deepEqual([byName['Gehron Smith'].flagged, byName['Gehron Smith'].reasons.sort().join(), byName['Gehron Smith'].noTask, byName['Gehron Smith'].dept], [true, 'fewTasks,lowCoverage', 39.8, 'maintenance']))
ok(() => assert.equal(byName['Vilma Martinez'].flagged, false))  // under 16 hours proves nothing
ok(() => assert.deepEqual(completionRows(null), []))

// ---- the market meeting revamp (2026-12-21) ----
ok(() => assert.equal(deskScope(['Miami']), 'Miami'))
ok(() => assert.equal(deskScope(['North', 'Broward']), 'NorthAll'))
ok(() => assert.equal(deskScope([]), 'All'))
ok(() => assert.equal(deskScope(['Miami', 'Broward']), 'All'))
ok(() => assert.deepEqual(hkTiles([{ key: 'assign' }, { key: 'insp' }, { key: 'clocked' }, { key: 'ready' }]).map(t => t.key), ['clocked', 'insp']))
ok(() => assert.deepEqual(hkTiles(null), []))
{
  const a = { programs: [
    { key: 'deep_clean', label: 'Deep clean', group: 'housekeeping', units: 10, late: 2, late90plus: 1, soon: 1, ok: 6, booked: 1, none: 0 },
    { key: 'ac_filter', label: 'A/C filter', group: 'ac', units: 10, late: 5, late90plus: 0, soon: 0, ok: 5, booked: 0, none: 0 },
    { key: 'pm_walk', label: 'PM walk', group: 'maintenance', units: 4, late: 3, late90plus: 0, soon: 0, ok: 1, booked: 0, none: 0 },
    { key: 'pm_off', label: 'PM off', group: 'maintenance', units: 4, late: 3, inert: 'off' },
  ] }
  const b = { programs: [{ key: 'deep_clean', label: 'Deep clean', group: 'housekeeping', units: 5, late: 0, late90plus: 0, soon: 2, ok: 3, booked: 0, none: 0 }] }
  const L = upkeepLines([a, b])
  ok(() => assert.deepEqual(L.map(l => l.key), ['deep_clean', 'pm_walk']))  // deep cleans first; A/C and inert programs out
  ok(() => assert.deepEqual([L[0].units, L[0].late, L[0].soon, L[0].ok, L[0].healthPct], [15, 2, 3, 9, 87]))
}
{
  const rows = [
    { name: 'Ana Perez Gomez', homeMarket: 'Miami', role: 'housekeeper', agency: null, kpiApplies: true, departureCleans: 30, active: true, plannedHours: { a: 8, b: 8 } },
    { name: 'Opal Pat', homeMarket: 'Miami', role: '', agency: 'opal', kpiApplies: true, departureCleans: 10, active: true, plannedHours: {} },
    { name: 'Rick Lee', homeMarket: 'Miami', role: 'maintenance', agency: null, kpiApplies: false, departureCleans: 0, active: true, plannedHours: { a: 8 } },
    { name: 'Gone Person', homeMarket: 'Miami', role: 'housekeeper', agency: null, kpiApplies: true, departureCleans: 5, active: false, plannedHours: {} },
    { name: 'Bea North', homeMarket: 'Broward', role: 'housekeeper', agency: null, kpiApplies: true, departureCleans: 3, active: true, plannedHours: {} },
  ]
  const v = staffingView(rows, ['Miami'])
  ok(() => assert.deepEqual(v.groups.map(g => [g.key, g.people.join('|')]), [['housekeepers', 'Ana G.'], ['agency', 'Opal P.'], ['maintenance', 'Rick L.']]))
  ok(() => assert.deepEqual([v.active, v.plannedHours, v.departureCleans30, v.cleansPerHk], [3, 24, 40, 20]))
  ok(() => assert.equal(staffGroupOf({ role: 'Field Supervisor', agency: null, kpiApplies: true }), 'supervisors'))
  ok(() => assert.equal(staffGroupOf({ role: 'Team Lead Manager', agency: null, kpiApplies: false }), 'leads'))
  ok(() => assert.equal(staffGroupOf({ role: 'Coordinator', agency: null, kpiApplies: false }), 'leads'))
  ok(() => assert.ok(!staffingView([{ name: 'Lee Q', homeMarket: 'Miami', role: 'Manager', agency: null, kpiApplies: false, departureCleans: 0, active: true, plannedHours: {} }], ['Miami']).groups.some(g => /manag|coordinat/i.test(g.label))))
}
{
  const m = newMeeting({ id: 'w1', from: '2026-12-13', by: 'jon@x.com', nowIso: '2026-12-21T12:00:00Z', previous: { sections: [{ id: 'a', kind: 'gm', title: 'GM', lead: '', editors: [], markets: [], slides: [] }, { id: 'b', kind: 'market', title: 'Miami', lead: '', editors: [], markets: ['Miami'], slides: [] }, { id: 'c', kind: 'bills', title: 'Bills', lead: '', editors: [], markets: [], slides: [] }] } })
  ok(() => assert.deepEqual(missingAddons(m).map(a => a.kind), ['staffing', 'uniforms', 'lighthouse']))
  const w = withAddons(m, k => 'n' + k)
  ok(() => assert.deepEqual(w.sections.map(s => s.kind), ['gm', 'market', 'staffing', 'uniforms', 'lighthouse', 'bills']))
  ok(() => assert.deepEqual(missingAddons(w), []))
  ok(() => assert.equal(withAddons(w, k => 'z' + k), w))
  ok(() => assert.ok(cleanMeeting(w, '2026-12-21T12:00:00Z').sections.some(s => s.kind === 'uniforms')))  // the new kinds survive a save
}
ok(() => assert.equal(figureKnown('$4,860', 'paid 4860 to the roofer'), true))
ok(() => assert.equal(figureKnown('94%', 'Occupancy: 78%'), false))
ok(() => assert.equal(figureKnown('78%', 'Occupancy: 78%'), true))
ok(() => assert.equal(figureKnown('', 'x'), true))

{
  const P = deckPhotos([
    { building: 'Elser', market: 'Miami', url: 'https://x/e1.jpg' }, { building: 'Elser', market: 'Miami', url: 'https://x/e2.jpg' },
    { building: 'Arya', market: 'Miami', url: 'https://x/a.jpg' }, { building: '906', market: 'Broward', url: 'https://x/9.jpg' },
    { building: 'Eden', market: 'Broward', url: 'http://x/insecure.jpg' }, { building: 'Rustic', market: 'Broward', url: 'https://x/r.jpg' }, { building: 'Odd', market: 'Broward', url: 'https://x/a").jpg' }, { building: 'Odd2', market: 'Broward', url: 'https://x/a\\b.jpg' },
  ])
  ok(() => assert.deepEqual(P.Miami.map(x => x.building), ['Elser', 'Arya']))     // biggest building first
  ok(() => assert.equal(P.Miami[0].url, 'https://x/e1.jpg'))
  ok(() => assert.deepEqual(P.Broward.map(x => x.building), ['Rustic']))          // no bare street numbers, https only
  ok(() => assert.equal(P.all.length, 3))
  ok(() => assert.equal(photoOfWeek(P.Miami, '2026-12-13')?.building === photoOfWeek(P.Miami, '2026-12-13')?.building, true))
  ok(() => assert.notEqual(photoOfWeek(P.Miami, '2026-12-13')?.building, photoOfWeek(P.Miami, '2026-12-20')?.building))
  ok(() => assert.equal(photoOfWeek([], '2026-12-13'), null))
  ok(() => assert.ok(photoScore('Eden, Fort Lauderdale: beachfront location with ocean view') > photoScore('Rooftop terrace with lounge seating')))
  ok(() => assert.equal(photoScore('Pool deck with loungers') > 0, true))
  for (const c of ['Front door with keypad', 'King bed with tufted headboard', 'Parking garage', 'Kitchenette with fridge', '', 'Guests by the pool']) ok(() => assert.equal(photoScore(c), 0))
  ok(() => assert.equal(deckPhotos([{ building: 'Eden', market: 'Broward', url: 'https://x/k.jpg', score: 0 }]).Broward, undefined))
  ok(() => assert.deepEqual(deckPhotos([{ building: 'Arya 1705', market: 'Miami', url: 'https://x/a.jpg', score: 2 }]).Miami.map(x => x.building), ['Arya']))
  ok(() => assert.equal(deckPhotos([{ building: 'Eden', market: 'Broward', url: 'https://x/a.jpg', score: 2 }, { building: 'Eden', market: 'Broward', url: 'https://x/b.jpg', score: 7 }]).Broward[0].url, 'https://x/b.jpg'))
}
console.log(`weekly-meeting: ${n} checks passed`)
