// node lib/__tests__/boards-agents-link.test.mjs
// MY BOARD ↔ THE AGENT DESK, BOTH WAYS (Jon, 2026-12-12): handing a card to an agent, the agent's lines on the card,
// replies, what the hourly run does to a linked card, the badges, and the approvals behind the approvals cards.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../boards-rules.ts')
const {
  AGENT_PREFIX, AGENT_OPS_KEY, EVE_APPROVALS_KEY, isApprovalsCard, HANDOFF_AGENTS, handoffAgentName, linkedTaskId, cardPath, deskAreaFor, taskFromCard,
  agentLine, withLinesOnTop, withAgentLines, deskLines, deskCardFate, agentBadge, eveWaiting, opsWaiting, opsCard, EVE_CHAT, dayStamp,
} = R
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const T1 = '11111111-2222-4333-8444-555555555555', T2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

// The agents a card can go to: the desk's, Eve (the Chief of Staff) first, never Jon
eq('Eve first', HANDOFF_AGENTS[0], { key: 'eve', name: 'Eve', full: 'Eve · Chief of Staff', role: HANDOFF_AGENTS[0].role })
ok('Jon is not an agent', !HANDOFF_AGENTS.some(a => a.key === 'jon'))
eq('names by key', [handoffAgentName('builder'), handoffAgentName('money'), handoffAgentName('billing'), handoffAgentName('nobody')], ['Max', 'Penny', 'Bea', ''])

// The task a card follows: its own column first, else its agent: key; nothing else counts
eq('by key', linkedTaskId({ thread_id: AGENT_PREFIX + T1 }), T1)
eq('by column, over the key', linkedTaskId({ thread_id: AGENT_PREFIX + T1, agent_task: T2 }), T2)
eq('an email card linked by column', linkedTaskId({ thread_id: '18c2f0a9e1', agent_task: T1 }), T1)
eq('an email card alone: none', linkedTaskId({ thread_id: '18c2f0a9e1' }), '')
eq('the ops card is no task', linkedTaskId({ thread_id: AGENT_OPS_KEY }), '')
eq('a plain card: none', linkedTaskId({ thread_id: null, agent_task: null }), '')
ok('approvals cards', isApprovalsCard(AGENT_OPS_KEY) && isApprovalsCard(EVE_APPROVALS_KEY) && !isApprovalsCard(AGENT_PREFIX + T1) && !isApprovalsCard(null))

// Areas: the card's area name when it names a desk area, else where the card came from
eq('area by label', deskAreaFor({ id: 'x', name: 'Owner statements' }, null), 'statements')
eq('area by key', deskAreaFor({ id: 'email', name: 'Inbox stuff' }, null), 'email')
eq('area by a word', deskAreaFor({ name: 'Onboarding new owners' }, null), 'onboarding')
eq('area by source', deskAreaFor(null, 'gmail'), 'email')
eq('area by source (slack)', deskAreaFor({ name: 'Personal' }, 'slack'), 'slack')
eq('area otherwise', deskAreaFor({ name: 'Personal' }, null), 'other')

// The task a handed-over card becomes
const card = { id: 'c0ffee00-0000-4000-8000-000000000001', title: '  Chase the Q3 statement  ', notes: 'Owner asked twice', priority: 'high', area: { name: 'Owner statements' }, source: null }
const t = taskFromCard(card, 'money', 'Find out why it is late', 'https://lighthouse.example.com')
eq('task shape', { title: t.title, agent: t.agent, state: t.state, area: t.area, priority: t.priority, source: t.source }, { title: 'Chase the Q3 statement', agent: 'money', state: 'doing', area: 'statements', priority: 'now', source: 'board' })
eq('its link is the card, https', t.link, 'https://lighthouse.example.com/boards?b=me&card=' + card.id)
ok('the detail: the instruction, the notes, the link back', t.detail.startsWith('Jon: Find out why it is late') && t.detail.includes('Card notes: Owner asked twice') && t.detail.endsWith('/boards?b=me&card=' + card.id))
eq('priorities: med→week, low→later, none→week', ['med', 'low', null].map(p => taskFromCard({ ...card, priority: p }, 'eve', '', '').priority), ['week', 'later', 'week'])
const noOrigin = taskFromCard({ ...card, notes: null }, 'eve', '', 'http://localhost:3000')
eq('no https origin: no link, the path in the detail', [noOrigin.link, noOrigin.detail], [null, "Card on Jon's board: " + cardPath(card.id)])
const long = taskFromCard({ ...card, notes: 'x'.repeat(5000) }, 'eve', 'y'.repeat(5000), '')
ok('a long card still fits and keeps its link', long.detail.length <= 2000 && long.detail.endsWith(cardPath(card.id)))

