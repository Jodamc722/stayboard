// node lib/adx/__tests__/mia.test.mjs
// AD STUDIO — MIA INSIDE THE STUDIO (Jon 12-11). The free checks pass every house design as it ships, catch the
// rules (gold in the navy look, an off-brand button, an unapproved number, a price in a guest piece), and the chat's
// ops go through the editor's functions and are refused when they would break a rule.
import { suite } from './_load.mjs'
const { reopenComposition } = await import('../composition.ts')
const { SEEDS } = await import('../seeds.ts')
const { KIND_SEEDS } = await import('../seeds-kinds.ts')
const { approxMeasure } = await import('../player.ts')
const { auditComposition } = await import('../audit.ts')
const { miaChecks, mustCount, pieceKey, cleanLookItems } = await import('../mia-rules.ts')
const { parseOps, applyOps, pieceOutline } = await import('../chat-ops.ts')
const { ok, eq, done } = suite('adx mia')

const all = { ...SEEDS, ...KIND_SEEDS }
const ctx = { photos: {}, music: [{ key: 'calm', credit: '' }] }
for (const k of Object.keys(all)) {
  const d = reopenComposition(all[k]).doc
  const items = miaChecks(d, auditComposition(d, approxMeasure))
  eq(k + ': no must items as the house design ships', items.filter(i => i.severity === 'must').map(i => i.issue), [])
}

// a navy piece to break
const navyKey = Object.keys(all).find(k => reopenComposition(all[k]).doc.concept.look === 'stay-navy')
ok('there is a Stay navy house design', !!navyKey)
const d = reopenComposition(all[navyKey]).doc
const head = d.scenes.flatMap(s => s.layers).find(l => l.type === 'text')
const button = d.scenes.flatMap(s => s.layers).find(l => l.type === 'button')
ok('it has words and a button', !!head && !!button)

// the free checks
const gold = { ...d, scenes: d.scenes.map(s => ({ ...s, layers: s.layers.map(l => (l.id === head.id ? { ...l, color: '#E3BC62' } : l)) })) }
ok('gold words in the navy look are a must', miaChecks(gold, null).some(i => i.severity === 'must' && /Gold/.test(i.issue)))
const badBtn = { ...d, scenes: d.scenes.map(s => ({ ...s, layers: s.layers.map(l => (l.id === button.id ? { ...l, fill: '#C0392B', color: '#FFFFFF' } : l)) })) }
ok('a red button is a must', miaChecks(badBtn, null).some(i => i.severity === 'must' && /button/.test(i.issue)))
const claim = { ...d, social: { ...d.social, caption: 'Over 500 units across Florida.' } }
ok('500 units is not an approved figure', miaChecks(claim, null).some(i => /500/.test(i.issue)))
const fine = { ...d, social: { ...d.social, caption: '450+ units and 40+ platforms, 15% fee.' } }
eq('approved figures pass', miaChecks(fine, null).filter(i => /approved/.test(i.issue)), [])
const auditFail = { issues: [{ sev: 'fail', code: 'text-fit', msg: 'The headline does not fit.', scene: d.scenes[0].id }] }
ok('an audit failure is a must', mustCount(miaChecks(d, auditFail)) >= 1)
ok('pieceKey changes with the words', pieceKey(d) !== pieceKey(claim))
eq('pieceKey is stable', pieceKey(d), pieceKey(reopenComposition(JSON.parse(JSON.stringify(d))).doc))

// the look review's items are cleaned
const cl = cleanLookItems(d, [{ scene: 'nope', severity: 'urgent', issue: 'x'.repeat(400), fix: '' }, { scene: d.scenes[0].id, severity: 'must', issue: 'Cut off', fix: 'Shorten', autofix: [{ op: 'total', seconds: 15 }] }, { issue: '' }], (v, n) => String(v || '').slice(0, n))
eq('two items kept', cl.length, 2)
ok('unknown scene dropped, unknown severity is nice', cl[0].scene === undefined && cl[0].severity === 'nice' && cl[0].issue.length <= 220)
ok('autofix carried', Array.isArray(cl[1].autofix))

// parsing ops
const p = parseOps([{ op: 'text', layer: head.id, text: 'Hello' }, { op: 'nuke' }, { op: 'duration', scene: 's1', seconds: 'x' }, 'junk'])
eq('one op kept, three dropped', [p.ops.length, p.dropped], [1, 3])

// applying ops
const r1 = applyOps(d, [{ op: 'text', layer: head.id, text: 'A calmer winter' }], ctx)
ok('a text op changes the words', r1.results[0].ok && JSON.stringify(r1.doc).includes('A calmer winter'))
const r2 = applyOps(d, [{ op: 'text', layer: head.id, text: 'Over 900 units' }], ctx)
ok('an unapproved number is refused', !r2.results[0].ok && r2.doc === d && /15%/.test(r2.results[0].instead || ''))
const r3 = applyOps(d, [{ op: 'color', layer: head.id, hex: '#E3BC62' }], ctx)
ok('gold is refused before it is tried', !r3.results[0].ok && /Gold/.test(r3.results[0].why))
const r4 = applyOps(d, [{ op: 'color', layer: button.id, hex: '#C0392B' }], ctx)
ok('a red button is refused', !r4.results[0].ok && /navy/i.test(r4.results[0].instead || ''))
const r5 = applyOps(d, [{ op: 'total', seconds: 12 }, { op: 'delete', scene: 'nope' }, { op: 'music', track: 'calm' }], ctx)
ok('good ops apply around a bad one', r5.results[0].ok && !r5.results[1].ok && r5.results[2].ok && Math.abs(r5.doc.canvas.duration - 12) < 0.3)
const r6 = applyOps(d, [{ op: 'canvas', channel: 'square' }], ctx)
ok('canvas op reflows', r6.results[0].ok && r6.doc.canvas.w === r6.doc.canvas.h)
const r7 = applyOps(d, [{ op: 'photo', layer: head.id, photo: 'p1' }], ctx)
ok('a photo op on words is refused', !r7.results[0].ok)
const r8 = applyOps(d, [{ op: 'move', scene: d.scenes[0].id, to: 1 }], ctx)
ok('a move applies', r8.results[0].ok && r8.doc.scenes[1].id === d.scenes[0].id)
eq('the original is untouched', JSON.stringify(reopenComposition(all[navyKey]).doc.scenes), JSON.stringify(d.scenes))

// the outline names every layer
const out = pieceOutline(d)
ok('the outline names every layer id', d.scenes.every(s => s.layers.every(l => out.includes(l.id))))
done()
