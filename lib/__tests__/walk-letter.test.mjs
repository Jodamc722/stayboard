// node lib/__tests__/walk-letter.test.mjs
// THE OWNER LETTER FOR A WALK (Jon, 2026-12-03: "just take it from that one inspection that we created
// and generate the email each week"). The letter is written from the walk's own lines and nothing
// else; a weekly walk nobody finished is looked at two days after its day. Every name is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { longDay, isCloseOut, itemTitle, itemCheck, thumbUrl, inRouteOrder, letterParts, letterSubject, letterHtml, reviewFlags, weekStart, dueThisWeek, weekVerdict, templateStem, namedForTemplate, GRACE_DAYS, MIN_ANSWERED } = await import('../walk-letter.ts')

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
eq('no colon, ", no "', itemTitle('Mulch and beds not washed onto pavers, no pest harborage, rodent burrows or ant mounds'), 'Mulch and beds not washed onto pavers')
eq('a plain line stays', itemTitle('Gate latches'), 'Gate latches')
eq('nothing', itemTitle(''), '')
eq('the test after the colon', itemCheck('Pool fence intact: gate self-closes, no gaps?'), 'gate self-closes, no gaps')
ok('close-out is the walker, not the building', isCloseOut('9. Close-out') && isCloseOut('Closeout') && !isCloseOut('4. Courtyard, pool and spa'))

// ── the walk, sorted ─────────────────────────────────────────────────────────────────────────────
const it = (section, action, state, note = '', photos = []) => ({ section, action, state, note, photos, response: state === 'issue' ? 'No' : state === 'pass' ? 'Yes' : '' })
const walk = {
  programName: 'Harbor House', place: 'Exterior walk', scheduledDate: '2026-11-30', walkedOn: '2026-12-01', finishedBy: 'Sam Rivers',
  // Out of order on purpose: Breezeway hands the lines back in no order.
  items: [
    it('6. Perimeter', 'Side gate: closes and latches', 'issue', 'Latch does not catch.', ['https://img.example/b.jpg', 'https://img.example/c.jpg', 'https://img.example/d.jpg', 'https://img.example/e.jpg']),
    it('8. Life safety', 'Extinguishers in place, gauges in the green', 'pass'),
    it('1. Street front', 'Lot lighting: every fixture lit at dusk', 'pass'),
    it('2. Front building', 'Rooftop condensers (from a safe vantage): running, no rattle', 'pass', 'Rust on two unit bases.', ['https://img.example/a.jpg']),
    it('5. Rear building', 'Wood-slat wall and under-stair storage: no rot, loose boards or pests', 'issue'),
    it('9. Close-out', 'Completed repairs verified in person', 'pass', 'Path lights repaired and on their timer.'),
    it('9. Close-out', 'Unresolved items carried forward with the reason noted', 'issue'),
    it('7. Utilities', 'Water meter reading written in the note', 'open'),
  ],
  carried: [{ action: 'Pool gate: self-closes and self-latches', note: 'Hinge spring is weak.', photos: [], date: '2026-11-24' }],
}
const parts = letterParts(walk)
eq('issues on the building need attention', parts.attention.map(x => x.title), ['Wood-slat wall and under-stair storage', 'Side gate'])
ok('an issue with no note says it was marked, and the check', /^Marked as an issue on the walk\. The check was: no rot, loose boards or pests\.$/.test(parts.attention[0].text))
eq('an issue with a note says the note', parts.attention[1].text, 'Latch does not catch.')
eq('three photos an item, no more', parts.attention[1].photos.length, 3)
eq('a yes with a note is noted', parts.noted.map(x => x.title + ' | ' + x.text), ['Rooftop condensers | Rust on two unit bases.'])
eq('close-out notes are follow-up, never an issue', parts.followUp, ['Path lights repaired and on their timer.'])
eq('clean checks and their sections', [parts.clean, parts.sections], [2, ['Street front', 'Life safety']])
eq('answered and blank', [parts.answered, parts.unanswered], [7, 1])
eq('what is still open comes along', parts.carried.map(c => c.title + ' | ' + c.date), ['Pool gate | 2026-11-24'])

