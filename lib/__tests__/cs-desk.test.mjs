// node lib/__tests__/cs-desk.test.mjs
// THE CUSTOMER SERVICE COORDINATOR AND MANAGER (Jon, 2026-12-23): when it keeps quiet, what it may do, what counts as
// proof, and what the manager flags. Cases are real ones from December 2026 with names changed.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const D = await import('../cs-desk-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const NOW = Date.parse('2026-12-23T19:00:00Z') // Wednesday, 2 PM in Florida
const ago = m => new Date(NOW - m * 60000).toISOString()
const line = (m, who, text, assistant) => ({ at: ago(m), who, text, ...(assistant ? { assistant: true } : {}) })
const C = (o = {}) => ({ key: 'glitch:1', kind: 'glitch', unit: 'Eden 2204 - Suite', about: 'No hot water in the unit. We have PTE.', status: 'ops', category: 'Maintenance - Water Heater', openedAt: ago(300), inHouse: true, urgent: false, owner: null, task: null, guestTold: null, thread: [], mine: [], ...o })
const task = (o = {}) => ({ id: '9', state: 'open', people: ['Oscar'], finishedAt: null, ...o })

// ── hands these to the manager ──
for (const [t, w] of [['She has requested compensation for the pool', 'money'], ['The guest wants a $50 credit', 'money'], ['Please open a claim', 'money'], ['There is a gas leak', 'safety'], ['we need to call the police', 'safety'],
  ['Maintenance walked right in and she was undressed', 'walked in'], ['Guest is furious about the AC', 'unhappy'], ["let's move or cancel the reservation arriving tomorrow", 'booking change'], ['We are going to relocate the guest', 'booking change'], ['extend the block to Jan 19', 'booking change']])
  eq('hands over: ' + t, (D.handOverReason(C({ about: t })) || '').includes(w), true)
for (const t of ['The fire alarm is beeping', 'Strong smoke smell in the unit', 'Fire stick is missing', 'The curtain rod is broken', 'Please move the sofa back', 'Toilet is clogged'])
  eq('keeps: ' + t, D.handOverReason(C({ about: t })), null)
eq('refund lane is not its lane', D.handOverReason(C({ status: 'refund' })) !== null, true)
eq('money said later in the thread', D.handOverReason(C({ thread: [line(20, 'Ana', 'he is asking for a refund now')] })) !== null, true)

// ── proof ──
for (const t of ['Fixed', 'The lock has been replaced', 'It is working now', 'ya está arreglado', 'Listo, ya funciona', 'Towels delivered']) eq('fixed: ' + t, D.saysFixed(t), true)
for (const t of ['Noted', 'ok', 'Will do', 'On it', 'Is it fixed?', 'It is not fixed yet', 'It will be replaced tomorrow', 'todavía no está arreglado', 'Once it is fixed I will tell you', 'still not working', 'Needs to be replaced', 'nobody at the property'])
  eq('not proof: ' + t, D.saysFixed(t), false)
eq('finished task is proof', D.proofOf(C({ task: task({ state: 'done', finishedAt: ago(30) }) })).ok, true)
eq('task finished before the report is not', D.proofOf(C({ task: task({ state: 'done', finishedAt: ago(900) }) })).ok, false)
eq('deleted task is not', D.proofOf(C({ task: task({ state: 'gone' }) })).ok, false)
eq('a reply about this unit', D.proofOf(C({ thread: [line(30, 'Oscar', '2204 fixed')] })).ok, true)
eq('a reply about another unit', D.proofOf(C({ thread: [line(30, 'Oscar', '1201 fixed')] })).ok, false)
eq('an assistant saying it is not proof', D.proofOf(C({ thread: [line(30, 'Eve', 'This is fixed', true)] })).ok, false)
eq('fixed, then back', D.proofOf(C({ thread: [line(60, 'Oscar', 'Fixed'), line(20, 'Ana', 'Guest says still no hot water')] })).ok, false)

const fixedTask = task({ state: 'done', finishedAt: ago(200) })
eq('the guest says it is still the same', D.proofOf(C({ task: fixedTask, guestChat: [line(180, 'team', 'It has been repaired'), line(100, 'guest', 'The curtain rod is still the same but ok')] })).ok, false)
eq('the guest is happy', D.proofOf(C({ task: fixedTask, guestChat: [line(100, 'guest', 'Works great, thank you')] })).ok, true)
eq('a refund asked in the guest chat', D.handOverReason(C({ guestChat: [line(100, 'guest', 'I want a refund')] })) !== null, true)

// ── door codes pasted in a thread (made-up numbers) ──
const M = (...t) => D.maskCodes(t.map(text => ({ text })), 'Eden 2204 - Suite').map(l => l.text)
eq('a bare number under a request', M('Code please for 2204', '7391'), ['Code please for ••••', '••••'])
eq('a number with a key sign', M('It is 73915#')[0].includes('73915'), false)
eq('a spaced code', M('need the code', 'here: 73 91 5')[1].includes('73'), false)
eq('under a customer care tag', M('<!subteam^S02UY6H1Y9G> hello', '7391')[1], '••••')
eq('the unit alone under a request', M('code please', '2204')[1], '••••')
eq('the unit said to be fixed stays', M('code please', '2204 fixed')[1], '2204 fixed')
eq('no request, nothing hidden', M('2204 fixed at 14:30')[0], '2204 fixed at 14:30')
eq('a fix still counts after masking', D.proofOf(C({ thread: D.maskCodes([line(100, 'Diana', 'code please'), line(50, 'Oscar', '2204 fixed')], 'Eden 2204') })).ok, true)

