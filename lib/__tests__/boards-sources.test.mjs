// node lib/__tests__/boards-sources.test.mjs
// BOARD SOURCES (Jon, 2026-12-11): Slack, Lighthouse work and the Revenue App as cards on My board; the money list.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../boards-sources-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Keys say which source a card came from
eq('gmail key', R.sourceOfKey('18c2f1a'), 'gmail')
eq('agent key', R.sourceOfKey('agent:abc'), 'agents')
eq('slack key', R.sourceOfKey('slack:C1:123.4'), 'slack')
eq('work key', R.sourceOfKey('lh:bw:9'), 'work')
eq('money key', R.sourceOfKey('money:pace:2026-12:eden'), 'money')
eq('no key', R.sourceOfKey(null), null)
ok('work and money stay in step; slack does not', R.isSyncedKey('lh:glitch:1') && R.isSyncedKey('money:net:2026-11') && !R.isSyncedKey('slack:C:1') && !R.isSyncedKey('abc'))

// Emoji
eq('colons dropped', R.cleanEmoji(':Eyes:'), 'eyes')
eq('junk is the default', R.cleanEmoji('<script>'), 'pushpin')

// Slack identity: exact email, or the same name on our other domain; never a guest, never two matches
const users = [
  { id: 'U1', email: 'jon@staysoflo.com' }, { id: 'U2', email: 'ana@stay-hospitality.com' },
  { id: 'U3', email: 'pat@gmail.com' }, { id: 'U4', email: 'guest@staysoflo.com', guest: true }, { id: 'U5', email: 'old@stay-hospitality.com', deleted: true },
]
eq('bridged across our domains', R.slackIdFor('jon@stay-hospitality.com', users), 'U1')
eq('exact', R.slackIdFor('ANA@stay-hospitality.com', users), 'U2')
eq('outside domain only exact', R.slackIdFor('pat@yahoo.com', users), null)
eq('never a guest', R.slackIdFor('guest@stay-hospitality.com', users), null)
eq('never a deleted account', R.slackIdFor('old@stay-hospitality.com', users), null)
eq('two matches is none', R.slackIdFor('jon@stay-hospitality.com', [...users, { id: 'U9', email: 'jon@stay-hospitality.com' }, { id: 'U8', email: 'jon@stay-hospitality.com' }]), null)

// Slack cards: a mention or the person's own emoji; codes masked; bots and repeats skipped
const names = { U1: 'Jon', U2: 'Ana' }
const msgs = [
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.1', user: 'U2', text: 'Hey <@U1> can you check 17W-1204? The door code is 4821', reactions: [] },
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.2', user: 'U2', text: 'Linen order for Salato', reactions: [{ name: 'pushpin', users: ['U1'] }] },
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.3', user: 'U2', text: 'Not for you', reactions: [{ name: 'pushpin', users: ['U2'] }] },
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.4', user: 'U1', text: 'my own note <@U1>', reactions: [] },
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.5', user: 'U2', subtype: 'bot_message', text: '<@U1> alert', reactions: [] },
  { channelId: 'C1', channelName: 'vr-ops', ts: '100.2', user: 'U2', text: 'Linen order for Salato', reactions: [{ name: 'pushpin', users: ['U1'] }] },
]
const sc = R.slackCards(msgs, 'U1', 'pushpin', names, new Set())
eq('which messages', sc.map(c => c.key), ['slack:C1:100.1', 'slack:C1:100.2'])
ok('mention named, code masked', sc[0].title.includes('@Jon') && !sc[0].title.includes('4821'))
eq('reaction card src', sc[1].src, 'Slack · Ana · :pushpin:')
eq('link to the message', sc[0].links[0].url, 'https://slack.com/archives/C1/p1001')
eq('already on the board', R.slackCards(msgs, 'U1', 'pushpin', names, new Set(['slack:C1:100.1'])).map(c => c.key), ['slack:C1:100.2'])
eq('another emoji', R.slackCards(msgs, 'U1', 'eyes', names, new Set()).map(c => c.key), ['slack:C1:100.1'])
eq('no slack id, no cards', R.slackCards(msgs, '', 'pushpin', names, new Set()).length, 0)

// Breezeway
const t = { id: '77', name: 'Departure Clean', status: 'created', scheduled_date: '2026-12-12', type_department: 'housekeeping', home_id: 5, assignee_id: null, assignees: [{ id: 289, name: 'X' }] }
ok('mine through assignees', R.bwIsMine(t, '289'))
ok('not mine', !R.bwIsMine(t, '1'))
ok('finished is not open', !R.bwIsMine({ ...t, status: 'finished' }, '289'))
const bc = R.bwCard(t, 'Eden 301')
eq('bw card', [bc.key, bc.title, bc.due_on, bc.bucket, bc.links[0].url], ['lh:bw:77', 'Departure Clean · Eden 301', '2026-12-12', 'inbox', '/schedule'])
eq('in progress is high', R.bwCard({ ...t, status: 'in_progress', report_url: 'https://x.breezeway.io/r/1' }, null).bucket, 'high')

