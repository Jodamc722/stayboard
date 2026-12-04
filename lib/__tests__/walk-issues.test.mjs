// node lib/__tests__/walk-issues.test.mjs
// THE OPEN ITEMS OF A PLACE (Jon, 2026-12-04: "I don't understand the issues at all. Can we make it
// clean and easy to understand. Also let's add all the issues on a live link, where it shows all
// tasks from reports"). Every flagged checklist line becomes an item in plain words; the list is
// what the letter and the live page are written from. Every name here is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../walk-issues-rules.ts')
const { tidyTitle, tidyText, cleanIssue, cleanList, standing, listView, flaggedLines, cleanPlain, fallbackPlain, mergeWalk, saveIssue, plainBrief, writerPhoto, writerPhotoCount, shortDay, etDay, PLAIN_SYSTEM } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── words ────────────────────────────────────────────────────────────────────────────────────────
eq('a title starts with a capital and has no full stop', tidyTitle('rust on the rooftop units. '), 'Rust on the rooftop units')
eq('a team handle becomes a name', tidyText('solved by @sam after  the  call'), 'solved by Sam after the call')
eq('a day off a time, in New York', etDay('2026-12-03T02:30:00Z'), '2026-12-02')
eq('a short day', shortDay('2026-12-10'), 'Dec 10')

// ── an item, made safe ───────────────────────────────────────────────────────────────────────────
const base = { id: 'a1', title: 'Side gate does not latch', detail: 'The latch does not catch.', photos: ['https://img.example/a.jpg', 'javascript:alert(1)'], taskId: 'task 4412', source: 'walk', reportCode: 'abc:2', raisedOn: '2026-11-30', state: 'open' }
const c = cleanIssue(base)
eq('only https photos, only digits in a task id', [c.photos, c.taskId], [['https://img.example/a.jpg'], '4412'])
eq('last seen starts as the day it was raised', c.lastSeenOn, '2026-11-30')
eq('no title, no item', cleanIssue({ ...base, title: ' ' }), null)
eq('done keeps its day, open has none', [cleanIssue({ ...base, state: 'done', doneOn: '2026-12-02' }).doneOn, cleanIssue({ ...base, doneOn: '2026-12-02' }).doneOn], ['2026-12-02', ''])
const list0 = cleanList({ code: 'ABCDEF0123456789', items: [base, base, { id: 'b2', title: 'x' }, null] }, 'harbor')
eq('a list drops repeats and junk, lowercases its code', [list0.code, list0.items.map(i => i.id)], ['abcdef0123456789', ['a1', 'b2']])
eq('a bad code is no code', cleanList({ code: 'nope' }, 'harbor').code, '')

// ── where an item stands ─────────────────────────────────────────────────────────────────────────
const today = '2026-12-04'
const T = (status, scheduledDate = null, finishedAt = null) => ({ id: '1', status, scheduledDate, finishedAt })
eq('no task: open', standing(c, null, today).label, 'Open')
eq('a task for a later day: scheduled', standing(c, T('created', '2026-12-10'), today).label, 'Scheduled Dec 10')
eq('a task dated today or before: open', standing(c, T('created', '2026-12-04'), today).label, 'Open')
eq('a started task: in progress', standing(c, T('in_progress', '2026-12-01'), today).label, 'In progress')
eq('a finished task: done, on its day in New York', standing(c, T('finished', '2026-12-01', '2026-12-03T02:30:00Z'), today), { kind: 'done', label: 'Done Dec 2', doneOn: '2026-12-02' })
eq('a closed task is done too', standing(c, T('closed', '2026-12-01', '2026-12-03T15:00:00Z'), today).kind, 'done')
eq('a deleted task says nothing', standing(c, T('deleted', '2026-12-10'), today).label, 'Open')
eq('a person marking it done wins', standing({ ...c, state: 'done', doneOn: '2026-12-01' }, T('created'), today).label, 'Done Dec 1')

const list1 = cleanList({ code: 'abcdef0123456789', items: [
  { id: 'new', title: 'New thing', raisedOn: '2026-12-01' },
  { id: 'old', title: 'Old thing', raisedOn: '2026-10-19', taskId: '7' },
  { id: 'fixed', title: 'Fixed thing', raisedOn: '2026-11-01', taskId: '8' },
  { id: 'long', title: 'Fixed long ago', raisedOn: '2026-08-01', state: 'done', doneOn: '2026-09-01' },
  { id: 'gone', title: 'Hidden thing', raisedOn: '2026-11-01', state: 'hidden' },
] }, 'harbor')
const view = listView(list1, [{ id: '7', status: 'in_progress', scheduledDate: null, finishedAt: null }, { id: '8', status: 'finished', scheduledDate: null, finishedAt: '2026-12-02T18:00:00Z' }], today)
eq('open, oldest first; hidden in neither', view.open.map(i => i.id), ['old', 'new'])
eq('done in the last sixty days only', view.done.map(i => i.id + ' ' + i.standing.label), ['fixed Done Dec 2'])

