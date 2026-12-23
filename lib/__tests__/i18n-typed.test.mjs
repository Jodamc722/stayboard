import assert from 'node:assert/strict'
import { typedEnglish, makeTyped } from '../i18n/typed.mjs'
for (const s of ['Please check the AC, guest says it is not cooling', 'Hi, what time is check in?', 'Left the key with the front desk']) assert.ok(typedEnglish(s), s)
for (const s of ['Eden 2105', 'Maria J.', 'Falta cambiar las sábanas de la cama', 'Hola, ¿a qué hora es la entrada?', '$120', 'Park Towers 208 North', 'https://a.b/the/of/and']) assert.ok(!typedEnglish(s), s)
const calls = []; let ready = 0
const t = makeTyped({ ask: async l => { calls.push(l); return l.map(x => 'ES ' + x) }, onReady: () => ready++, wait: 5 })
t.miss('Please check the door'); t.miss('Please check the door'); t.miss('Left the key at the desk'); t.miss('Eden 2105')
await new Promise(r => setTimeout(r, 30))
assert.deepEqual(calls, [['Please check the door', 'Left the key at the desk']]); assert.equal(ready, 1); assert.equal(t.get(' Please check the door '), 'ES Please check the door')
let n = 0; const off = makeTyped({ ask: async () => { n++; return false }, onReady: () => assert.fail(), wait: 1 })
off.miss('Please check the door'); await new Promise(r => setTimeout(r, 10)); off.miss('Left the key at the desk'); await new Promise(r => setTimeout(r, 10)); assert.equal(n, 1)
console.log('i18n-typed: ok')