// Glitches: assigned by Breezeway id or name; the card never carries the guest's name
const g = { id: 'g1', status: 'ops', category: 'AC', glitch_type: null, unit: 'Elser 2104', due_date: '2026-12-13', priority: 'urgent', assignee: 'Ana Ruiz', assignee_person_id: 289, guest_name: 'Maria Lopez', overview: 'Maria Lopez says AC broken' }
ok('mine by id', R.glitchIsMine(g, '289', null))
ok('mine by name', R.glitchIsMine(g, null, 'ana ruiz'))
ok('closed is not', !R.glitchIsMine({ ...g, status: 'closed' }, '289', null))
const gc = R.glitchCard(g)
ok('no guest name anywhere on the card', !JSON.stringify(gc).includes('Maria'))
eq('glitch card', [gc.title, gc.bucket, gc.links[0].url], ['Glitch: AC · Elser 2104', 'high', '/glitches?id=g1'])
eq('refund card', R.refundCard(g).title, 'Approve a refund · Elser 2104')
eq('eve approvals', R.eveApprovalsCard(3).title, 'Eve has 3 proposals waiting for approval')
eq('none waiting, no card', R.eveApprovalsCard(0), null)

// The money list: Eric, Bethany and Jon by default; an allow-list, never a role
eq('default list', R.cleanMoneyPeople(undefined), ['eric@stay-hospitality.com', 'bethany@stay-hospitality.com', 'jon@stay-hospitality.com', 'jodamc722@gmail.com'])
eq('tidied', R.cleanMoneyPeople([' Eric@Stay-Hospitality.com', 'nope', 'eric@stay-hospitality.com']), ['eric@stay-hospitality.com'])
eq('an empty list stays empty', R.cleanMoneyPeople([]), [])
ok('on the list', R.mayGetMoney(R.DEFAULT_MONEY_PEOPLE, 'Bethany@stay-hospitality.com'))
ok('a manager is not, whatever their tabs', !R.mayGetMoney(R.DEFAULT_MONEY_PEOPLE, 'ana@stay-hospitality.com'))
ok('the owner always is', R.mayGetMoney([], 'x@y.com', true))
ok('money rule added for others', R.withMoneyRule('P.', false).includes('Never include revenue') && R.withMoneyRule('P.', true) === 'P.')

// Pace and net
const pc = R.paceCards([{ building: 'Eden', booked: 33410, budget: 60590 }, { building: 'Elser', booked: 96860, budget: 71267 }, { building: 'Tiny', booked: 0, budget: 500 }, { building: 'PT', booked: 3687, budget: 13147 }], '2026-12', 'December')
eq('under budget only, tiny budgets out', pc.map(c => c.key), ['money:pace:2026-12:eden', 'money:pace:2026-12:pt'])
eq('pace title', pc[0].title, 'Eden is pacing 55% of its December budget')
eq('far under is high', pc[1].bucket, 'high')
const act = [{ account: '4000', amount: 500, kind: 'actual' }, { account: '5100', amount: 300, kind: 'actual' }, { account: 'total:5100', amount: 300, kind: 'actual' }, { account: '5150', amount: 999, kind: 'actual' }]
const bud = [{ account: '4000', amount: 600, kind: 'budget' }, { account: '5100', amount: 200, kind: 'budget' }]
eq('net leaves out totals and pass-through', R.netOf(act), { income: 500, expense: 300, net: 200 })
eq('net card', R.profitCard('2026-10', 'October', act, bud)?.title, 'October net came in at 50% of budget')
eq('on budget, no card', R.profitCard('2026-10', 'October', bud, bud), null)

// Reconcile: add new, refresh changed, close gone, never remake a finished one
const want = [
  { key: 'lh:bw:1', title: 'A', notes: null, due_on: '2026-12-12', summary: null, links: [], src: 'x', bucket: 'inbox' },
  { key: 'lh:bw:2', title: 'B2', notes: null, due_on: null, summary: null, links: [], src: 'x', bucket: 'inbox' },
  { key: 'lh:bw:3', title: 'C', notes: null, due_on: null, summary: null, links: [], src: 'x', bucket: 'inbox' },
]
const have = [
  { id: 'c2', thread_id: 'lh:bw:2', done: false, title: 'B', notes: null, due_on: null },
  { id: 'c3', thread_id: 'lh:bw:3', done: true, title: 'C', notes: null, due_on: null },
  { id: 'c4', thread_id: 'lh:bw:4', done: false, title: 'D', notes: null, due_on: null },
  { id: 'c5', thread_id: 'slack:C:1', done: false, title: 'S', notes: null, due_on: null },
]
const plan = R.reconcile('lh:', want, have)
eq('add', plan.add.map(c => c.key), ['lh:bw:1'])
eq('update', plan.update.map(u => [u.id, u.title]), [['c2', 'B2']])
eq('close (other prefixes untouched)', plan.close, ['c4'])

