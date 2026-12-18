import assert from 'node:assert/strict'
import { freeText, fillTokens, parseTranslations, sameShape, safeTranslation, esDay } from '../brief-free-text-rules.ts'

let pass = 0
const ok = (name, fn) => { fn(); pass++ }

ok('english is the identity, nothing collected', () => { const f = freeText('en'); assert.equal(f.tx('big arrival'), 'big arrival'); assert.equal(f.list.length, 0) })
ok('spanish swaps for a token, one entry per string', () => {
  const f = freeText('es'); const a = f.tx('big arrival'); const b = f.tx('big arrival'); const c = f.tx('moved twice')
  assert.equal(a, b); assert.notEqual(a, c); assert.deepEqual(f.list, ['big arrival', 'moved twice'])
})
ok('numbers-only and empty strings are left alone', () => { const f = freeText('es'); assert.equal(f.tx('906'), '906'); assert.equal(f.tx(''), ''); assert.equal(f.list.length, 0) })
ok('fill uses the translation, else the english', () => {
  const f = freeText('es'); const h = `${f.tx('big arrival')} · ${f.tx('moved twice')}`
  assert.equal(fillTokens(h, f.list, ['llegada grande', null]), 'llegada grande · moved twice')
  assert.equal(fillTokens(h, f.list, null), 'big arrival · moved twice')
})
ok('parse wants a same-length array', () => {
  assert.deepEqual(parseTranslations('Here: ["a","b"]', 2), ['a', 'b'])
  assert.equal(parseTranslations('["a"]', 2), null)
  assert.equal(parseTranslations('nope', 1), null)
})
ok('shape: tags and numbers must survive', () => {
  assert.equal(sameShape('<b>Unit 906</b> leak since 9', '<b>Unidad 906</b> fuga desde 9'), true)
  assert.equal(sameShape('<b>Unit 906</b> leak', 'Unidad 906 fuga'), false)
  assert.equal(sameShape('Unit 906 leak', 'Unidad 609 fuga'), false)
})
ok('plain source: output is escaped again, so no markup gets in', () => {
  assert.equal(safeTranslation('leak &amp; noise', 'fuga & ruido'), 'fuga &amp; ruido')
  assert.equal(safeTranslation('guest says &lt;b&gt;hi&lt;/b&gt;', 'el huésped dice <b>hola</b>'), 'el huésped dice &lt;b&gt;hola&lt;/b&gt;')
  assert.equal(safeTranslation('photo x', '<img src=x onerror=alert() foto'), '&lt;img src=x onerror=alert() foto')
  assert.equal(safeTranslation('x', '  '), null)
})
ok('tagged source: an unclosed tag or a decoded entity is refused', () => {
  assert.equal(safeTranslation('<b>Unit 906</b> leak', '<b>Unidad 906</b> fuga <img src=x onerror=alert(1)'), null)
  assert.equal(safeTranslation('<b>Unit 906</b> note &lt;b&gt;', '<b>Unidad 906</b> nota <b>'), null)
  assert.equal(safeTranslation('<b>Unit 906</b> leak', '<b>Unidad 906</b> fuga'), '<b>Unidad 906</b> fuga')
})
ok('spanish days', () => { assert.equal(esDay('2026-12-19'), 'sáb, 19 dic'); assert.equal(esDay('2026-12-19', false), '19 dic'); assert.equal(esDay('x'), 'x') })
console.log(`brief-free-text: ${pass} pass`)
