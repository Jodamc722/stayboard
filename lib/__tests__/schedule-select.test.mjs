import assert from 'node:assert/strict'
import { splitSelection } from '../schedule-select.ts'
import { marketKnown, marketOf } from '../segments.ts'
let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }
const known = k => !k.startsWith('gone')
t('Miami tab never carries a Broward pick', () => {
  const sel = { 'arya1907__2026-12-18': true, '9063__2026-12-18': true }
  const r = splitSelection(sel, known, new Set(['arya1907__2026-12-18', 'elser1809__2026-12-18']))
  assert.deepEqual(r.shown, ['arya1907__2026-12-18'])
  assert.deepEqual(r.hidden, ['9063__2026-12-18'])
})
t('All tab shows everything', () => {
  const r = splitSelection({ a: true, b: true }, known, new Set(['a', 'b']))
  assert.deepEqual(r.shown, ['a', 'b']); assert.equal(r.hidden.length, 0)
})
t('unticked and stale keys drop out', () => {
  const r = splitSelection({ a: false, gone1: true, b: true }, known, new Set(['a', 'b', 'gone1']))
  assert.deepEqual(r.shown, ['b']); assert.equal(r.hidden.length, 0)
})
t('906 is Broward, Arya 906 is Miami', () => {
  assert.equal(marketKnown('906', 'Pompano Beach', '906/3 - Studio'), 'Broward')
  assert.equal(marketKnown(null, null, '906/4 - 1BR'), 'Broward')
  assert.equal(marketKnown('Arya 906', 'Miami', 'Arya 906/1 - Studio'), 'Miami')
  assert.equal(marketKnown(null, null, 'Arya 906/2 - Studio'), 'Miami')
})
t('nothing to go on = unplaced, marketOf keeps its old default', () => {
  assert.equal(marketKnown(null, null, 'Mystery 12'), null)
  assert.equal(marketOf(null, null, 'Mystery 12'), 'Miami')
})
console.log(n + ' passed')
