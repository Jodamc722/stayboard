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

// ── permission to enter (Jon, 12-23) ──
const ask = line(90, 'team', 'Can you confirm our team has your permission to enter the unit?')
const st = o => D.pteOf(C(o), NOW).state
const chatPte = (...a) => st({ guestChat: [ask, ...a.map((t, i) => line(80 - i, 'guest', t))] })
const yesChat = [ask, line(80, 'guest', 'Yes, that is fine')]
eq('the team saying it has PTE is not the guest saying yes', st({ about: 'Toilet is clogged. We have PTE.', thread: [line(30, 'Ana', 'PTE granted')] }), 'none')
eq('yes in the chat', chatPte('Bonjour, Oui!'), 'guest_yes')
eq('yes after a hello', chatPte('Hi there', 'Yes, no problem'), 'guest_yes')
eq('no', chatPte('Sorry, not today'), 'none')
eq('tomorrow is not now', chatPte('Yes, tomorrow'), 'none')
eq('a question is not a yes', chatPte('Ok, what time?'), 'asked')
eq('no answer yet', chatPte(), 'asked')
eq('taken back', chatPte('Yes', 'Please don\'t come now'), 'none')
eq('an offer nobody asked for', st({ guestChat: [line(80, 'guest', 'The toilet is clogged. You can come in any time')] }), 'guest_yes')
eq('a thank-you is not a yes', st({ guestChat: [line(90, 'team', 'We are sorry about that.'), line(80, 'guest', 'Ok thanks')] }), 'none')
eq('yesterday\'s yes', st({ guestChat: [line(1500, 'team', 'May we enter the unit?'), line(1490, 'guest', 'Yes')] }), 'none')
const nextDay = [line(1100, 'team', 'Our team will come tomorrow. Do we have your permission to enter?'), line(1090, 'guest', 'Yes someone will be here')]
eq('a yes last night for a visit today', st({ guestChat: nextDay }), 'guest_yes')
eq('the same yes does not cover last night', D.pteOf(C({ guestChat: nextDay }), NOW - 1080 * 60000).state, 'none')
eq('half a yes', chatPte('That should be ok...we have 2 small kids...will it cause any harm'), 'asked')
eq('welcome to enter after knocking', chatPte('Staff is welcome to enter after knocking', 'They can enter if I\'m not inside'), 'guest_yes')
eq('rather after checkout', chatPte('No I rather happen after my check out. Thanks'), 'none')
eq('the quoted question under an email', chatPte('Yes. On Tue, Dec 22 Stay wrote: Do we have permission to enter?'), 'guest_yes')
eq('the team writing that it was given by phone', st({ guestChat: [line(80, 'team', 'Thank you for giving us permission to enter over the call.')] }), 'none')
eq('a window that has passed', chatPte('Yes, until 1pm'), 'none')
eq('another booking is in the home', st({ guestChat: yesChat, pteChat: [] }), 'none')
eq('customer care confirms', st({ guestChat: yesChat, thread: [{ ...line(30, 'Hasan', 'PTE confirmed'), ccs: true }] }), 'confirmed')
eq('a plain "confirmed" under our ask', st({ guestChat: yesChat, thread: [line(40, 'Nina', '@CCS please confirm PTE here.', true), { ...line(30, 'Hasan', 'Confirmed'), ccs: true }] }), 'confirmed')
eq('somebody else confirming does not count', st({ guestChat: yesChat, thread: [line(30, 'Oscar', 'PTE confirmed')] }), 'guest_yes')
eq('care confirming with no yes in the chat does not count', st({ thread: [{ ...line(30, 'Hasan', 'PTE confirmed'), ccs: true }] }), 'none')
eq('care confirming before the yes does not count', st({ guestChat: yesChat, thread: [{ ...line(85, 'Hasan', 'PTE confirmed'), ccs: true }] }), 'guest_yes')
eq('taken back in Slack', st({ guestChat: yesChat, thread: [{ ...line(30, 'Hasan', 'PTE confirmed'), ccs: true }, line(20, 'Ana', 'We do not have PTE anymore')] }), 'none')
eq('empty home', st({ inHouse: false }), 'empty')
eq('checkout day still counts', st({ inHouse: false, occupied: true }), 'none')
const visit = { act: 'assign', to: 'Oscar', en: 'Oscar, can you take the heater in Eden 2204?', es: 'Oscar, ¿puedes ver el calentador de Eden 2204?', why: '' }
const tail = state => D.withPte(visit, { state, at: ago(80) })
eq('a visit tags customer care', /@CCS/.test(tail('guest_yes').en) && /@CCS/.test(tail('guest_yes').es), true)
eq('and tells the team to wait', /please wait for confirmation from customer service/.test(tail('guest_yes').en) && /esperen la confirmaci/.test(tail('guest_yes').es), true)
eq('the tag is the real group', D.slackText(tail('guest_yes')).includes('<!subteam^S02UY6H1Y9G>'), true)
eq('once confirmed there is no waiting', /wait/.test(tail('confirmed').en), false)
eq('an empty home gets no tail', tail('empty').en, visit.en)
eq('a question with no visit gets no tail', D.withPte({ ...visit, act: 'ask', en: 'Amna, which two units are missing the Wi-Fi?' }, { state: 'none', at: null }).en.includes('@CCS'), false)
const wp = (en, state, act = 'ask') => D.wordProblems({ ...visit, act, en }, { thread: [] }, ['Oscar'], { state, at: null }).length > 0
eq('held: a visit with no yes', wp('Oscar, can you fix the heater in 2204?', 'none'), true)
eq('held: go now, not confirmed', wp('Oscar, you can go to 2204.', 'guest_yes', 'assign'), true)
eq('held: claims permission', wp('The guest agreed to a visit in 2204.', 'none', 'permission'), true)
eq('fine: asks care for it', wp('The heater in Eden 2204 has no hot water, Oscar has the task.', 'none', 'permission'), false)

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
const mv = o => D.openMoves(C({ guestChat: yesChat, ...o }), NOW).acts
eq('no task, may enter', mv({}), ['assign', 'ask'])
eq('no task, no permission', mv({ guestChat: [] }), ['permission'])
eq('a person has the task, still no permission', mv({ guestChat: [], task: task() }), ['permission'])
eq('care asked an hour ago', mv({ guestChat: [ask] }), [])
eq('a Slack question needs no visit', D.openMoves(C({ kind: 'slack', unit: null }), NOW).acts, ['ask'])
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
eq('went in with no yes', ck({ task: task({ state: 'running' }), guestYes: false }), ['pte'])
eq('went in with a yes', ck({ task: task({ state: 'running' }), guestYes: true }), [])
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