// ── the letter ───────────────────────────────────────────────────────────────────────────────────
eq('the subject is the week', letterSubject(walk), 'Harbor House, exterior walk, week of November 30 (with photos)')
eq('no photos, no promise of them', letterSubject({ ...walk, items: walk.items.map(x => ({ ...x, photos: [] })) }), 'Harbor House, exterior walk, week of November 30')
eq('a place named like the program is said once', letterSubject({ ...walk, place: 'Harbor House', items: [] }), 'Harbor House, week of November 30')
eq('a walk nobody finished takes its week from the task', letterSubject({ ...walk, walkedOn: '', scheduledDate: '2026-12-02', items: [] }), 'Harbor House, exterior walk, week of November 30')
ok('a walk nobody finished names no day', letterHtml({ ...walk, walkedOn: '', finishedBy: '' }, {}).includes('exterior walk for Harbor House, with photos.'))
eq('a line with no colon, marked NO with no note: the whole line, said once', letterParts({ ...walk, items: [it('6. Perimeter', 'Mulch and beds not washed onto pavers, no pest harborage or ant mounds', 'issue')] }).attention.map(x => x.title + ' | ' + x.text), ['Mulch and beds not washed onto pavers, no pest harborage or ant mounds | Marked as an issue on the walk.'])
eq('route order, whatever order the lines came in', inRouteOrder([{ section: '6. b' }, { section: 'Notes' }, { section: '1. a' }, { section: '10. z' }, { section: '2. c' }]).map(x => x.section), ['1. a', '2. c', '6. b', '10. z', 'Notes'])
eq('a Breezeway photo is cut to size', thumbUrl('https://s3.amazonaws.com/brzw-photos/0a1b2c3d-aaaa.jpg'), 'https://images.breezeway.io/320x240xfill/brzw-photos/0a1b2c3d-aaaa.jpg')
eq('any other picture is left alone', thumbUrl('https://img.example/a.jpg'), 'https://img.example/a.jpg')
const html = letterHtml(walk, { greeting: 'Ana and Lee', link: 'https://app.example/walks/abc', sign: { first: 'Pat', lines: ['Pat Doe', 'General Manager'] } })
ok('greets the people named', html.includes('Hi Ana and Lee,'))
ok('says which walk, the day and who walked', html.includes('exterior walk for Harbor House, walked on Tuesday, December 1 by Sam Rivers, with photos.'))
ok('needs attention is numbered', /<h2[^>]*>Needs attention<\/h2><ol/.test(html) && html.includes('<b>Side gate.</b> Latch does not catch.'))
ok('noted, open and follow-up each have a heading', ['Also noted on the walk', 'Still open from earlier walks', 'Repairs and follow-up'].every(h => html.includes(h)))
ok('the carried item says since when', html.includes('Open since November 24.'))
ok('the rest is one line', html.includes('The other 2 checks on the walk were in good order: street front, life safety.'))
ok('photos are thumbnails that open the picture', html.includes('<a href="https://img.example/b.jpg"><img src="https://img.example/b.jpg"') && letterHtml({ ...walk, items: [it('1', 'Gate: closes', 'issue', 'Stuck.', ['https://s3.amazonaws.com/brzw-photos/ab12.jpg'])] }, {}).includes('<a href="https://s3.amazonaws.com/brzw-photos/ab12.jpg"><img src="https://images.breezeway.io/320x240xfill/brzw-photos/ab12.jpg"'))
ok('the close-out issue is nowhere in the letter', !html.includes('Unresolved items'))
ok('the full walk is linked', html.includes('href="https://app.example/walks/abc"'))
ok('asks which they want handled, and signs', html.includes('Please let us know which of these') && html.includes('Thank you,<br>Pat') && html.includes('<b>Pat Doe</b><br>General Manager'))
ok('nothing about how it was made', !/Lighthouse|Breezeway|SAMPLE/.test(html))
const quiet = letterHtml({ ...walk, carried: [], items: walk.items.filter(x => x.state === 'pass' && !x.note) }, {})
ok('a quiet walk says so, greets nobody by name, asks nothing', quiet.includes('Hello,') && quiet.includes('Nothing on this walk was marked as needing attention.') && quiet.includes('All 2 checks were in good order') && !quiet.includes('Please let us know'))
ok('a sample says SAMPLE', letterHtml(walk, { sample: true }).includes('<b>SAMPLE.</b>'))
ok('a note cannot break out of the page', letterHtml({ ...walk, items: [it('1', 'Gate: closes', 'issue', '<script>x</script>')] }, {}).includes('&lt;script&gt;'))

// ── what the reviewers are told ──────────────────────────────────────────────────────────────────
eq('bare issues and missing photos', reviewFlags(walk), ['1 issue has no note: say what was found before it goes.', '1 issue has no photo.'])
eq('an unfinished walk is said first', reviewFlags({ ...walk, unfinished: true })[0], 'The walk was not marked finished in Breezeway: 7 lines answered, 1 left blank.')
eq('nothing found at all', reviewFlags({ ...walk, items: [it('1', 'Lot lighting: lit', 'pass')] }), ['Nothing was marked as an issue and no notes were left.'])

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

console.log(`walk-letter: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
