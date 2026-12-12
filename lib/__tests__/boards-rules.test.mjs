// node lib/__tests__/boards-rules.test.mjs
// BOARDS (Jon, 2026-12-11): my board and shared boards — lanes, areas, who sees what, roll-over, email cards.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../boards-rules.ts')
const { BUCKET_IDS, bucketOf, cleanAreas, cleanSettings, canSee, canManage, cleanMembers, cleanSubs, cleanCardLinks, rolloverPatch, cleanSubject, senderName, cardsFromThreads, inSweepHours, cleanSummary, sortCards, GMAIL_QUERY } = R
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Lanes: the kit's six, and anything else lands in Unassigned
eq('the lanes', BUCKET_IDS, ['inbox', 'high', 'med', 'low', 'air', 'claude'])
eq('a known lane', bucketOf('air'), 'air')
eq('an unknown lane is Unassigned', bucketOf('urgent'), 'inbox')

// Areas: named, unique ids, a color each, at most 12
const a = cleanAreas(['Stay ops', { name: 'Personal', color: 'violet' }, '', { name: 'Stay ops' }, { id: 'fin', name: 'Personal finance', color: 'nope' }])
eq('area ids', a.map(x => x.id), ['stay-ops', 'personal', 'stay-ops-2', 'fin'])
eq('a color it asked for is kept', a[1].color, 'violet')
ok('an unknown color gets one from the list', ['sky', 'violet', 'emerald', 'amber', 'rose', 'slate'].includes(a[3].color))
eq('at most 12 areas', cleanAreas(Array.from({ length: 20 }, (_, i) => 'A' + i)).length, 12)

// Settings: booleans only; what the hourly run wrote is carried, never taken from a request
const s = cleanSettings({ gmail: true, gmailStatus: 'ok from the request', setupDone: 'yes' }, { gmailStatus: 'no token', rollover: false })
eq('settings', s, { setupDone: false, rollover: false, gmail: true, summaries: true, slack: false, slackEmoji: 'pushpin', work: false, money: false, gmailStatus: 'no token' })

// Who sees what
const mine = { kind: 'personal', owner_email: 'jon@x.com', members: ['ana@x.com'] }
const team = { kind: 'shared', owner_email: 'jon@x.com', members: ['Ana@x.com'] }
ok('the owner sees their board', canSee(mine, 'JON@x.com'))
ok('a personal board is never shared, even with a member listed', !canSee(mine, 'ana@x.com'))
ok('a member sees a shared board', canSee(team, 'ana@x.com'))
ok('a stranger does not', !canSee(team, 'bob@x.com'))
ok('no email sees nothing', !canSee(team, ''))
ok('only the owner manages', canManage(team, 'jon@x.com') && !canManage(team, 'ana@x.com'))
eq('members: clean, no owner, no repeats', cleanMembers('ana@x.com, Jon@x.com; ana@x.com bad bob@y.co', 'jon@x.com'), ['ana@x.com', 'bob@y.co'])

// Subtasks and links
const subs = cleanSubs([{ title: ' Call Nick ', due: '2026-12-01' }, { title: '' }, { id: 's2', title: 'Send COI', done: true, due: 'soon' }])
eq('subtasks', subs.map(x => [x.title, x.done, x.due]), [['Call Nick', false, '2026-12-01'], ['Send COI', true, null]])
ok('a subtask gets an id', subs[0].id.length > 0 && subs[1].id === 's2')
const links = cleanCardLinks([{ url: 'https://mail.google.com/mail/u/0/#all/abc', label: 'Thread' }, { url: 'javascript:alert(1)' }, { url: '/glitches?id=4' }])
eq('links: web and in-app kept, script dropped', links.map(l => [l.url, l.label]), [['https://mail.google.com/mail/u/0/#all/abc', 'Thread'], ['/glitches?id=4', 'Guest issue']])