// Dated lines: the shape withAgentLines keeps, on top of the summary
const at = '2026-12-12T15:00:00Z'
eq('a dated line', agentLine(at, 'Builder', '  PR   up\nfor review '), 'Dec 12 (Builder): PR up for review')
eq('the stamp is New York\'s day', dayStamp('2026-12-13T03:00:00Z'), 'Dec 12')
const prev = 'Dec 10 (Eve): Looking into it\nLooks finished: the owner said thanks on Dec 9.'
const top = withLinesOnTop(prev, ['Dec 12 (Jon): Go ahead'])
eq('new line on top, old lines under, the Claude line last', top, 'Dec 12 (Jon): Go ahead\nDec 10 (Eve): Looking into it\nLooks finished: the owner said thanks on Dec 9.')
eq('three dated lines at most', withLinesOnTop('Dec 1 (A): 1\nDec 2 (B): 2\nDec 3 (C): 3\nbody', ['Dec 4 (D): 4']), 'Dec 4 (D): 4\nDec 1 (A): 1\nDec 2 (B): 2\nbody')
eq('an empty summary', withLinesOnTop(null, ['Dec 12 (Jon): Gave this to Eve.']), 'Dec 12 (Jon): Gave this to Eve.')
ok('a later email line keeps them (withAgentLines)', withAgentLines(top, 'Fresh summary').startsWith('Dec 12 (Jon): Go ahead\nDec 10 (Eve)'))

// The agent's own lines: update and result, newer than the mark, never Lighthouse's own feed rows, newest first
const ev = [
  { at: '2026-12-12T14:00:00Z', agent: 'builder', kind: 'update', title: 'Opened a branch', task_id: T1 },
  { at: '2026-12-12T16:00:00Z', agent: 'builder', kind: 'result', title: 'PR 330 merged', task_id: T1 },
  { at: '2026-12-12T15:00:00Z', agent: 'builder', kind: 'decision', title: 'Jon replied: yes', task_id: T1 },
  { at: '2026-12-12T15:30:00Z', agent: 'builder', kind: 'update', title: 'Jon handed "x" to Builder', task_id: T1 },
  { at: '2026-12-12T15:40:00Z', agent: 'builder', kind: 'update', title: "Finished on jon's board: x", task_id: T1 },
  { at: '2026-12-11T10:00:00Z', agent: 'builder', kind: 'update', title: 'Old news', task_id: T1 },
  { at: '2026-12-12T15:50:00Z', agent: null, kind: 'update', title: 'Asked the owner', task_id: T1 },
]
const d = deskLines(ev, '2026-12-12T00:00:00Z', 'builder')
eq('lines', d.lines, ['Dec 12 (Max): Done: PR 330 merged', 'Dec 12 (Max): Asked the owner', 'Dec 12 (Max): Opened a branch'])
eq('the mark moves to the newest', d.seen, '2026-12-12T16:00:00Z')
eq('nothing new: no lines, the mark stays', deskLines(ev, '2026-12-12T16:00:00Z', 'builder'), { lines: [], seen: '2026-12-12T16:00:00Z' })
eq('at most three', deskLines(Array.from({ length: 6 }, (_, i) => ({ at: `2026-12-12T1${i}:00:00Z`, agent: 'eve', kind: 'update', title: 'step ' + i, task_id: T1 })), null, 'eve').lines.length, 3)

// The hourly run on a linked card
const open = { done: false, done_by: null }, deskClosed = { done: true, done_by: 'agent desk' }, jonClosed = { done: true, done_by: 'jon@x.com' }
eq('needs: open stays', deskCardFate('needs', false, open), null)
eq('needs: closed by the desk comes back', deskCardFate('needs', false, deskClosed), 'reopen')
eq('needs: finished by Jon stays his', deskCardFate('needs', true, jonClosed), null)
eq('doing, following: stays open', deskCardFate('doing', true, open), null)
eq('next, following: closed by the desk comes back', deskCardFate('next', true, deskClosed), 'reopen')
eq('doing, a desk card nobody answered: closes as before', deskCardFate('doing', false, open), 'close')
eq('done: closes', deskCardFate('done', true, open), 'close')
eq('done: a finished card stays finished', deskCardFate('done', true, jonClosed), null)
eq('gone: closes', deskCardFate(undefined, false, open), 'close')

