// node --experimental-strip-types --no-warnings lib/__tests__/gm-check-rules.test.mjs
// Fake names and ids only (the repo is public).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const C = await import('../gm-check-rules.ts')
const T = await import('../gm-todo-rules.ts')
const B = await import('../gm-board-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL ', n) } }
const eq = (n, a, b) => ok(n + ` (got ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b))
const now = new Date('2026-12-31T19:00:00Z'), raised = '2026-12-31T16:03:00Z'   // 11:03 AM ET
const task = (o = {}) => ({ id: '1000001', name: 'Water heater', state: 'done', finishedAt: '2026-12-31T18:10:00Z', by: 'Sam Rivera', ...o })

// Breezeway: its own task closes, a guess asks, older or unread work changes nothing
{
  const v = C.taskVerdict(task(), { sure: true, since: raised, now })
  eq('own task finished closes', [v.go, v.proof.ref], ['close', 'bz:1000001'])
  eq('proof line', v.proof.line, 'Breezeway task "Water heater" was finished 1:10 PM by Sam Rivera.')
  eq('guessed task asks', C.taskVerdict(task(), { sure: false, since: raised, now }).go, 'ask')
  eq('finished before it was raised', C.taskVerdict(task({ finishedAt: '2026-12-31T14:00:00Z' }), { sure: true, since: raised, now }).go, 'keep')
  eq('cancelled asks', C.taskVerdict(task({ state: 'gone' }), { sure: true, since: raised, now }).go, 'ask')
  for (const s of ['open', 'running', 'unread']) eq(s + ' keeps', C.taskVerdict(task({ state: s }), { sure: true, since: raised, now }).go, 'keep')
  // Jon's example: hot water raised in Slack at 11:03, a water task on the unit finished at 1:10 PM.
  const u = C.sameUnitVerdict([{ ...task(), topics: ['water'] }], ['water'], raised, now)
  eq('hot water, same unit, same subject', [u.go, u.proof.ref], ['ask', 'bz:1000001'])
  eq('other subject keeps', C.sameUnitVerdict([{ ...task(), topics: ['ac'] }], ['water'], raised, now).go, 'keep')
  eq('a clean does not settle a leak', C.sameUnitVerdict([{ ...task(), topics: ['clean'] }], ['water', 'clean'], raised, now).go, 'keep')
}
// Slack
{
  const root = '1798732980.000100'
  const l = (text, user = 'U1', ts = '1798740000.000100', bot = false) => ({ user, name: 'Sam', text, ts, bot })
  const o = { channel: 'C1', root, owner: 'U1', link: null, now }
  eq('done from the person asked closes', C.threadVerdict([l('all fixed')], o).go, 'close')
  eq('done from someone else asks', C.threadVerdict([l('all fixed', 'U2')], o).go, 'ask')
  for (const t of ['yes', 'on it', 'is it done?', 'not done yet', 'will be done at 4']) eq('"' + t + '" keeps', C.threadVerdict([l(t)], o).go, 'keep')
  eq('a bot never settles it', C.threadVerdict([l('done', null, undefined, true)], o).go, 'keep')
  eq('a later message counts', C.threadVerdict([l('done'), l('it is leaking again', 'U2', '1798741000.000100')], o).go, 'keep')
}
// A quiet Slack issue asks, once
{
  const q = { id: 'x', lastSeen: '2026-12-28T16:00:00Z', urgent: false, followed: false }
  eq('quiet for three days asks', C.quietVerdict(q, null, now).go, 'ask')
  eq('its task is still open', C.quietVerdict({ ...q, followed: true }, null, now).go, 'keep')
  eq('urgent never fades', C.quietVerdict({ ...q, urgent: true }, null, now).go, 'keep')
  eq('mentioned today', C.quietVerdict({ ...q, lastSeen: raised }, null, now).go, 'keep')
}
// Email
{
  const h = x => now.getTime() - x * 3600_000
  const row = { threadId: 'abc', replyWritten: true, draftAt: new Date(h(10)).toISOString(), due: null, waiting: false, readTo: now.toISOString() }
  const m = (id, at, sent, draft = false) => ({ id, at, sent, draft })
  const V = (ms, r = row) => C.mailVerdict(ms, r, null, '2026-12-31', now)
  eq('the reply went out', V([m('a', h(12), false), m('b', h(2), true)]).go, 'close')
  eq('a question Jon asked stays open while it waits on them', V([m('a', h(12), false), m('b', h(2), true)], { ...row, waiting: true }).go, 'keep')
  eq('not before the sorter has read it', V([m('a', h(12), false), m('b', h(2), true)], { ...row, readTo: new Date(h(12)).toISOString() }).go, 'keep')
  eq('they wrote after the draft, so it only asks', V([m('a', h(12), false), m('x', h(5), false), m('b', h(2), true)]).go, 'ask')
  eq('an unsent draft is not a reply', V([m('a', h(12), false), m('b', h(2), false, true)]).go, 'keep')
  eq('they wrote after', V([m('b', h(2), true), m('c', h(1), false)]).go, 'keep')
  eq('sent before the draft was written', V([m('b', h(20), true)]).go, 'keep')
  eq('no reply was due, Jon wrote last yesterday', V([m('b', h(24), true)], { ...row, replyWritten: false }).go, 'keep')
  eq('quiet for four days asks', V([m('b', h(96), true)], { ...row, replyWritten: false }).go, 'ask')
  eq('quiet but due later keeps', V([m('b', h(96), true)], { ...row, replyWritten: false, due: '2027-01-08' }).go, 'keep')
}
// The whole row
{
  const g = { money: false, needsJon: false, repeats: false, openSubtasks: false, kept: [] }
  const c = C.taskVerdict(task(), { sure: true, since: raised, now }), a = C.taskVerdict(task({ id: '1000002' }), { sure: false, since: raised, now })
  eq('one certain member closes', C.rowVerdict([c], C.KEEP, g).go, 'close')
  eq('one of two open asks', C.rowVerdict([c, C.KEEP], C.KEEP, g).go, 'ask')
  eq('unsure asks', C.rowVerdict([a], C.KEEP, g).go, 'ask')
  for (const k of ['money', 'needsJon', 'repeats', 'openSubtasks']) eq(k + ' never closes', C.rowVerdict([c], C.KEEP, { ...g, [k]: true }).go, 'ask')
  eq('a proof Jon refused is not used', C.rowVerdict([c], C.KEEP, { ...g, kept: ['bz:1000001'] }).go, 'keep')
  const done = C.givenVerdict({ name: 'Sam', at: raised, reply: { state: 'done', note: '', at: '2026-12-31T18:00:00Z' } }, now)
  eq('the teammate\u2019s Done closes the row', C.rowVerdict([C.KEEP], done, g).go, 'close')
  eq('but not money', C.rowVerdict([C.KEEP], done, { ...g, money: true }).go, 'ask')
  eq('working is not done', C.givenVerdict({ name: 'Sam', at: raised, reply: { state: 'working', note: '', at: raised } }, now).go, 'keep')
  eq('an agent result only asks', C.resultVerdict({ id: 'e1', title: 'Report posted', at: '2026-12-31T18:00:00Z' }, 'Max', raised, now).go, 'ask')
  eq('closed guest issue', C.glitchVerdict('9', 'closed', null, now).go, 'close'); eq('open guest issue', C.glitchVerdict('9', 'ops', null, now).go, 'keep')
}
// Hours: winter and summer
eq('6:57 AM', C.inWorkday(new Date('2026-12-31T11:57:00Z')), false); eq('7:57 AM', C.inWorkday(new Date('2026-12-31T12:57:00Z')), true)
eq('7:57 PM', C.inWorkday(new Date('2027-01-01T00:57:00Z')), true); eq('8:57 PM', C.inWorkday(new Date('2027-01-01T01:57:00Z')), false); eq('summer 7:57 AM', C.inWorkday(new Date('2027-07-01T11:57:00Z')), true)
// The message
eq('message', C.giveText({ name: 'Sam Rivera', words: 'Check the heater', due: '2027-01-02', link: 'https://x.test/given/1' }), 'Hi Sam, Jon gave you this:\nCheck the heater\nDue Saturday, January 2.\nWhen it\'s finished, or if you need something: https://x.test/given/1')

// Slack issues on the board
{
  const U = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const L = (n, o = {}) => ({ id: U(n), kind: 'problem', summary: 'Tower 1103: no hot water', channel: 'C0000001', channel_name: 'Tower ops', msg_ts: '1798732980.000100', thread_ts: null, owner_name: 'Sam Rivera', unit: null, urgent: false, due_at: null, tracked_in: null, first_seen: raised, last_seen: raised, taskId: '', matchedBy: '', ...o })
  const build = loops => B.buildBoard({ desk: [], cards: [], tasks: [], loops, merges: [], mailbox: '', agentName: k => k, now }).items
  const one = build([L(1)])[0]
  eq('with the person named', [one.section, one.owner, one.waitKind, one.main.id], ['waiting', 'p:sam rivera', 'people', 'loop_done'])
  eq('nobody named is the team', build([L(1, { owner_name: null })])[0].owner, 'team')
  const mine = build([L(1, { owner_name: 'Jon' })])[0]
  eq('Jon\u2019s own is in his list', [mine.owner, mine.section !== 'waiting'], ['jon', true])
  eq('decisions stay off', build([L(1, { kind: 'decision' })]).length, 0)
  eq('same linked task is one row', build([L(1, { taskId: '1000001', matchedBy: 'linked in the Slack message' }), L(2, { taskId: '1000001', matchedBy: 'Eve investigated: x' })]).length, 1)
  eq('a guessed task never joins', build([L(1, { taskId: '1000001', matchedBy: 'topic: water' }), L(2, { taskId: '1000001', matchedBy: 'topic: water' })]).length, 2)
  // Given to a teammate
  const key = 'loop:' + U(1); ok('loop key', T.isKey(key))
  const meta = T.metaFromRow({ key, section: 'waiting', given: { email: 'lee@example.com', name: 'Lee', words: 'Fix it', at: raised, told: 'slack', token: 'secret' }, kept: ['a'] })
  const row = T.placeTodo(build([L(1)]), new Map([[key, meta]]))[0]
  eq('the teammate owns it', [row.owner, row.ownerName, row.waitingOn], ['p:lee', 'Lee', 'Lee'])
  ok('the page token never reaches the board', !JSON.stringify(row).includes('secret'))
  eq('before migration 268 the fields are empty', [T.metaFromRow({ key }).given, T.metaFromRow({ key }).looks_done, T.metaFromRow({ key }).kept], [null, null, []])
}
console.log(`gm-check-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