// ── the lines a walk flags ───────────────────────────────────────────────────────────────────────
const L = (section, action, state, note = '', photos = []) => ({ section, action, state, note, photos })
const items = [
  L('9. Close-out', 'Unresolved items carried forward with the reason noted?', 'issue'),
  L('9. Close-out', 'Completed repairs verified?', 'pass', 'Path lights repaired, on their timer again.'),
  L('6. Perimeter', 'Side gate: closes and latches?', 'issue', '', ['https://img.example/g1.jpg', 'https://img.example/g2.jpg', 'https://img.example/g3.jpg', 'https://img.example/g4.jpg']),
  L('2. Front building', 'Rooftop condensers (from a safe vantage): running, no rattle?', 'pass', 'Rust on the bases.', ['https://img.example/r.jpg']),
  L('1. Street front', 'Lot lighting: every fixture lit?', 'pass'),
  L('7. Utilities', 'Water meter read?', 'open', 'forgot'),
]
const flagged = flaggedLines(items)
eq('NO on the building, YES with a note, close-out notes; in route order', flagged.map(f => f.n + ' ' + f.answer + ' ' + f.section.slice(0, 2) + (f.closeOut ? ' close-out' : '')), ['1 YES 2.', '2 NO 6.', '3 YES 9. close-out'])
ok('a close-out NO with no note, a clean pass and an unanswered line are not flagged', flagged.length === 3)

// ── what the writer makes of them ────────────────────────────────────────────────────────────────
const raw = { items: [
  { n: 1, kind: 'attention', title: 'rust on the rooftop A/C units.', detail: 'Two unit bases are rusting. @sam to treat them.', sameAs: 'old' },
  { n: 2, kind: 'attention', title: 'Side gate does not latch', detail: 'The gate swings open.', sameAs: 'not-an-id', unsure: true },
  { n: 3, kind: 'fixed', title: 'Path lights repaired', detail: 'On their timer again.' },
  { n: 9, kind: 'attention', title: 'A line that does not exist', detail: '' },
  { n: 2, kind: 'skip' },
] }
const plain = cleanPlain(raw, flagged, ['old'])
eq('only real lines, once each', plain.map(p => p.n + ' ' + p.kind), ['1 attention', '2 attention', '3 fixed'])
eq('titles and handles tidied', [plain[0].title, plain[0].detail], ['Rust on the rooftop A/C units', 'Two unit bases are rusting. Sam to treat them.'])
eq('sameAs only for an item that is open', [plain[0].sameAs, plain[1].sameAs], ['old', ''])
ok('a guess stays marked', plain[1].unsure === true && plain[0].unsure === false)
const partial = cleanPlain({ items: [{ n: 1, kind: 'skip' }] }, flagged, [])
eq('a line the writer missed falls back to its own words', partial.map(p => p.n + ' ' + p.kind + ' ' + (p.unsure ? 'unsure' : 'sure')), ['1 skip sure', '2 attention unsure', '3 fixed sure'])
eq('garbage in, every line in its own words', cleanPlain('nonsense', flagged, []).length, 3)
eq('own words for a NO with no note', fallbackPlain(flagged[1]), { n: 2, kind: 'attention', title: 'Side gate', detail: 'Marked as an issue on the walk. It needs a closer look.', sameAs: '', unsure: true })
eq('own words for a YES with a note: the note', fallbackPlain(flagged[0]).detail, 'Rust on the bases.')
eq('own words for a close-out note: fixed', fallbackPlain(flagged[2]).kind, 'fixed')

