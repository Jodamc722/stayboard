// node --experimental-strip-types lib/__tests__/one-page-gm.test.mjs
import { gmTiles, gmAttention, gmPane, gmUpkeep } from '../one-page-gm-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }

const b = { tiles: [{ label: 'Arrivals', value: '6' }, { label: 'Not assigned', value: '2', tone: 'red' }, { label: 'Clean hours', value: '14h' }, { label: 'Cleans', value: '9' }, { label: 'Working', value: '5' }],
  sections: [{ title: 'Cleans', rows: [{ id: 'a', title: 'Eden 1101', meta: 'not assigned', tone: 'red' }, { id: 'b', title: 'Eden 1102', meta: '11 AM' }, { id: 'h', title: 'Hidden', hidden: true, tone: 'red' }] }] }
const n = { tiles: [{ label: 'Arrivals', value: '3' }, { label: 'Not assigned', value: '0', tone: 'green' }, { label: 'Clean hours', value: '6h' }],
  sections: [{ title: 'Arrivals', rows: [{ id: 'c', title: 'Capri 101', meta: '4 PM' }, { id: 'd', title: 'Capri 102' }] }] }

let t = gmTiles([b, n])
ok('numbers add', t.find(x => x.label === 'Arrivals').value === '9')
ok('non-numbers keep first', t.find(x => x.label === 'Clean hours').value === '14h')
ok('red stays now when >0', t.find(x => x.label === 'Not assigned').now === true && t.find(x => x.label === 'Not assigned').value === '2')
ok('cap 4', t.length === 4)
ok('zero red is not now', gmTiles([{ tiles: [{ label: 'Not assigned', value: '0', tone: 'red' }] }])[0].now === false)
ok('null plan ok', gmTiles([null, n]).length === 3)

const a = gmAttention([b, n], ['Broward', 'Palm Beach'])
ok('red first', a[0].title === 'Broward · Eden 1101' && a[0].now)
ok('then round-robin', a[1].title === 'Broward · Eden 1102' && a[2].title === 'Palm Beach · Capri 101', a)
ok('hidden never', !a.some(x => /Hidden/.test(x.title)))
ok('meta says why: section first', gmAttention([n])[1].meta === 'Arrivals' && gmAttention([n])[0].meta === 'Arrivals · 4 PM', gmAttention([n]))
ok('missing count', gmPane([null, n]).missing === 1)

const u = gmUpkeep([[{ key: 'pm', label: 'PM on time', pct: 80, late: 2, units: 10 }], [{ key: 'pm', label: 'PM on time', pct: 50, late: 5, units: 30 }, { key: 'deep', label: 'Deep', pct: null, late: 0, units: 0 }]])
ok('weighted pct', u[0].pct === 58 && u[0].late === 7, u)
ok('no number -> dash', u[1].pct === null)
ok('same-day turns never red', gmTiles([{ tiles: [{ label: 'Same-day turns', value: '3', tone: 'red' }] }])[0].now === false)
console.log(`one-page-gm: ${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
