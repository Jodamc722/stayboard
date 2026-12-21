// node --experimental-strip-types lib/__tests__/weekly-meeting.test.mjs
import assert from 'node:assert/strict'
import { WORDS, KPI_ES, tr, kpiLabel, dayIn, flagWhy, asDeckLang } from '../weekly-meeting-words.ts'
import { readFileSync } from 'node:fs'
import { meetingWeek, parseAmount, parseDue, cleanDoc, parseBillLines, billView, hoursFlags, DEFAULT_TOPICS, KEEP_DONE_DAYS } from '../weekly-meeting-rules.ts'

let n = 0
const ok = f => { f(); n++ }
const NOW = '2026-12-21T15:00:00.000Z'

// ---- which week ----
ok(() => assert.deepEqual(meetingWeek('2026-12-21'), { from: '2026-12-14', to: '2026-12-20', prevFrom: '2026-12-07', prevTo: '2026-12-13', label: 'Dec 14 to Dec 20' }))
// Any day of the week reviews the same last full Monday to Sunday.
ok(() => assert.equal(meetingWeek('2026-12-23').from, '2026-12-14'))
ok(() => assert.equal(meetingWeek('2026-12-27').to, '2026-12-20'))
ok(() => assert.equal(meetingWeek('2026-12-28').from, '2026-12-21'))
ok(() => assert.equal(meetingWeek('2026-12-21', 1).from, '2026-12-07'))
// Across a year end.
ok(() => assert.deepEqual([meetingWeek('2027-01-04').from, meetingWeek('2027-01-04').to], ['2026-12-28', '2027-01-03']))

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
const page = readFileSync(new URL('../../components/WeeklyMeeting.tsx', import.meta.url), 'utf8')
const keys = Array.from(page.match(/const KPI_KEYS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)).map(m => m[1])
ok(() => assert.ok(keys.length >= 10))
for (const k of keys) ok(() => assert.ok(KPI_ES[k], 'KPI with no Spanish name: ' + k))

console.log(`weekly-meeting: ${n} checks passed`)