// ── a walk folded into the list ──────────────────────────────────────────────────────────────────
const walk = { code: 'w1', date: '2026-12-01' }
const m = mergeWalk(list1, plain, flagged, walk, ['n1', 'n2'])
eq('the same thing as an open item adds nothing, and is marked seen again', [m.seenAgain, m.list.items.find(i => i.id === 'old').lastSeenOn], [['old'], '2026-12-01'])
eq('a new line adds one item, with three photos and the walk it came from', m.fresh.map(i => [i.id, i.title, i.photos.length, i.reportCode, i.raisedOn, i.unsure]), [['n1', 'Side gate does not latch', 3, 'w1:2', '2026-12-01', true]])
eq('fixed is for the letter, not the list', [m.fixed, m.list.items.length], [[{ title: 'Path lights repaired', detail: 'On their timer again.' }], 6])
ok('the list given is not changed', list1.items.length === 5 && list1.items.find(i => i.id === 'old').lastSeenOn === '2026-10-19')
const again = mergeWalk(m.list, plain.map(p => (p.n === 2 ? { ...p, title: 'Side gate latch is broken', unsure: false } : p)), flagged, walk, ['n9'])
eq('the same walk again adds nothing and takes the new words', [again.list.items.length, again.fresh.map(i => i.id + ' ' + i.title + ' ' + (i.unsure ? 'unsure' : 'sure'))], [6, ['n1 Side gate latch is broken sure']])
const edited = saveIssue(m.list, { id: 'n1', title: 'Side gate will not stay shut' }, today)
eq('a person rewording it clears the guess', [edited.issue.title, edited.issue.unsure], ['Side gate will not stay shut', undefined])
const after = mergeWalk(edited.list, plain, flagged, walk, ['n9'])
eq('unless they say it is still a guess', saveIssue(m.list, { id: 'n1', title: 'Side gate will not stay shut', unsure: true }, today).issue.unsure, true)
eq('and the walk written again leaves a person\'s words alone', after.fresh[0].title, 'Side gate will not stay shut')
const hid = saveIssue(m.list, { id: 'n1', state: 'hidden' }, today)
eq('a hidden item stays out of the letter when the walk is written again', mergeWalk(hid.list, plain, flagged, walk).fresh.length, 0)

// ── by hand ──────────────────────────────────────────────────────────────────────────────────────
const added = saveIssue(list1, { title: 'pool umbrella', detail: 'The umbrella broke.', taskId: '55', note: 'Replacement on order' }, today, 'm1')
eq('added by a person: dated today, tidied', [added.issue.id, added.issue.title, added.issue.source, added.issue.raisedOn, added.issue.taskId], ['m1', 'Pool umbrella', 'manual', today, '55'])
eq('its own day when given', saveIssue(list1, { title: 'x', raisedOn: '2026-10-19' }, today, 'm2').issue.raisedOn, '2026-10-19')
eq('done by hand takes today', saveIssue(list1, { id: 'new', state: 'done' }, today).issue.doneOn, today)
eq('a walk item keeps where it came from', saveIssue(m.list, { id: 'n1', source: 'manual', reportCode: '' }, today).issue.reportCode, 'w1:2')
eq('no title: not saved', saveIssue(list1, { detail: 'x' }, today).error, 'An item needs a title.')

// ── the writer's brief ───────────────────────────────────────────────────────────────────────────
const brief = plainBrief({ programName: 'Harbor House', place: 'Exterior walk', date: '2026-12-01', facts: 'There is no spa. The sunken square by the pool is a lounge.', flagged, open: [{ id: 'old', title: 'Old thing', detail: '' }] })
ok('names the place and the walk', brief.includes('Property: Harbor House, Exterior walk. Walk of 2026-12-01.'))
ok('carries the facts about the place', brief.includes('FACTS ABOUT THIS PROPERTY:\nThere is no spa.'))
ok('lists what is open by id', brief.includes('- old: Old thing'))
ok('each line: section, checklist line, answer, note, photo count', brief.includes('LINE 2\nSection: 6. Perimeter\nChecklist line: Side gate: closes and latches?\nAnswer: NO\nNote: (none)\nPhotos: 4'))
ok('a close-out line says so', brief.includes('Answer: YES (close-out: the walker on the week)'))
ok('the system prompt asks for JSON, plain words, no invention, and to use the facts', /Return JSON only/.test(PLAIN_SYSTEM) && /Do not invent/.test(PLAIN_SYSTEM) && /FACTS ABOUT THIS PROPERTY/.test(PLAIN_SYSTEM) && /"unsure": true/.test(PLAIN_SYSTEM))
eq('two photos a line, four when a NO has no note', [writerPhotoCount(flagged[0]), writerPhotoCount(flagged[1])], [2, 4])
ok('the writer speaks as the company, never as itself', /never "I"/.test(PLAIN_SYSTEM) && /company name/.test(PLAIN_SYSTEM))
eq('the writer gets a small photo', writerPhoto('https://s3.amazonaws.com/brzw-photos/ab12.jpg'), 'https://images.breezeway.io/640x640xfill/brzw-photos/ab12.jpg')

console.log(`walk-issues: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
