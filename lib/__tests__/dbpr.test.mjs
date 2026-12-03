// node lib/__tests__/dbpr.test.mjs
// THE DBPR INSPECTION CHECKLIST (Jon, 2026-12-02): every requirement its own line, one Breezeway task
// while anything is open, a round that closes when every line is checked and reopens after the interval.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../dbpr-rules.ts')
const { DEFAULT_ITEMS, DEFAULT_EVERY_DAYS, DEFAULT_WITHIN_DAYS, cleanState, cleanPlace, itemsOf, sectionsOf, progress, nextDue, openRound, finishRound, cleanInitials, scheduleInspection, addPhoto, removePhoto, MAX_PHOTOS, lateDays, taskTitle, taskNote, isOurTitle, step, addDays } = R

// Every mark is signed; the tests sign as JM unless they are about the signature itself.
const markItem = (p, items, id, state, by, at, note, initials = 'jm') => R.markItem(p, items, id, state, by, at, note, initials)

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// The requirements as Jon listed them
eq('22 lines', DEFAULT_ITEMS.length, 22)
eq('five sections, in his order', sectionsOf(DEFAULT_ITEMS).map(s => [s.section, s.items.length]), [['Plumbing & Sanitation', 6], ['Fire & Life Safety', 7], ['Guest Room Security', 1], ['Posters, Signs & Notices', 4], ['Building & Exterior', 4]])
ok('every line has its own id', new Set(DEFAULT_ITEMS.map(i => i.id)).size === 22)
eq('the if-applicable lines', DEFAULT_ITEMS.filter(i => i.ifApplicable).map(i => i.id), ['pn-surcharge', 'pn-sanitization', 'be-boiler', 'be-balcony'])
ok('no saved list means the default', itemsOf({ items: null }) === DEFAULT_ITEMS)
ok('a saved list replaces it', itemsOf({ items: [{ id: 'a', section: 'S', text: 'T' }] }).length === 1)

const today = '2026-12-02'
const eden = cleanPlace({ ref: 'Eden', people: [{ id: 7, name: 'Sam' }, { id: 7, name: 'Sam again' }, { id: 0, name: 'nobody' }] })
eq('a building as saved', [eden.id, eden.label, eden.on, eden.everyDays, eden.withinDays, eden.people, eden.round, eden.history], ['eden', 'Eden', true, DEFAULT_EVERY_DAYS, DEFAULT_WITHIN_DAYS, [{ id: 7, name: 'Sam' }], null, []])
ok('no building, no place', cleanPlace({ label: 'x' }) === null)
eq('odd numbers fall back', [cleanPlace({ ref: 'A', everyDays: 2, withinDays: 999 }).everyDays, cleanPlace({ ref: 'A', everyDays: 2, withinDays: 999 }).withinDays], [DEFAULT_EVERY_DAYS, DEFAULT_WITHIN_DAYS])

// First round
const s0 = step(eden, DEFAULT_ITEMS, today)
eq('never done: a round opens today and wants a task', [s0.open, s0.wantTask, s0.title, s0.why], [true, true, 'DBPR Inspection Checklist: Eden · 22 of 22 left', 'first round'])
ok('switched off: nothing', !step({ ...eden, on: false }, DEFAULT_ITEMS, today).open && !step({ ...eden, on: false }, DEFAULT_ITEMS, today).wantTask)
let p = { ...eden, round: openRound(eden, today) }
eq('the round and its finish-by day', [p.round.startedOn, p.round.dueOn, p.round.taskId, p.round.photos, p.round.inspectionOn], [today, '2026-12-16', null, {}, null])
eq('nothing checked yet', progress(DEFAULT_ITEMS, p.round), { total: 22, done: 0, na: 0, needed: 0, unchecked: 22, left: 22, complete: false })

// Marking lines
const at = '2026-12-02T15:00:00Z'
let r = markItem(p, DEFAULT_ITEMS, 'ps-mop-sink', 'done', 'a@x.com', at)
ok('completed', r.ok && r.place.round.marks['ps-mop-sink'].state === 'done' && r.place.round.marks['ps-mop-sink'].by === 'a@x.com')
p = r.place
r = markItem(p, DEFAULT_ITEMS, 'fl-extinguisher', 'needed', 'a@x.com', at, 'replace the one on level 2')
ok('needed, with what is needed', r.ok && r.place.round.marks['fl-extinguisher'].note === 'replace the one on level 2')
p = r.place
ok('an if-applicable line can be N/A with no reason', markItem(p, DEFAULT_ITEMS, 'be-boiler', 'na', 'a@x.com', at).ok)
const noWhy = markItem(p, DEFAULT_ITEMS, 'ps-ice-machine', 'na', 'a@x.com', at)
eq('any other line needs the reason', [noWhy.ok, noWhy.error], [false, 'Say why this does not apply at Eden.'])
ok('with the reason it is taken', markItem(p, DEFAULT_ITEMS, 'ps-ice-machine', 'na', 'a@x.com', at, 'no ice machine on site').ok)
ok('a line that is not on the list', !markItem(p, DEFAULT_ITEMS, 'nope', 'done', 'a', at).ok)
ok('no round open', !markItem(eden, DEFAULT_ITEMS, 'ps-mop-sink', 'done', 'a', at).ok)
eq('one done, one needed: 21 left', [progress(DEFAULT_ITEMS, p.round).left, progress(DEFAULT_ITEMS, p.round).needed, progress(DEFAULT_ITEMS, p.round).unchecked], [21, 1, 20])
ok('undo clears the line', !markItem(p, DEFAULT_ITEMS, 'ps-mop-sink', null, 'a', at).place.round.marks['ps-mop-sink'])
ok('marking never changes the original', eden.round === null)

