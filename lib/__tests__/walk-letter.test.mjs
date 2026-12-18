// node lib/__tests__/walk-letter.test.mjs
// THE OWNER LETTER FOR A WALK (Jon, 2026-12-03: "just take it from that one inspection that we created
// and generate the email each week"). The letter is written from the walk's own lines and nothing
// else; a weekly walk nobody finished is looked at two days after its day. Every name is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { longDay, isCloseOut, itemTitle, itemCheck, thumbUrl, inRouteOrder, goodOrder, letterSubject, letterHtml, docFromLetter, cleanDoc, reviewFlags, weekStart, dueThisWeek, weekVerdict, templateStem, namedForTemplate, handMadeWalkThisWeek, GRACE_DAYS, MIN_ANSWERED } = await import('../walk-letter.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── days ─────────────────────────────────────────────────────────────────────────────────────────
eq('a day in words', longDay('2026-12-01'), 'December 1')
eq('with its weekday', longDay('2026-12-01', true), 'Tuesday, December 1')
eq('not a date', longDay('soon'), '')

// ── what a line is about ─────────────────────────────────────────────────────────────────────────
eq('before the colon', itemTitle('Rooftop condensers (from a safe vantage): running, no rattle or vibration'), 'Rooftop condensers')
eq('brackets are for the walker', itemTitle('Spa (if operating): water clear, rail secure?'), 'Spa')
eq('no colon: cut where the test starts', itemTitle('Stucco, paint and sealant around wall units and windows sound, no stains below the sleeves'), 'Stucco, paint and sealant around wall units and windows')
eq('a plain line stays', itemTitle('Gate latches'), 'Gate latches')
eq('the test after the colon', itemCheck('Pool fence intact: gate self-closes, no gaps?'), 'gate self-closes, no gaps')
ok('close-out is the walker, not the building', isCloseOut('9. Close-out') && isCloseOut('Closeout') && !isCloseOut('4. Courtyard, pool and spa'))
eq('route order, whatever order the lines came in', inRouteOrder([{ section: '6. b' }, { section: 'Notes' }, { section: '1. a' }, { section: '10. z' }, { section: '2. c' }]).map(x => x.section), ['1. a', '2. c', '6. b', '10. z', 'Notes'])
eq('a Breezeway photo is cut to size', thumbUrl('https://s3.amazonaws.com/brzw-photos/0a1b2c3d-aaaa.jpg'), 'https://images.breezeway.io/320x240xfill/brzw-photos/0a1b2c3d-aaaa.jpg')
eq('any other picture is left alone', thumbUrl('https://img.example/a.jpg'), 'https://img.example/a.jpg')

// ── what passed ──────────────────────────────────────────────────────────────────────────────────
const it = (section, action, state, note = '') => ({ section, action, state, note, photos: [] })
const good = goodOrder([
  it('8. Life safety', 'Extinguishers in place', 'pass'),
  it('1. Street front', 'Lot lighting: every fixture lit', 'pass'),
  it('2. Front building', 'Rooftop condensers: running', 'pass', 'Rust on two bases.'),
  it('6. Perimeter', 'Side gate: closes', 'issue'),
  it('9. Close-out', 'Repairs verified', 'pass'),
  it('7. Utilities', 'Water meter read', 'open'),
])
eq('clean checks, in route order, close-out and noted lines left out', [good.clean, good.sections], [2, ['Street front', 'Life safety']])
eq('answered and blank', [good.answered, good.unanswered], [5, 1])

// ── the letter ───────────────────────────────────────────────────────────────────────────────────
const letter = {
  programName: 'Harbor House', place: 'Exterior walk', scheduledDate: '2026-11-30', walkedOn: '2026-12-01',
  fresh: [
    { title: 'Side gate does not latch', detail: 'The latch on the side gate does not catch, so the gate swings open', photos: ['https://img.example/b.jpg', 'https://s3.amazonaws.com/brzw-photos/ab12.jpg', 'https://img.example/c.jpg'] },
    { title: 'Stained wood under the rear stairs', detail: 'Needs a closer look.', photos: [], unsure: true },
  ],
  open: [
    { title: 'Pool umbrella', detail: 'The umbrella broke.', photos: [], since: '2026-11-23', status: 'Scheduled Dec 10', note: 'Replacement arrives December 10 to 14' },
    { title: 'Door hinges', detail: '', photos: [], since: '2026-11-23', status: 'Open', note: '' },
  ],
  fixed: [{ title: 'Path lights repaired', detail: 'They come on with the timer again' }, { title: 'String lights replaced', on: '2026-12-02' }],
  clean: 7, sections: ['Street front', 'Life safety'], writer: 'ai',
}
eq('the subject is the week', letterSubject(letter), 'Harbor House, exterior walk, week of November 30')
eq('a place named like the program is said once', letterSubject({ ...letter, place: 'Harbor House' }), 'Harbor House, week of November 30')
eq('a walk nobody finished takes its week from the task', letterSubject({ ...letter, walkedOn: '', scheduledDate: '2026-12-02' }), 'Harbor House, exterior walk, week of November 30')
eq('a bigger Breezeway photo when asked', thumbUrl('https://s3.amazonaws.com/brzw-photos/ab12.jpg', '520x390'), 'https://images.breezeway.io/520x390xfill/brzw-photos/ab12.jpg')