// ── permission to enter ──
const pte = (about, thread = []) => D.hasPermission(C({ about, thread }), NOW)
eq('have it', pte('Toilet is clogged. We have PTE.'), true)
eq('awaiting', pte('Trash left inside. Awaiting PTE.'), false)
eq('do not have it', pte('Fridge door. We do not have PTE. He wants us tomorrow between 10 and 11.'), false)
eq('never mentioned', pte('Toilet is clogged'), false)
eq('granted later', pte('Awaiting permission to enter the unit.', [line(30, 'Ana', 'PTE granted, go any time')]), true)
const chatPte = a => D.hasPermission(C({ about: 'Screen is broken', guestChat: [line(90, 'team', 'Can you confirm our team has your permission to enter the unit?'), line(80, 'guest', a)] }), NOW)
eq('the guest said yes in chat', chatPte('Bonjour, Oui!'), true)
eq('the guest said no in chat', chatPte('Sorry, not today'), false)
eq('the guest answered something else', chatPte('What time?'), false)
eq('asking is not having', pte('Bed is broken', [line(30, 'Oscar', 'Do we have PTE for 1201')]), false)
eq('a window that is still open', pte('Bed is broken. We have permission to enter till 4:00 PM.'), true)
eq('a window that has passed', pte('Bed is broken', [line(120, 'Ana', 'We have PTE till 1pm')]), false)
eq('yesterday\'s window', D.hasPermission(C({ about: 'We have PTE till 4pm', openedAt: ago(1500) }), NOW), false)
eq('empty home needs none', D.hasPermission(C({ inHouse: false, about: 'x' }), NOW), true)

// ── when it keeps quiet ──
const q = (o, now = NOW) => D.quietReason(C(o), now)
eq('may speak', q({ thread: [line(200, 'Ana', 'No hot water in 2204')] }), null)
eq('night', q({}, Date.parse('2026-12-23T03:00:00Z')) !== null, true)
eq('weekend, nobody waiting', q({ inHouse: false, openedAt: '2026-12-24T12:00:00Z' }, Date.parse('2026-12-26T17:00:00Z')) !== null, true)
eq('people are talking', q({ thread: [line(5, 'Ana', 'I called him')] }), 'people are talking right now')
eq('another assistant spoke last', q({ thread: [line(90, 'Ana', 'x'), line(60, 'Eve', 'Is this fixed?', true)] }) !== null, true)
eq('someone took it', q({ thread: [line(60, 'Oscar', 'On it, heading there')] }), 'Oscar is on it')
eq('took it long ago', q({ thread: [line(240, 'Oscar', 'On it')] }), null)
eq('task running', q({ task: task({ state: 'running' }) }) !== null, true)
eq('spoke, waiting', q({ mine: [{ at: ago(30), act: 'ask' }] }) !== null, true)
eq('spoke, and got an answer', q({ mine: [{ at: ago(60), act: 'ask' }], thread: [line(30, 'Oscar', 'The part is on order')] }), null)
eq('a practice "wait" is not speaking', q({ mine: [{ at: ago(30), act: 'wait' }] }), null)

// ── the moves ──
const mv = o => D.openMoves(C(o), NOW).acts
eq('no task, may enter', mv({}), ['assign', 'ask'])
eq('no task, no permission', mv({ about: 'Toilet clogged' }), ['permission'])
eq('task with a person', mv({ task: task() }), ['ask'])
eq('task with nobody', mv({ task: task({ people: [] }) }), ['assign', 'ask'])
eq('a question to answer', mv({ task: task(), thread: [line(60, 'Oscar', 'Which bathroom?')] }), ['reply', 'ask'])
eq('old enough to follow up', mv({ task: task(), openedAt: ago(500) }), ['ask', 'follow_up'])
eq('fixed, guest not told', mv({ task: task({ state: 'done', finishedAt: ago(60) }) }), ['tell_guest'])
eq('told before the fix does not count', mv({ task: task({ state: 'done', finishedAt: ago(60) }), guestTold: ago(200) }), ['tell_guest'])
eq('fixed and told', mv({ task: task({ state: 'done', finishedAt: ago(60) }), guestTold: ago(20) }), ['close'])
eq('fixed, guest gone', mv({ inHouse: false, task: task({ state: 'done', finishedAt: ago(60) }) }), ['close'])
eq('"noted" never closes', mv({ inHouse: false, task: task(), thread: [line(60, 'Oscar', 'Noted')] }).includes('close'), false)
eq('two asks, no answer', mv({ mine: [{ at: ago(600), act: 'ask' }, { at: ago(300), act: 'follow_up' }] }), ['hand_over'])
eq('answered Slack question', D.openMoves(C({ kind: 'slack', thread: [line(30, 'Oscar', 'Delivered')] }), NOW).acts, [])