// Roll-over
const today = '2026-12-11'
eq('late card moves to today and keeps its first date', rolloverPatch({ done: false, due_on: '2026-12-08', due0: null, subs: [] }, today), { due_on: today, due0: '2026-12-08' })
eq('second roll keeps the first date', rolloverPatch({ done: false, due_on: '2026-12-10', due0: '2026-12-08', subs: [] }, today), { due_on: today })
eq('done cards stay', rolloverPatch({ done: true, due_on: '2026-12-01', due0: null, subs: [] }, today), null)
eq('no date stays', rolloverPatch({ done: false, due_on: null, due0: null, subs: [] }, today), null)
eq('today and later stay', rolloverPatch({ done: false, due_on: today, due0: null, subs: [] }, today), null)
const rs = rolloverPatch({ done: false, due_on: null, due0: null, subs: [{ id: 'a', title: 'x', done: false, due: '2026-12-01' }, { id: 'b', title: 'y', done: true, due: '2026-12-01' }] }, today)
eq('open subtasks roll, done ones stay', rs.subs.map(x => x.due), [today, '2026-12-01'])

// Email
eq('the search', GMAIL_QUERY, 'label:todo OR (is:starred newer_than:30d)')
eq('subject loses Re/Fwd', cleanSubject('Re: Fwd: RE: Closing this week'), 'Closing this week')
eq('empty subject', cleanSubject(''), '(no subject)')
eq('sender name', senderName('"Nick Carline" <nicholas@x.com>'), 'Nick Carline')
eq('bare sender', senderName('kyle@pacer.com'), 'kyle@pacer.com')
const made = cardsFromThreads([{ id: 't1', subject: 'Re: Walkthrough', from: 'Mike <m@x.com>' }, { id: 't2', subject: 'Old', from: '' }, { id: 't1', subject: 'dup', from: '' }], new Set(['t2']), 'stay')
eq('one card per new thread, never one already on the board', made.map(c => [c.title, c.thread_id, c.bucket, c.area, c.notes]), [['Walkthrough', 't1', 'inbox', 'stay', 'Email from Mike']])
eq('the card links to the thread', made[0].links[0].url, 'https://mail.google.com/mail/u/0/#all/t1')

// The hourly run's hours (New York): 7 AM to 7 PM
ok('6:30 AM ET is outside', !inSweepHours(new Date('2026-12-11T11:30:00Z')))
ok('7:07 AM ET is inside', inSweepHours(new Date('2026-12-11T12:07:00Z')))
ok('7:07 PM ET is inside', inSweepHours(new Date('2026-12-12T00:07:00Z')))
ok('8:07 PM ET is outside', !inSweepHours(new Date('2026-12-12T01:07:00Z')))

eq('summary tidied', cleanSummary('Summary: Mike replied Dec 7. Your move.  '), 'Mike replied Dec 7. Your move.')

// Order: open first, then due date, then the order set, then newest
const cs = sortCards([
  { id: 'd', done: true, due_on: '2026-12-01', sort: 0, created_at: '1' },
  { id: 'n', done: false, due_on: null, sort: 0, created_at: '2' },
  { id: 'b', done: false, due_on: '2026-12-12', sort: 0, created_at: '3' },
  { id: 'a', done: false, due_on: '2026-12-11', sort: 0, created_at: '4' },
])
eq('order', cs.map(c => c.id), ['a', 'b', 'n', 'd'])

// Agents on the board: one From Claude card per desk task, never mistaken for email.
{
  const name = k => ({ eve: 'Chief of Staff' })[k] || ''
  const c = R.cardFromAgentTask({ id: '11111111-2222-3333-4444-555555555555', title: ' Approve owner statement ', detail: 'Ralph needs\n a yes', agent: 'eve', due: '2026-12-14T00:00:00Z', link: 'javascript:x' }, name)
  eq('agent card title', c.title, 'Approve owner statement')
  eq('agent card lane', c.bucket, 'claude')
  eq('agent card src', c.src, 'Chief of Staff')
  eq('agent card key', c.thread_id, 'agent:11111111-2222-3333-4444-555555555555')
  eq('agent card due', c.due_on, '2026-12-14')
  eq('agent card links (bad link dropped)', c.links.map(l => l.url), ['/boards?b=agents'])
  eq('agent card summary', c.summary, 'Ralph needs a yes')
  ok('isAgentCard', R.isAgentCard(c.thread_id) && !R.isAgentCard('1a2b3c') && !R.isAgentCard(null))
  eq('agentTaskId', R.agentTaskId(c.thread_id), '11111111-2222-3333-4444-555555555555')
  eq('unknown agent', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'nobody', due: null, link: 'https://a.b/c' }, name).src, 'Agent')
}

console.log(`boards-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