// ── the first draft of the document ──────────────────────────────────────────────────────────────
const withIds = { ...letter, fresh: letter.fresh.map((x, i) => ({ ...x, id: 'f' + i, more: i === 0 ? x.photos.concat(['https://img.example/extra.jpg']) : undefined })), open: letter.open.map((x, i) => ({ ...x, id: 'o' + i })) }
const doc = docFromLetter(withIds, { greeting: 'Ana and Lee', to: ['Ana@Example.com', 'not an address', 'ana@example.com'] })
eq('heading and the small line over it', [doc.kicker, doc.heading], ['Harbor House, exterior walk', 'Week of November 30'])
eq('subject and greeting', [doc.subject, doc.greeting], ['Harbor House, exterior walk, week of November 30', 'Ana and Lee'])
eq('the opening line counts what follows', doc.intro, 'Here is this week’s exterior walk, done on Tuesday, December 1. 2 new items, 2 still open and 2 fixed.')
eq('a walk nobody finished names no day; nothing new says so', docFromLetter({ ...letter, walkedOn: '', fresh: [], open: [], fixed: [] }).intro, 'Here is this week’s exterior walk. Nothing new came up.')
eq('a new item starts with two photos and keeps the rest to pick from', [doc.fresh[0].id, doc.fresh[0].photos.length, doc.fresh[0].more.length], ['f0', 2, 4])
eq('a guess stays marked for the editor', [doc.fresh[0].unsure, doc.fresh[1].unsure], [undefined, true])
eq('where an open item stands: its status and its note, "Open" says nothing', doc.open.map(o => o.id + ' | ' + o.stands + ' | ' + o.since), ['o0 | Scheduled Dec 10. Replacement arrives December 10 to 14 | 2026-11-23', 'o1 |  | 2026-11-23'])
eq('fixed carries its day', doc.fixed, [{ title: 'Path lights repaired', detail: 'They come on with the timer again' }, { title: 'String lights replaced', detail: 'Done December 2' }])
eq('the two closing lines', [doc.good, doc.closing], ['Everything else we checked on the walk was in good order.', 'Please let us know which of these you would like us to handle, and we will schedule accordingly.'])
eq('only real addresses, once each', doc.to, ['ana@example.com'])
eq('a quiet walk asks nothing', [docFromLetter({ ...letter, fresh: [], open: [] }).closing, docFromLetter({ ...letter, fresh: [], open: [] }).good, docFromLetter({ ...letter, clean: 0 }).good], ['', 'Everything we checked on the walk was in good order.', ''])

// ── the document from the editor, made safe ──────────────────────────────────────────────────────
const typed = cleanDoc({ ...doc, subject: '  Harbor   House this week ', greeting: 'Ana', intro: 'Line one\n\nline two',
  fresh: [{ id: 'f0!', title: 'Gate will not latch. ', detail: 'x', photos: ['https://img.example/a.jpg', 'javascript:alert(1)', 'https://img.example/a.jpg', 'https://img.example/b.jpg', 'https://img.example/c.jpg', 'https://img.example/d.jpg', 'https://img.example/e.jpg'], more: [] }, { id: '', title: '  ', detail: 'no title' }],
  open: [{ id: 'o0', title: 'Umbrella', stands: 'On order', since: 'soon' }], fixed: [{ title: '', detail: 'x' }, { title: 'Lights', detail: '' }],
  to: ['ana@example.com', 'lee@example.com; drop table', 'LEE@example.com'], edited: '2026-12-04T10:00:00Z', by: 'pat@example.com' })
