// node lib/__tests__/game-plan.test.mjs
// MORNING GAME PLAN rules (lib/briefs/game-plan.ts).
const G = await import('../briefs/game-plan.ts')
const { noCodes } = await import('../briefs/field-recap.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// inputs
const rows = [
  { section: 'decide', agent: 'hank', items: [{ text: 'Test the keypads, door code 4821', unit: 'Harbor 101', person: 'Sam', label: 'doors' }, { text: '  ' }, null] },
  { section: 'decide', agent: 'lucy', items: [{ text: 'test the keypads, door code 4821', unit: 'Harbor 101' }] },
  { section: 'week', agent: 'ollie', items: [{ text: 'Goes live', unit: 'Bayview 2008', when: 'Sat 20' }] },
  { section: 'bogus', items: [{ text: 'x' }] },
  { section: 'run', items: 'not an array' },
]
const I = G.inputsOf(rows, noCodes)
eq('decide deduped', I.decide.length, 1)
ok('code masked', !I.decide[0].text.includes('4821'))
eq('fields kept', [I.decide[0].unit, I.decide[0].person, I.decide[0].label], ['Harbor 101', 'Sam', 'doors'])
eq('week', I.week[0].when, 'Sat 20')
eq('unknown section dropped', Object.keys(I), ['decide', 'run', 'guests', 'week'])
eq('bad items tolerated', I.run.length, 0)
eq('redactor runs', G.inputsOf([{ section: 'guests', items: [{ text: 'call 305-555-0101' }] }], () => '[x]').guests[0].text, '[x]')
eq('redactor emptying drops the item', G.inputsOf([{ section: 'guests', items: [{ text: 'hi' }] }], () => null).guests.length, 0)
eq('null rows', G.inputsOf(null).decide, [])

// decisions
const first = [{ label: 'NO ONE', html: 'assign', key: 'no-one' }]
const rest = [{ label: '', html: 'late a', key: 'harbor 101' }, { label: '', html: 'late b', key: 'harbor 9' }, { label: '', html: 'late c', key: 'harbor 8' }]
const D = G.decisions({ first, rest }, I.decide, esc, 4)
eq('cap 4', D.length, 4)
eq('order: built first, agents, rest', D.map(x => x.key), ['no-one', 'harbor 101', 'harbor 9', 'harbor 8'])
eq('agent label upper', D[1].label, 'DOORS')
ok('agent who line', D[1].sub === 'Who: Sam')
eq('same unit from rest not repeated', D.filter(x => x.key === 'harbor 101').length, 1)
eq('cap 2', G.decisions({ first, rest }, [], esc, 2).length, 2)
ok('agent text escaped', G.decisions({ first: [], rest: [] }, [{ text: '<b>x</b>' }], esc)[0].html === '&lt;b&gt;x&lt;/b&gt;')

// tech order
const T = G.techOrder([
  { unit: 'C', late: 2 },
  { unit: 'A', guestReported: true },
  { unit: 'B', guestReported: true, guestIn: true },
  { unit: 'D', arrivalToday: true },
  { unit: 'E', done: true, guestReported: true, guestIn: true },
  { unit: 'F' },
])
eq('techs: guest in + reported, arrival, reported, late, rest, done', T.map(x => x.unit), ['B', 'D', 'A', 'C', 'F', 'E'])
eq('cleans: hot first, done last', G.cleanOrder([{ unit: 'B' }, { unit: 'A', done: true, hot: true }, { unit: 'C', hot: true }]).map(x => x.unit), ['C', 'B', 'A'])

// run notes
const notes = [{ text: 'tell the tech', person: 'Sam Rivera' }, { text: 'x', person: 'Alex' }, { text: 'y' }]
eq('notes by first name', G.runNotesFor('Sam', notes).length, 1)
eq('no person', G.runNotesFor('', notes).length, 0)

console.log(`game-plan: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