// Badges
eq('with', agentBadge({ task: T1, key: 'builder', name: 'Builder', state: 'doing' }), { label: 'With Builder', tone: 'violet' })
eq('next is with them too', agentBadge({ task: T1, key: 'eve', name: 'Eve', state: 'next' })?.label, 'With Eve')
eq('needs you', agentBadge({ task: T1, key: 'eve', name: 'Eve', state: 'needs' }), { label: 'Eve needs you', tone: 'amber' })
eq('done: none', agentBadge({ task: T1, key: 'eve', name: 'Eve', state: 'done' }), null)
eq('unlinked: none', agentBadge(null), null)

// Approvals: Eve's, as her approvals card counts them
const now = Date.parse('2026-12-12T12:00:00Z')
const eve = [
  { id: 1, kind: 'ask', payload: { type: 'action' } },
  { id: 2, kind: 'draft', payload: {} },
  { id: 3, kind: 'ask', payload: { type: 'deferred' } },
  { id: 4, kind: 'ask', payload: { type: 'question' } },
  { id: 5, kind: 'ask', payload: { type: 'action' }, expires_at: '2026-12-11T00:00:00Z' },
  { id: 6, kind: 'draft', payload: {}, expires_at: '2026-12-13T00:00:00Z' },
]
eq('Eve waiting', eveWaiting(eve, now).map(x => x.id), [1, 2, 6])
// agent_ops waiting on a yes: live only; queued without a cmsg_ ref; blocked for want of approval in the last week
const ops = [
  { id: 1, dry: true, status: 'queued', approval_ref: null },
  { id: 2, dry: false, status: 'queued', approval_ref: null },
  { id: 3, dry: false, status: 'queued', approval_ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' },
  { id: 4, dry: false, status: 'blocked', ran_at: '2026-12-11T00:00:00Z', result: { error: 'live row needs approval_ref = the cmsg_ id of the yes' } },
  { id: 5, dry: false, status: 'blocked', ran_at: '2026-11-01T00:00:00Z', result: { error: 'live row with no approved_by' } },
  { id: 6, dry: false, status: 'blocked', ran_at: '2026-12-11T00:00:00Z', result: { error: 'something else' } },
  { id: 7, dry: false, status: 'done', approval_ref: null },
  { id: 8, dry: false, status: 'queued', approval_ref: 'cmsg_short' },
]
eq('ops waiting', opsWaiting(ops, now).map(x => x.id), [2, 4, 8])
eq('the ops card', opsCard(2) && { title: opsCard(2).title, lane: opsCard(2).bucket, key: opsCard(2).thread_id, link: opsCard(2).links[0].url }, { title: '2 agent actions wait for your yes', lane: 'claude', key: AGENT_OPS_KEY, link: EVE_CHAT })
eq('one', opsCard(1).title, '1 agent action waits for your yes')
eq('none: no card', opsCard(0), null)
ok('the chat is Eve\'s, https', /^https:\/\/claude\.ai\//.test(EVE_CHAT))

// The server keeps the rules it says it keeps (read as text: it imports server-only modules)
const src = readFileSync(new URL('../boards-agents.ts', import.meta.url), 'utf8')
ok('Eve\'s proposals go through executeProposal / rejectProposal', /executeProposal\(rid, by\)/.test(src) && /rejectProposal\(rid, by/.test(src))
ok('the board never approves an agent_ops row', !/approved_by\s*:/.test(src) && !/approval_ref\s*:/.test(src))
ok('agent_ops declined by the owner only', /if \(!isSuperadmin\(by\)\) return \{ ok: false/.test(src))
ok('hand-over and replies: the desk owner only', (src.match(/if \(!deskOwner\(b, email\)\)/g) || []).length === 2)
ok('feed links are https or none', !/link: AGENTS_PATH/.test(src))
const route = readFileSync(new URL('../../app/api/boards/approvals/route.ts', import.meta.url), 'utf8')
ok('approvals route: the same admin gate as Eve\'s page', (route.match(/requireAdmin\('admin'\)/g) || []).length === 2)
const mig = readFileSync(new URL('../../supabase/migrations/220_board_cards_agent.sql', import.meta.url), 'utf8')
ok('migration 220 is safe to run twice', /Safe to run twice/.test(mig) && (mig.match(/add column if not exists/g) || []).length === 2 && /create index if not exists/.test(mig))

console.log(`boards-agents-link: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
