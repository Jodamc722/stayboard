// node lib/__tests__/boards-list-rules.test.mjs
// MY BOARD LIST VIEW: sections by date, tiles, order. Fake cards only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../boards-list-rules.ts')
const { sectionOf, tileCounts, tileMatch, sortInSection, recentlyDone, initials, dateLine, LIST_SECTIONS, isOverdue, needsYes } = R
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const t = '2026-12-13'
const c = (o = {}) => ({ due: null, due0: null, done: false, doneAt: null, agent: null, approvals: false, created: '2026-12-01', ...o })

eq('section order', LIST_SECTIONS.map(s => s.id), ['overdue', 'today', 'week', 'later', 'nodate', 'agents', 'finished'])
eq('today says so when empty', LIST_SECTIONS.find(s => s.id === 'today').empty, 'Nothing due today.')
eq('past date = overdue', sectionOf(c({ due: '2026-12-12' }), t), 'overdue')
eq('rolled over to today from earlier = overdue', sectionOf(c({ due: t, due0: '2026-12-10' }), t), 'overdue')
eq('moved later on purpose is not overdue', sectionOf(c({ due: '2026-12-15', due0: '2026-12-10' }), t), 'week')
eq('today', sectionOf(c({ due: t }), t), 'today')
eq('tomorrow = next 7 days', sectionOf(c({ due: '2026-12-14' }), t), 'week')
eq('day 7 = next 7 days', sectionOf(c({ due: '2026-12-20' }), t), 'week')
eq('day 8 = later', sectionOf(c({ due: '2026-12-21' }), t), 'later')
eq('no date', sectionOf(c(), t), 'nodate')
eq('agent doing = agents', sectionOf(c({ due: '2026-12-14', agent: { state: 'doing' } }), t), 'agents')
eq('agent next = agents', sectionOf(c({ agent: { state: 'next' } }), t), 'agents')
eq('agent late stays overdue', sectionOf(c({ due: '2026-12-01', agent: { state: 'doing' } }), t), 'overdue')
eq('agent needs you sits by date', sectionOf(c({ due: t, agent: { state: 'needs' } }), t), 'today')
eq('agent done sits by date', sectionOf(c({ agent: { state: 'done' } }), t), 'nodate')
eq('done = finished', sectionOf(c({ done: true, due: '2026-12-01' }), t), 'finished')
ok('done is never overdue', !isOverdue(c({ done: true, due: '2026-12-01' }), t))
ok('needs yes: agent asks', needsYes(c({ agent: { state: 'needs' } })))
ok('needs yes: approvals card', needsYes(c({ approvals: true })))
ok('needs yes: not when done', !needsYes(c({ approvals: true, done: true })))

const cards = [c({ due: '2026-12-10' }), c({ due: t }), c({ due: t, due0: '2026-12-11' }), c({ agent: { state: 'needs' } }), c({ approvals: true }), c({ agent: { state: 'doing' } }), c({ done: true, due: '2026-12-01' })]
eq('tiles', tileCounts(cards, t), { overdue: 2, today: 1, yes: 2, agents: 1 })
eq('tile filter overdue', cards.filter(x => tileMatch(x, 'overdue', t)).length, 2)
eq('tile filter today', cards.filter(x => tileMatch(x, 'today', t)).length, 1)
eq('tile filter yes', cards.filter(x => tileMatch(x, 'yes', t)).length, 2)
eq('tile filter agents', cards.filter(x => tileMatch(x, 'agents', t)).length, 1)

const s = sortInSection([c({ title: 'b', due: '2026-12-16', created: '2026-12-02' }), c({ title: 'a', due: '2026-12-15' }), c({ title: 'c', due: '2026-12-16', created: '2026-12-01' })], 'week')
eq('sort by due then oldest', s.map(x => x.title), ['a', 'c', 'b'])
eq('no date last', sortInSection([c({ title: 'x' }), c({ title: 'y', due: '2026-12-20' })], 'later').map(x => x.title), ['y', 'x'])
eq('finished newest first', sortInSection([c({ title: 'old', done: true, doneAt: '2026-12-10T10:00:00Z' }), c({ title: 'new', done: true, doneAt: '2026-12-12T10:00:00Z' })], 'finished').map(x => x.title), ['new', 'old'])
ok('done 3 days ago is recent', recentlyDone(c({ done: true, doneAt: '2026-12-10T10:00:00Z' }), t))
ok('done 7 days ago is recent', recentlyDone(c({ done: true, doneAt: '2026-12-06T10:00:00Z' }), t))
ok('done 8 days ago is not', !recentlyDone(c({ done: true, doneAt: '2026-12-05T10:00:00Z' }), t))
ok('done without a date is not', !recentlyDone(c({ done: true }), t))
eq('initials one word', initials('Penny'), 'PE')
eq('initials two words', initials('Hank Properties'), 'HP')
eq('initials empty', initials(''), '?')
eq('date line', dateLine(t), 'Sunday, December 13')

console.log(`boards-list-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