// Signed with initials, and dated
eq('the mark carries the initials, in capitals, and the moment', [p.round.marks['ps-mop-sink'].initials, p.round.marks['ps-mop-sink'].at], ['JM', at])
const unsigned = R.markItem(p, DEFAULT_ITEMS, 'ps-garbage', 'done', 'a@x.com', at, '', '')
eq('no initials, no mark', [unsigned.ok, unsigned.error, !!unsigned.place.round.marks['ps-garbage']], [false, 'Sign with your initials (two to four letters).', false])
ok('one letter is not a signature', !R.markItem(p, DEFAULT_ITEMS, 'ps-garbage', 'done', 'a', at, '', 'j').ok)
ok('needed and not applicable are signed too', !R.markItem(p, DEFAULT_ITEMS, 'ps-garbage', 'needed', 'a', at, 'no lids', '').ok && !R.markItem(p, DEFAULT_ITEMS, 'be-boiler', 'na', 'a', at, '', '').ok)
ok('undo needs no signature', R.markItem(p, DEFAULT_ITEMS, 'ps-mop-sink', null, 'a', at).ok)
eq('initials as typed', [cleanInitials('j.m.'), cleanInitials(' jdm '), cleanInitials('J'), cleanInitials('abcde'), cleanInitials('j2m'), cleanInitials(null)], ['JM', 'JDM', '', '', 'JM', ''])

// Photos: optional, per line, on the round
const ph = (n) => ({ url: 'https://files.test/dbpr/eden/' + n + '.jpg', by: 'a@x.com', at })
let withPhoto = addPhoto(p, DEFAULT_ITEMS, 'fl-exits', ph(1))
ok('a photo on a line that is not marked yet', withPhoto.ok && withPhoto.place.round.photos['fl-exits'].length === 1 && !withPhoto.place.round.marks['fl-exits'])
ok('a line can be completed with no photo at all', markItem(p, DEFAULT_ITEMS, 'fl-exits', 'done', 'a', at).ok)
ok('marking a line keeps its photos', markItem(withPhoto.place, DEFAULT_ITEMS, 'fl-exits', 'done', 'a', at).place.round.photos['fl-exits'].length === 1)
ok('undo keeps them too', markItem(markItem(withPhoto.place, DEFAULT_ITEMS, 'fl-exits', 'done', 'a', at).place, DEFAULT_ITEMS, 'fl-exits', null, 'a', at).place.round.photos['fl-exits'].length === 1)
let many = p
for (let i = 0; i < MAX_PHOTOS; i++) many = addPhoto(many, DEFAULT_ITEMS, 'fl-exits', ph(i)).place
eq('six a line, then no more', [many.round.photos['fl-exits'].length, addPhoto(many, DEFAULT_ITEMS, 'fl-exits', ph(99)).ok], [MAX_PHOTOS, false])
ok('only a stored photo is taken', !addPhoto(p, DEFAULT_ITEMS, 'fl-exits', { url: 'javascript:alert(1)', by: 'a', at }).ok)
ok('not on a line that does not exist, nor with no round', !addPhoto(p, DEFAULT_ITEMS, 'nope', ph(1)).ok && !addPhoto(eden, DEFAULT_ITEMS, 'fl-exits', ph(1)).ok)
ok('taking the last photo off clears the line', !removePhoto(withPhoto.place, 'fl-exits', ph(1).url).round.photos['fl-exits'])
ok('photos survive a save and a read', cleanState(JSON.parse(JSON.stringify({ places: [withPhoto.place] }))).places[0].round.photos['fl-exits'][0].url === ph(1).url)

