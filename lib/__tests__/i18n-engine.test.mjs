// The Spanish layer: matching (lib/i18n/engine.mjs) on lines the way screens hold them.
import assert from 'node:assert/strict'
import { makeTranslator, date } from '../i18n/engine.mjs'
import { cut, core, keysFor } from '../i18n/text.mjs'

const t = makeTranslator({
  'Open': { _: 'Abierto', button: 'Abrir' }, 'Save': 'Guardar', 'Could not save': 'No se pudo guardar', 'Miami market': 'Mercado de Miami',
  '{0} open task': '{0} tarea abierta', '{0} open tasks': '{0} tareas abiertas', 'Updated {0}': 'Actualizado {0}', '{0} min ago': 'hace {0} min',
  'Assign {0} to {1}': 'Asignar {0} a {1}', 'Departure clean': 'Limpieza de salida', 'What needs doing?': '¿Qué hay que hacer?', '{0} open': '{0} abiertas',
  'Tap a card': 'Toca una tarjeta', 'Then pick a person': 'Luego elige una persona', 'Nobody yet': 'Nadie todavía', 'by {0}': 'por {0}', 'cleans': 'limpiezas',
  'Arrives {0}': 'Llega {0}',
})
const eq = (en, es, ctx) => assert.equal(t(en, ctx), es, en)
eq('Save', 'Guardar'); eq('  Save… ', '  Guardar… '); eq('SAVE', 'GUARDAR'); eq('+ save', '+ guardar'); eq('Could not save.', 'No se pudo guardar.')
eq('Open', 'Abierto'); eq('Open', 'Abrir', { tag: 'button' })
eq('3 open tasks', '3 tareas abiertas'); eq('1 open task', '1 tarea abierta')
eq('Updated 5 min ago', 'Actualizado hace 5 min')
eq('Assign Eden 2105 to María José', 'Asignar Eden 2105 a María José')
eq('3 open tasks · Miami market', '3 tareas abiertas · Mercado de Miami')
eq('Eden 2105 · Departure clean', 'Eden 2105 · Limpieza de salida'); eq('Eden 2105 — Departure clean', 'Eden 2105 — Limpieza de salida')
eq('Tap a card. Then pick a person.', 'Toca una tarjeta. Luego elige una persona.')
eq('Arrives Wed, Dec 23', 'Llega mié, 23 dic')
// Typed text and names stay as they were written.
for (const s of ['Eden 2105', 'Karla', 'the door was left open by the guest and the alarm is on', '$1,240', '12', 'Please save the towels. The guest is asking for more. Thank you', 'Guest said the AC is loud, please check']) assert.equal(t(s), null, s)
// dates
assert.equal(date('Dec 20 – 26'), '20 – 26 dic'); assert.equal(date('December 23, 2026'), '23 de diciembre de 2026'); assert.equal(date('Wednesday'), 'Miércoles')
assert.equal(date('Dec 23, 4:05 PM'), '23 dic, 4:05 PM'); assert.equal(date('December 2026'), 'Diciembre 2026'); assert.equal(date('may'), null); assert.equal(date('Open Dec 23'), null); assert.equal(date('Tue 22'), 'mar 22')
// pieces
assert.deepEqual(keysFor('{0} open · {1} late. Tap to see.'), ['{0} open', '{0} late', 'Tap to see'])
assert.equal(cut('One vs. Two').length, 1); assert.deepEqual(core('↑ Top:'), { pre: '↑ ', c: 'Top', post: ':' })
console.log('i18n-engine: ok')
