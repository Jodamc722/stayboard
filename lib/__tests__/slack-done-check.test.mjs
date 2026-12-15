// node lib/__tests__/slack-done-check.test.mjs
// NEVER ASK FOR WORK THAT IS ALREADY DONE (lib/slack-done-check, Jon 12-15). Fake ids and units only.
const D = await import('../slack-done-check.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + '\n   got  ' + JSON.stringify(got) + '\n   want ' + JSON.stringify(want)) } }

eq('refs missing = refused', D.parseRefs(undefined).ok, false)
eq('refs [] = fine', D.parseRefs([]), { ok: true, refs: [] })
eq('bad kind', D.parseRefs([{ kind: 'email', id: '1', line: 'x' }]).ok, false)
eq('no line', D.parseRefs([{ kind: 'bz_task', id: '9000001' }]).ok, false)
eq('line -> lines', D.parseRefs([{ kind: 'bz_task', id: 9000001, line: ' Unit A1 ' }]), { ok: true, refs: [{ kind: 'bz_task', id: '9000001', lines: ['Unit A1'] }] })
eq('lines EN+ES', D.parseRefs([{ kind: 'glitch', id: 'g-1', lines: ['Unit A1 leak', 'Unidad A1 fuga', 'extra'] }]).ok && D.parseRefs([{ kind: 'glitch', id: 'g-1', lines: ['Unit A1 leak', 'Unidad A1 fuga', 'extra'] }]).refs[0].lines.length, 2)
eq('too many', D.parseRefs(Array.from({ length: 11 }, (_, i) => ({ kind: 'bz_task', id: String(i), line: 'x' }))).ok, false)

eq('bz finished', D.isDoneStatus('bz_task', 'Finished'), true)
eq('bz finished_at', D.isDoneStatus('bz_task', 'in-progress', { finishedAt: '2026-12-15T10:00:00Z' }), true)
eq('bz open', D.isDoneStatus('bz_task', 'created'), false)
eq('glitch closed', D.isDoneStatus('glitch', 'closed'), true)
eq('glitch ops', D.isDoneStatus('glitch', 'ops'), false)
eq('claim closed', D.isDoneStatus('claim', 'closed'), true)
eq('claim settle', D.isDoneStatus('claim', 'settle'), false)
eq('res canceled', D.isDoneStatus('reservation', 'canceled'), true)
eq('res confirmed', D.isDoneStatus('reservation', 'confirmed'), false)

const post = "Jon's AI assistant (Fake, test):\n1. Unit A1: start the clean\n2. Unit B2: fix the lock\n3. Unit C3: towels\n\n1. Unidad A1: empezar\n2. Unidad B2: cerradura\n3. Unidad C3: toallas"
const refs = [
  { kind: 'bz_task', id: '9000001', lines: ['Unit A1: start', 'Unidad A1: empezar'] },
  { kind: 'bz_task', id: '9000002', lines: ['Unit B2: fix', 'Unidad B2: cerradura'] },
  { kind: 'glitch', id: 'g-3', lines: ['Unit C3', 'Unidad C3'] },
]
eq('nothing done = as is', D.applyDoneCheck(post, refs, { 'bz_task:9000001': 'open', 'bz_task:9000002': 'open', 'glitch:g-3': 'open' }), { hold: null, text: post, dropped: [] })
const one = D.applyDoneCheck(post, refs, { 'bz_task:9000001': 'done', 'bz_task:9000002': 'open', 'glitch:g-3': 'open' })
eq('one done: EN+ES lines out, renumbered', one.text, "Jon's AI assistant (Fake, test):\n1. Unit B2: fix the lock\n2. Unit C3: towels\n\n1. Unidad B2: cerradura\n2. Unidad C3: toallas")
eq('one done: logged', one.dropped.map(r => r.id), ['9000001'])
eq('all done = hold', D.applyDoneCheck(post, refs, { 'bz_task:9000001': 'done', 'bz_task:9000002': 'done', 'glitch:g-3': 'done' }).hold !== null, true)
eq('unknown = hold', D.applyDoneCheck(post, refs, { 'bz_task:9000001': 'open', 'bz_task:9000002': 'unknown', 'glitch:g-3': 'open' }).hold !== null, true)
eq('missing state = unknown = hold', D.applyDoneCheck(post, refs, { 'bz_task:9000001': 'open' }).hold !== null, true)
eq('done line not in post = hold', D.applyDoneCheck(post, [{ kind: 'bz_task', id: '9', lines: ['Unit Z9'] }, refs[1]], { 'bz_task:9': 'done', 'bz_task:9000002': 'open' }).hold !== null, true)
eq('ref on opener = hold', D.applyDoneCheck(post, [{ kind: 'bz_task', id: '1', lines: ["Jon's AI assistant"] }], { 'bz_task:1': 'open' }).hold !== null, true)
eq('no refs = as is', D.applyDoneCheck(post, [], {}), { hold: null, text: post, dropped: [] })

console.log(`slack-done-check: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