// Reconcile: a card the SOURCE closed comes back when its item does; one the person finished never does
{
  const w = [{ key: 'lh:eve-approvals', title: 'Eve has 2 proposals waiting for approval', notes: null, due_on: null, summary: null, links: [], src: 'Approvals', bucket: 'high' },
    { key: 'lh:bw:9', title: 'Fix door', notes: null, due_on: null, summary: null, links: [], src: 'x', bucket: 'inbox' }]
  const h = [{ id: 'e1', thread_id: 'lh:eve-approvals', done: true, done_by: 'source', title: 'Eve has 1 proposal waiting for approval', notes: null, due_on: null },
    { id: 'b9', thread_id: 'lh:bw:9', done: true, done_by: 'ana@x.com', title: 'Fix door', notes: null, due_on: null }]
  const p = R.reconcile('lh:', w, h)
  eq('reopened, with the new words', p.reopen, [{ id: 'e1', title: 'Eve has 2 proposals waiting for approval', notes: null, due_on: null }])
  eq('the person\'s finished card stays finished and is not made again', [p.add.length, p.update.length, p.close.length], [0, 0, 0])
}
eq('source priority follows the lane', ['high', 'med', 'inbox', 'low', 'x'].map(R.sourcePriority), ['high', 'med', null, 'low', null])

// Slack: one card per thread; private channels only for their members
{
  const m = [
    { channelId: 'C1', channelName: 'ops', ts: '200.1', threadTs: '200.1', user: 'U2', text: '<@U1> first ping', reactions: [] },
    { channelId: 'C1', channelName: 'ops', ts: '200.5', threadTs: '200.1', subtype: 'thread_broadcast', user: 'U2', text: '<@U1> second ping', reactions: [] },
    { channelId: 'G1', channelName: 'leads', ts: '300.1', private: true, user: 'U2', text: '<@U1> private ask', reactions: [] },
    { channelId: 'G2', channelName: 'hr', ts: '400.1', private: true, user: 'U2', text: '<@U1> another', reactions: [] },
  ]
  eq('one card for the thread; private only where a member', R.slackCards(m, 'U1', 'pushpin', names, new Set(), { G1: ['U1', 'U2'], G2: ['U2'] }).map(c => c.key), ['slack:C1:200.1', 'slack:G1:300.1'])
  eq('no member list read, no private card', R.slackCards(m, 'U1', 'pushpin', names, new Set()).map(c => c.key), ['slack:C1:200.1'])
}

// Breezeway: routine cleans roll into one card a day; under way, late and non-clean tasks keep their own
{
  const today = '2026-12-12'
  const T = (id, o) => ({ id, name: 'Departure Clean', status: 'created', scheduled_date: today, type_department: 'housekeeping', home_id: 1, assignee_id: 289, ...o })
  const tasks = [T('1'), T('2', { home_id: 2 }), T('3', { status: 'in_progress' }), T('4', { scheduled_date: '2026-12-10' }), T('5', { type_department: 'maintenance', name: 'Fix AC' }),
    T('6', { scheduled_date: '2026-12-13' }), T('7', { scheduled_date: '2026-12-18' })]
  const r = R.bwCards(tasks, { 1: 'Eden 301', 2: 'Elser 2104' }, today)
  eq('cards', r.cards.map(c => [c.key, c.title]), [
    ['lh:bw:3', 'Departure Clean · Eden 301'], ['lh:bw:4', 'Departure Clean · Eden 301'], ['lh:bw:5', 'Fix AC · Eden 301'],
    ['lh:bw-cleans:2026-12-12', '2 cleans today'], ['lh:bw-cleans:2026-12-13', '1 clean on Sun, Dec 13'],
  ])
  eq('the day card lists the homes', r.cards[3].notes, 'Eden 301, Elser 2104')
  eq('the day card is due that day', r.cards[3].due_on, today)
  eq('rolled-up task ids (a clean a week out too: no card of its own)', Array.from(r.rolled).sort(), ['1', '2', '6', '7'])
  eq('at most N single cards', R.bwCards(Array.from({ length: 60 }, (_, i) => T(String(i), { type_department: 'inspection' })), {}, today).cards.length, 40)
}

// Claude's suggestion, tidied; the role fallback
eq('suggestion', R.cleanSuggestion('Sure: {"areas":["Cleans","cleans","Inspections"],"sources":["work","money","fax"],"why":"HK lead"}', ['gmail', 'slack', 'work']), { areas: ['Cleans', 'Inspections'], sources: ['work'], why: 'HK lead' })
eq('no JSON', R.cleanSuggestion('no', ['work']), null)
eq('housekeeping fallback', R.fallbackAreas('Housekeeping supervisor'), ['Cleans', 'Inspections', 'Supplies', 'Team'])
eq('unknown fallback', R.fallbackAreas('member'), ['Work', 'Follow-ups', 'Personal'])

console.log(`boards-sources: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
