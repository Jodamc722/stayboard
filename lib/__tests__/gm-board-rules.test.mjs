// node --experimental-strip-types --no-warnings lib/__tests__/gm-board-rules.test.mjs
// Fake names and ids only (the repo is public).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../gm-board-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL ', n) } }
const eq = (n, a, b) => ok(n + ` (got ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b))

const now = new Date('2026-12-26T15:00:00Z'), today = '2026-12-26', mb = 'boss@stay.test'
const U = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const desk = (n, o = {}) => ({ id: U(n), kind: 'email', source_key: 'gmail:1a2b3c4d5e6f70' + String(n).padStart(2, '0'), bucket: 'needs_you', title: 'Reply to Pat about the lamp', sender: 'Pat Lee <pat@owner.test>', what: 'Pat asks about a lamp.', todo: 'Reply to Pat.', plan: '', draft: null, contacts: [], owner: null, due: today, amount: null, status: 'open', reason: '', private: false, audit: null, receipt: [], link: 'https://mail.google.com/mail/u/0/#all/1a2b3c4d5e6f70' + String(n).padStart(2, '0'), last_msg_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString(), questions: [], follow_every: 3, workdays: true, ...o })
const card = (n, o = {}) => ({ id: U(100 + n), title: 'Check the pool pump', summary: null, notes: null, due_on: today, done: false, priority: null, area: null, assignees: [], links: [], thread_id: null, agent_task: null, src: null, updated_at: now.toISOString(), created_at: now.toISOString(), ...o })
const task = (n, o = {}) => ({ id: U(200 + n), title: 'Approve the new rates', detail: 'Ray needs a yes.', agent: 'revenue', state: 'needs', area: 'revenue', priority: 'week', due: today, link: null, source: 'eve', updated_at: now.toISOString(), created_at: now.toISOString(), ...o })
const B = (x) => R.buildBoard({ desk: [], cards: [], tasks: [], merges: [], mailbox: mb, agentName: k => ({ revenue: 'Ray', builder: 'Max' })[k] || k, now, ...x })

{
  const b = B({ cards: [card(1, { thread_id: 'agent:' + U(201) })], tasks: [task(1)] })
  eq('card + its agent task = one item', b.items.length, 1)
  eq('the card is primary, the task is also on', [b.items[0].source, b.items[0].also.map(m => m.source)], ['card', ['task']])
  eq('card waiting on Jon\'s answer: reply is main', b.items[0].main.id, 'task_reply')
  ok('card done says the ask closes too', b.items[0].more.some(a => a.id === 'card_done' && /agent's ask closes/.test(a.will)))
}
{
  const b = B({ cards: [card(1, { agent_task: U(201) })], tasks: [task(1)] })
  eq('agent_task column joins too', b.items.length, 1)
}
{
  const d = desk(1)
  const b = B({ desk: [d], cards: [card(1, { links: [{ url: d.link }] })], tasks: [task(1, { link: d.link })] })
  eq('same Gmail thread on a card and a task = one item', b.items.length, 1)
  eq('desk is primary', b.items[0].source, 'desk')
  ok('desk done mentions linked items', /linked cards and asks/.test(b.items[0].main.will))
}
{
  const b = B({ cards: [card(1, { title: 'Reply to Pat about the lamp' })], desk: [desk(1)] })
  eq('same title alone never merges', b.items.length, 2)
  const m = B({ cards: [card(1)], desk: [desk(1)], merges: [['desk:' + U(1), 'card:' + U(101)]] })
  eq('a Same as pair merges', m.items.length, 1)
}
{
  eq('clean merges drops junk', R.cleanMerges([['desk:' + U(1), 'card:' + U(2)], ['x', 'y'], ['desk:' + U(1), 'desk:' + U(1)], 'nope']).length, 1)
}
{
  const dr = desk(1, { draft: { to: ['pat@owner.test'], cc: [], subject: 'Re: lamp', body: 'Hi Pat', at: now.toISOString() } })
  const b = B({ desk: [dr] })
  eq('drafted email: main button copies and opens Gmail', b.items[0].main.id, 'copy_open')
  ok('copy says nothing is sent', /Nothing is sent from here/.test(b.items[0].main.will))
  const bill = B({ desk: [desk(2, { kind: 'bill', title: 'Pay Acme $40', amount: 40 })] })
  eq('bill: approve is never the main button', bill.items[0].main.id, 'desk_done')
  ok('bill approve says it saves only', bill.items[0].more.some(a => a.id === 'desk_ready' && /Nothing is paid/.test(a.will) && /saves only/.test(a.label)))
}
{
  const b = B({ tasks: [task(1, { state: 'next', source: 'photo_import', agent: 'builder' })] })
  eq('queued agent job waits on the agent', [b.items[0].section, b.items[0].waitingOn], ['waiting', 'Max'])
  const n = B({ tasks: [task(1)] })
  eq('an agent ask for Jon: reply is the main button', [n.items[0].section, n.items[0].main.id], ['today', 'task_reply'])
}
{
  const old = card(1, { due_on: '2026-12-12', updated_at: '2026-12-13T10:00:00Z' })
  const touched = card(2, { due_on: '2026-12-12', updated_at: '2026-12-25T10:00:00Z' })
  const b = B({ cards: [old, touched] })
  eq('old untouched card folds into Old items', b.items.find(i => i.id === U(101)).section, 'old')
  eq('old card touched lately stays in Today', b.items.find(i => i.id === U(102)).section, 'today')
}
{
  eq('section: tomorrow is This week', R.sectionOf({ text: 'x', due: '2026-12-27', waiting: false, touched: today }, today), 'week')
  eq('section: in 20 days is Later', R.sectionOf({ text: 'x', due: '2027-01-15', waiting: false, touched: today }, today), 'later')
  eq('section: no date is This week', R.sectionOf({ text: 'x', due: null, waiting: false, touched: today }, today), 'week')
  eq('section: a leak today is Urgent', R.sectionOf({ text: 'Leak under the sink in Unit A', due: today, waiting: false, touched: today }, today), 'urgent')
  eq('section: a leak next week is not Urgent yet', R.sectionOf({ text: 'Leak check', due: '2027-01-02', waiting: false, touched: today }, today), 'week')
  eq('section: failed payment today is Urgent', R.sectionOf({ text: 'Your payment failed', due: today, waiting: false, touched: today }, today), 'urgent')
}
{
  const strip = B({ desk: [desk(1), desk(2, { what: 'Archived, no reply seen. An owner asks.' }), desk(3, { bucket: 'look_into', todo: '', what: 'FYI' })] }).strip
  eq('strip counts for-you, archived and worth', strip, { forYou: 1, archived: 1, worth: 1 })
  const b = B({ desk: [desk(1), desk(2, { what: 'Archived, no reply seen. An owner asks.' })] })
  eq('archived mail stays off the board', b.items.length, 1)
  const p = B({ desk: [desk(1, { status: 'done' }), desk(2, { status: 'snoozed' })] })
  eq('done and snoozed desk items stay off', p.items.length, 0)
}
{
  const jl = B({ desk: [desk(1, { sender: 'boss@stay.test', todo: 'Wait for Sam.' })] })
  eq('Jon wrote last, wait: Waiting on others', jl.items[0].section, 'waiting')
}
{
  eq('area from task word', R.areaOf('statements', ''), 'Money')
  eq('area from words: invoice', R.areaOf(null, 'Invoice 12 from Acme'), 'Money')
  eq('area: email default', R.areaOf(null, 'Lunch next week?', 'email'), 'Email')
  eq('gmail thread from link', R.gmailThreadOf('https://mail.google.com/mail/u/0/#inbox/1a2b3c4d5e6f7081'), '1a2b3c4d5e6f7081')
  eq('no gmail thread in other link', R.gmailThreadOf('https://example.test/#all/1a2b3c4d5e6f7081'), '')
  eq('card task id from thread', R.cardTaskId({ thread_id: 'agent:' + U(5), agent_task: null }), U(5))
  const dc = R.dueChoices('2026-12-26')
  eq('due choices: Friday after a Saturday is Jan 1', dc.map(c => c.day), ['2026-12-26', '2026-12-27', '2027-01-01', '2027-01-25'])
  eq('filter by owner', R.filterBoard([{ owner: 'jon', area: 'Money' }, { owner: 'revenue', area: 'Money' }], { owner: 'revenue' }).length, 1)
}
console.log(`gm-board-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