// An inspection goes on the calendar
const sch = scheduleInspection(eden, today, '2026-12-15')
eq('no round open: one opens, to be finished the day before', [sch.ok, sch.place.round.startedOn, sch.place.round.inspectionOn, sch.place.round.dueOn], [true, today, '2026-12-15', '2026-12-14'])
const sch2 = scheduleInspection(p, today, '2026-12-10')
ok('an open round keeps its marks and takes the date', sch2.place.round.marks['fl-extinguisher'].state === 'needed' && sch2.place.round.dueOn === '2026-12-09')
eq('an inspection tomorrow: finish today', scheduleInspection(eden, today, '2026-12-03').place.round.dueOn, today)
eq('a date that has passed is refused', [scheduleInspection(eden, today, '2026-12-01').ok, scheduleInspection(eden, today, 'soon').ok], [false, false])
ok('scheduling switches a building on', scheduleInspection({ ...eden, on: false }, today, '2026-12-15').place.on === true)
eq('the title counts late from the day before the inspection', step(sch2.place, DEFAULT_ITEMS, '2026-12-11').title, 'DBPR Inspection Checklist: Eden · 21 of 22 left · 2 days late')

// The task, day by day
eq('same day', step(p, DEFAULT_ITEMS, today).title, 'DBPR Inspection Checklist: Eden · 21 of 22 left')
eq('on the finish-by day it is not late', lateDays(p.round, '2026-12-16'), 0)
const s3 = step(p, DEFAULT_ITEMS, '2026-12-19')
eq('three days past it', [s3.wantTask, s3.late, s3.title], [true, 3, 'DBPR Inspection Checklist: Eden · 21 of 22 left · 3 days late'])
eq('one day reads singular', taskTitle(p, progress(DEFAULT_ITEMS, p.round), 1), 'DBPR Inspection Checklist: Eden · 21 of 22 left · 1 day late')
ok('our title, whatever it counts', isOurTitle('[Moved to Dec 3] DBPR Inspection Checklist: Eden · 4 of 22 left · 2 days late', p) && !isOurTitle('Property Exterior Clean: Eden', p))
eq('the task note is the link to that building\'s checklist and nothing else', taskNote(p, 'https://x.test/upkeep/dbpr?place=eden'), 'Eden DBPR checklist in Lighthouse: https://x.test/upkeep/dbpr?place=eden')
ok('the note does not change as lines are marked', taskNote(p, 'u') === taskNote(eden, 'u'))

// Every line checked
let full = p
for (const it of DEFAULT_ITEMS) full = markItem(full, DEFAULT_ITEMS, it.id, it.ifApplicable ? 'na' : 'done', 'b@x.com', at).place
const pf = progress(DEFAULT_ITEMS, full.round)
eq('complete: 18 done, 4 not applicable', [pf.complete, pf.done, pf.na, pf.left], [true, 18, 4, 0])
ok('a needed line keeps it open', !progress(DEFAULT_ITEMS, markItem(full, DEFAULT_ITEMS, 'fl-exits', 'needed', 'b', at, 'boxes in the stairwell').place.round).complete)
ok('a complete round wants no task', !step(full, DEFAULT_ITEMS, today).wantTask && step(full, DEFAULT_ITEMS, today).why === 'every line is checked')
const closed = finishRound({ ...full, round: { ...full.round, taskId: '555' } }, DEFAULT_ITEMS, '2026-12-05', 'b@x.com')
eq('closed into the history', [closed.round, closed.history], [null, [{ startedOn: today, completedOn: '2026-12-05', by: 'b@x.com', done: 18, na: 4, taskId: '555' }]])

// The next round
eq('next round: 182 days after it was closed', nextDue(closed, '2026-12-06'), addDays('2026-12-05', 182))
const wait = step(closed, DEFAULT_ITEMS, '2027-03-01')
eq('before then: nothing', [wait.open, wait.wantTask, wait.why], [false, false, 'next round opens 2027-06-05'])
const again = step(closed, DEFAULT_ITEMS, '2027-06-05')
eq('on the day: a new round', [again.open, again.wantTask, again.why], [true, true, 'the interval is up'])
eq('a building on a yearly interval', nextDue({ ...closed, everyDays: 365 }, today), '2027-12-05')

// The saved setting survives junk and a round trip
eq('junk in, an empty list out', cleanState('nope'), { places: [], items: null, seeded: 0, lastRun: null, lastError: null })
const back = cleanState(JSON.parse(JSON.stringify({ places: [p, p], seeded: 1 })))
ok('a round trip keeps the marks, and a building is listed once', back.places.length === 1 && back.places[0].round.marks['fl-extinguisher'].note === 'replace the one on level 2' && back.seeded === 1)
ok('a mark with an unknown state is dropped', !cleanState({ places: [{ ref: 'Eden', round: { startedOn: today, marks: { 'ps-garbage': { state: 'maybe' } } } }] }).places[0].round.marks['ps-garbage'])

console.log(`dbpr: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