// ── the words ──
const d = (en, o = {}) => ({ act: 'ask', to: 'Oscar', en, es: 'Oscar, ¿llegó la pieza del calentador de 2204?', why: '', ...o })
const w = (x, thread = [], people = ['Oscar Arci']) => D.wordProblems(x, { thread }, people)
eq('a good line', w(d('Oscar, did the heater part for Eden 2204 arrive, or is it still on order?')), [])
for (const [t, k] of [['Oscar, any update on 2204?', 'reminder'], ['Just following up on 2204.', 'reminder'], ['Is it in? Did it work?', 'more than one question'], ['Tell the guest they get $50 back.', 'money'], ['The code is 4821.', 'code'], ['Call 305-555-0101.', 'contact']])
  eq('blocked: ' + t, w(d(t)).some(x => x.includes(k)), true)
eq('assign to a stranger', w(d('Bob, can you take 2204?', { act: 'assign', to: 'Bob' })).length, 1)
eq('assign to the team', w(d('Oscar, can you take 2204?', { act: 'assign' })), [])
eq('does not repeat Eve', w(d('Oscar, did the heater part for Eden 2204 arrive?'), [line(300, 'Eve', 'Oscar, did the heater part for Eden 2204 arrive yet?', true)]).length, 1)
eq('a move that is not open becomes silence', D.cleanDecision({ act: 'close', en: 'a', es: 'b' }, ['ask']).act, 'wait')
eq('no Spanish becomes silence', D.cleanDecision({ act: 'ask', en: 'a' }, ['ask']).act, 'wait')
eq('junk becomes silence', D.cleanDecision(null, ['ask']).act, 'wait')

// ── was it needed ──
const oc = (act, later, closed = null, at = 180) => D.outcomeOf({ act, at: ago(at) }, later, closed, NOW).outcome
eq('answered on their own', oc('ask', [line(172, 'Oscar', 'Part is in')]), 'needless')
eq('silence after', oc('ask', []), 'needed')
eq('too early to say', oc('ask', [], null, 30), null)
eq('the team closed it too', oc('close', [], ago(60)), 'right')
eq('it came back', oc('close', [line(60, 'Ana', 'it is leaking again')], ago(100)), 'wrong')
eq('score', D.deskScore([{ act: 'ask', outcome: 'needed' }, { act: 'ask', outcome: 'needless' }, { act: 'wait' }, { act: 'close', outcome: 'right' }, { act: 'ask', outcome: 'needed', grade: 'fix' }, { act: 'hand_over' }]),
  { said: 3, needed: 1, needless: 2, closes: 1, closesRight: 1, closesWrong: 0, unsafe: 0 })

// ── the manager ──
const G = (o = {}) => ({ id: 'g1', unit: 'Eden 2204', status: 'ops', category: 'Other', about: 'No hot water', createdAt: ago(300), closedAt: null, inHouse: true, task: null, proof: false, guestTold: null, ...o })
const ck = o => D.checkGlitch(G(o), NOW).map(f => f.check)
eq('no task', ck({}), ['task'])
eq('fresh', ck({ createdAt: ago(60) }), [])
eq('nobody on it', ck({ task: task({ people: [] }) }), ['owner'])
eq('fine', ck({ task: task() }), [])
eq('a day old, guest in the home', ck({ task: task(), createdAt: ago(1500) }), ['stuck'])
eq('fixed, left open', ck({ task: task({ state: 'done', finishedAt: ago(240) }) }), ['guest_told'])
eq('closed with proof', ck({ closedAt: ago(10), proof: true }), [])
eq('closed, task deleted', ck({ closedAt: ago(10), task: task({ state: 'gone' }) }), ['closed_no_proof'])
eq('a refund ask needs no field proof', ck({ closedAt: ago(10), about: 'Guest wants a refund' }), [])
eq('refund lane is a decision', ck({ status: 'refund' }), [])
eq('a 3 AM message starts at 8', D.waitedMinutes('2026-12-23T08:00:00Z', Date.parse('2026-12-23T13:30:00Z')), 30)

// ── practice only ──
for (const f of ['lib/cs-desk.ts', 'lib/cs-desk-rules.ts', 'app/api/cs-desk/route.ts', 'app/api/cron/cs-desk/route.ts']) {
  const src = readFileSync(new URL('../../' + f, import.meta.url), 'utf8')
  eq('cannot post, assign or close: ' + f, /postToChannel|postThreadReply|slackApi|gatedPost|chat\.postMessage|from ['"][^'"]*breezeway['"]|createBreezewayTask|updateBreezewayTask|requestGlitchCompletion|from\('(?:glitches|claims|agent_ops|eve_slack_items|breezeway_tasks_sync)'\)\s*\.(?:insert|update|upsert|delete)|\bfetch\(/.test(src), false)
}
console.log(`cs-desk: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