eq('text is flattened and trimmed', [typed.subject, typed.intro], ['Harbor House this week', 'Line one line two'])
eq('an item with no title is dropped; ids, titles and photos are tidied; four photos at most', [typed.fresh.length, typed.fresh[0].id, typed.fresh[0].title, typed.fresh[0].photos.length], [1, 'f0', 'Gate will not latch', 4])
ok('no script address survives', !JSON.stringify(typed).includes('javascript:'))
eq('a bad day is no day', typed.open[0].since, '')
eq('fixed with no title is dropped', typed.fixed, [{ title: 'Lights', detail: '' }])
eq('addresses: real ones, lower case, once', typed.to, ['ana@example.com', 'lee@example.com'])
eq('who saved it and when', [typed.edited, typed.by], ['2026-12-04T10:00:00Z', 'pat@example.com'])
eq('nothing at all still makes a document', cleanDoc(null).fresh.length + cleanDoc('x').to.length, 0)

// ── the email ────────────────────────────────────────────────────────────────────────────────────
const html = letterHtml(doc, { listLink: 'https://app.example/walks/open/abc', sign: { first: 'Pat', lines: ['Pat Doe', 'General Manager'] } })
ok('the heading, with the small line over it', html.includes('>Harbor House, exterior walk</p>') && /<h1[^>]*>Week of November 30<\/h1>/.test(html))
ok('greets the people named, then the opening line', html.includes('Hi Ana and Lee,') && html.includes('2 new items, 2 still open and 2 fixed.'))
ok('new this week is numbered: the title, then a plain sentence under it', /<h2[^>]*>New this week<\/h2><ol[^>]*decimal/.test(html) && html.includes('<b>Side gate does not latch</b><br>The latch on the side gate does not catch, so the gate swings open.'))
ok('its photos, cut to size, opening the picture; only the ones chosen', html.includes('<a href="https://s3.amazonaws.com/brzw-photos/ab12.jpg"><img src="https://images.breezeway.io/520x390xfill/brzw-photos/ab12.jpg"') && !html.includes('img.example/c.jpg') && !html.includes('extra.jpg'))
ok('still open says where it stands and since when', html.includes('<b>Pool umbrella</b><br>Scheduled Dec 10. Replacement arrives December 10 to 14.') && html.includes('Reported November 23.'))
ok('fixed', html.includes('<b>Path lights repaired</b><br>They come on with the timer again.') && html.includes('<b>String lights replaced</b><br>Done December 2.'))
ok('one line for the rest, a button to the live list, the closing, the signature', html.includes('Everything else we checked on the walk was in good order.') && html.includes('href="https://app.example/walks/open/abc"') && html.includes('See every open item and where it stands') && html.includes('Please let us know which of these') && html.includes('Thank you,<br>Pat') && html.includes('<b>Pat Doe</b><br>General Manager'))
ok('the only link out is the live list', (html.match(/<a href="https:\/\/app\.example/g) || []).length === 1)
ok('simple blocks only, so a mail program can still edit it', !/<table|<td|<style/.test(html))
ok('nothing about how it was made, no checklist words', !/Lighthouse|Breezeway task|SAMPLE|Marked as|The check was/.test(html))
const typedHtml = letterHtml({ ...doc, greeting: '', intro: 'My own opening.', fresh: [], open: [], fixed: [], good: '', closing: '' }, {})
ok('what is typed is what is sent; an empty part is left out', typedHtml.includes('Hello,') && typedHtml.includes('My own opening.') && !/New this week|Still open|Fixed|good order|Please let us know|See every open item/.test(typedHtml))
ok('a sample says SAMPLE', letterHtml(doc, { sample: true }).includes('<b>SAMPLE.</b>'))
ok('words cannot break out of the page', letterHtml({ ...doc, fresh: [{ id: '', title: '<script>x</script>', detail: '', photos: [], more: [] }] }, {}).includes('&lt;script&gt;'))

// ── what the reviewers are told ──────────────────────────────────────────────────────────────────
eq('a guess from the photos is flagged', reviewFlags(letter), ['1 new item is a best guess from the photos, because the walker left no note: check the wording.'])
eq('an unfinished walk is said first', reviewFlags({ ...letter, unfinished: true, answered: 7, unanswered: 1 })[0], 'The walk was not marked finished in Breezeway: 7 lines answered, 1 left blank.')
eq('no writer: reword before it goes', reviewFlags({ ...letter, writer: 'own words', writerWhy: 'AI is not configured' }), ['The items are in the checklist\'s own words (AI is not configured): reword them before it goes.'])
eq('nothing at all', reviewFlags({ ...letter, fresh: [], open: [] }), ['Nothing is new and nothing is open.'])

// ── the week ─────────────────────────────────────────────────────────────────────────────────────
eq('the Monday of a Thursday', weekStart('2026-12-03'), '2026-11-30')
eq('the Monday of a Sunday', weekStart('2026-12-06'), '2026-11-30')
eq('the Monday of a Monday', weekStart('2026-11-30'), '2026-11-30')
eq('a Monday walk is due Monday', dueThisWeek([1], '2026-12-03'), '2026-11-30')
eq('a Friday walk is due Friday', dueThisWeek([5], '2026-12-01'), '2026-12-04')
eq('every day is not a weekly walk', dueThisWeek([0, 1, 2, 3, 4, 5, 6], '2026-12-03'), '')
eq('no day set', dueThisWeek([], '2026-12-03'), '')
const v = (over) => weekVerdict({ days: [1], today: '2026-12-02', filedThisWeek: false, answered: 0, alreadyNoted: false, ...over })
eq('grace is two days', GRACE_DAYS, 2)
eq('Tuesday: too early to call', v({ today: '2026-12-01', answered: 20 }), 'nothing')
eq('Wednesday, enough answered: draft it as it stands', v({ answered: MIN_ANSWERED }), 'file')
eq('Wednesday, barely started: say there is no walk', v({ answered: MIN_ANSWERED - 1 }), 'note')
eq('the note is sent once a week', v({ alreadyNoted: true }), 'nothing')
eq('a noted week still drafts when the walk fills in', v({ alreadyNoted: true, answered: 12, today: '2026-12-04' }), 'file')
eq('a letter already filed this week ends it', v({ filedThisWeek: true, answered: 30 }), 'nothing')
eq('a Friday walk is not chased on Thursday', v({ days: [5], today: '2026-12-03' }), 'nothing')
eq('a Friday walk is looked at on Sunday', v({ days: [5], today: '2026-12-06' }), 'note')

// ── a walk made by hand from the checklist ───────────────────────────────────────────────────────
eq('version and cadence are not the name', [templateStem('Harbor Walk 1.0'), templateStem('Harbor Walk Weekly 1.0'), templateStem('Harbor Walk v2')], ['harbor walk', 'harbor walk', 'harbor walk'])
ok('a task named for the checklist is the walk', namedForTemplate('Harbor Walk Weekly 1.0', 'Harbor Walk 1.0'))
ok('another checklist is not', !namedForTemplate('Harbor Office Cleaning', 'Harbor Walk 1.0'))
ok('a longer name is not', !namedForTemplate('Harbor Walk fix: gate latch', 'Harbor Walk 1.0'))
ok('a one-word template matches nothing', !namedForTemplate('Walk', 'Walk 1.0'))
ok('no template, no match', !namedForTemplate('Harbor Walk 1.0', ''))

// ── the week's walk made by hand (2026-12-15) ───────────────────────────────────────────────────
const W = (id, name, date, done = false, gone = false) => ({ id, name, date, done, gone })
const T = 'Harbor Walk 1.0'
eq('nothing this week, nothing found', handMadeWalkThisWeek([W('11', 'Harbor Walk Weekly 1.0', '2026-12-12')], T, '2026-12-14'), null)
eq('an open one this week is the walk', handMadeWalkThisWeek([W('12', 'Harbor Walk Weekly 1.0', '2026-12-15')], T, '2026-12-16'), { id: '12', date: '2026-12-15', state: 'open' })
eq('open wins over done', handMadeWalkThisWeek([W('13', 'Harbor Walk Weekly 1.0', '2026-12-14', true), W('14', 'Harbor Walk Weekly 1.0', '2026-12-15')], T, '2026-12-17'), { id: '14', date: '2026-12-15', state: 'open' })
eq('a finished one this week counts', handMadeWalkThisWeek([W('15', 'Harbor Walk Weekly 1.0', '2026-12-14', true)], T, '2026-12-18'), { id: '15', date: '2026-12-14', state: 'done' })
eq('a removed one never counts', handMadeWalkThisWeek([W('16', 'Harbor Walk Weekly 1.0', '2026-12-14', false, true)], T, '2026-12-14'), null)
eq('another checklist never counts', handMadeWalkThisWeek([W('17', 'Harbor Office Cleaning', '2026-12-14')], T, '2026-12-14'), null)
eq('a walk filed ahead this week counts', handMadeWalkThisWeek([W('18', 'Harbor Walk Weekly 1.0', '2026-12-18')], T, '2026-12-14'), { id: '18', date: '2026-12-18', state: 'open' })
eq('newest open of two', handMadeWalkThisWeek([W('19', 'Harbor Walk Weekly 1.0', '2026-12-14'), W('20', 'Harbor Walk Weekly 1.0', '2026-12-16')], T, '2026-12-16').id, '20')
eq('no template, nothing', handMadeWalkThisWeek([W('21', 'Harbor Walk Weekly 1.0', '2026-12-14')], '', '2026-12-14'), null)

console.log(`walk-letter: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
