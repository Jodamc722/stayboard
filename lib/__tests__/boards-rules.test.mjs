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
eq('the search', GMAIL_QUERY, '(label:todo OR (is:starred newer_than:30d)) -category:promotions -category:social -in:drafts')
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
  eq('agent card src', c.src, 'Eve · Chief of Staff')
  eq('agent card key', c.thread_id, 'agent:11111111-2222-3333-4444-555555555555')
  eq('agent card due', c.due_on, '2026-12-14')
  eq('agent card links (bad link dropped)', c.links.map(l => l.url), ['/boards?b=agents'])
  eq('agent card summary', c.summary, 'Ralph needs a yes')
  ok('isAgentCard', R.isAgentCard(c.thread_id) && !R.isAgentCard('1a2b3c') && !R.isAgentCard(null))
  eq('agentTaskId', R.agentTaskId(c.thread_id), '11111111-2222-3333-4444-555555555555')
  eq('unknown agent shows Eve, never "Agent"', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'nobody', due: null, link: 'https://a.b/c' }, name).src, 'Eve · Chief of Staff')
  eq('ask aimed at Jon shows who asked', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'jon', source: 'builder', due: null, link: null }, name).src, 'Max · Builder')
  eq('ask aimed at Jon, asker unknown: Eve', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'jon', source: 'jon', due: null, link: null }, name).src, 'Eve · Chief of Staff')
  eq('new agent named', R.deskCardFrom('maintenance'), 'Gus · Maintenance')
  eq('handoff short name', R.handoffAgentName('builder'), 'Max')
}
// Due from desk priority (2026-12-12 is a Saturday)
eq('now = today', R.dueFromDeskPriority('now', '2026-12-12'), '2026-12-12')
eq('week = coming Friday', R.dueFromDeskPriority('week', '2026-12-12'), '2026-12-18')
eq('week on a Friday = that Friday', R.dueFromDeskPriority('week', '2026-12-18'), '2026-12-18')
eq('later = +30', R.dueFromDeskPriority('later', '2026-12-12'), '2027-01-11')
eq('no priority, no date', R.dueFromDeskPriority(null, '2026-12-12'), null)
eq('desk card gets a date from priority', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'eve', due: null, link: null, priority: 'week' }, undefined, '2026-12-14').due_on, '2026-12-18')
eq('desk date wins', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: 'eve', due: '2026-12-20', link: null, priority: 'now' }, undefined, '2026-12-14').due_on, '2026-12-20')
// Summaries: no paths, PR/migration numbers, click paths, setting keys, model meta or UTC
eq('paths and PRs gone', R.cleanSummary('Merged PR 312 (see /mnt/project-files/a/b.md) and migration 216 applied.'), 'Merged and applied.')
eq('click path gone', R.cleanSummary('Turn it on in GitHub > stayboard > Settings > Danger zone today.'), 'Turn it on in today.')
eq('setting key gone', R.cleanSummary('Flip app_settings saver_inactivity.mode to live.'), 'Flip to live.')
eq('meta prefix gone', R.cleanSummary('Looks finished: no, not finished, but Ryan still needs the W-9.'), 'Ryan still needs the W-9.')
eq('UTC gone', R.cleanSummary('Last message: Ryan on Nov 20 at 17:09 UTC asking for the invoice.'), 'Ryan on Nov 20 asking for the invoice.')
eq('finished stays', R.cleanSummary('Looks finished: Kyle confirmed the rates.'), 'Looks finished: Kyle confirmed the rates.')
eq('nothing readable left = empty', R.cleanSummary('/mnt/project-files/x.md PR 3'), '')
eq('tidy keeps agent lines', R.tidyStoredSummary('Dec 12 (Eve): PR 5 is in\nLooks finished: no, Bo owes a reply.'), 'Dec 12 (Eve): PR 5 is in\nBo owes a reply.')

// Dates: a real calendar day, not just the shape (2026-02-30 used to reach Postgres and come back a 500)
eq('a real day', R.validDate('2026-02-28'), '2026-02-28')
eq('leap day', R.validDate('2028-02-29'), '2028-02-29')
eq('no such day', R.validDate('2026-02-30'), null)
eq('month 13', R.validDate('2026-13-01'), null)
eq('wrong shape', R.validDate('2026-2-1'), null)
eq('a subtask with a day that does not exist has no date', cleanSubs([{ title: 'x', due: '2026-04-31' }])[0].due, null)

// Links: a backslash reads as a slash in a browser, so '/\evil.com' is another site, not a Lighthouse page
eq('backslash and protocol-relative links dropped', cleanCardLinks([{ url: '/\\evil.com' }, { url: '//evil.com' }, { url: '/a\\b' }, { url: '/glitches' }]).map(l => l.url), ['/glitches'])
{
  const name = () => ''
  const links = l => R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: null, due: null, link: l }, name).links.map(x => x.url)
  eq('agent link: //host dropped', links('//evil.com/x'), ['/boards?b=agents'])
  eq('agent link: /\\host dropped', links('/\\evil.com'), ['/boards?b=agents'])
  eq('agent link: a Lighthouse path kept', links('/glitches?id=4'), ['/boards?b=agents', '/glitches?id=4'])
  eq('agent due that is not a day', R.cardFromAgentTask({ id: 'x', title: 't', detail: null, agent: null, due: '2026-02-30', link: null }, name).due_on, null)
}

// Priority and lanes in step
eq('to a priority lane sets the priority', R.priorityLanePatch({ bucket: 'inbox', priority: null }, { bucket: 'med' }), { bucket: 'med', priority: 'med' })
eq('to Up in the air keeps the priority unless one is sent', R.priorityLanePatch({ bucket: 'high', priority: 'high' }, { bucket: 'air' }), { bucket: 'air' })
eq('to Up in the air with a priority', R.priorityLanePatch({ bucket: 'high', priority: 'high' }, { bucket: 'air', priority: 'low' }), { bucket: 'air', priority: 'low' })
eq('a priority on Unassigned moves the card', R.priorityLanePatch({ bucket: 'inbox', priority: null }, { priority: 'high' }), { priority: 'high', bucket: 'high' })
eq('a priority on From Claude moves the card', R.priorityLanePatch({ bucket: 'claude', priority: null }, { priority: 'low' }), { priority: 'low', bucket: 'low' })
eq('a priority Up in the air stays there', R.priorityLanePatch({ bucket: 'air', priority: null }, { priority: 'med' }), { priority: 'med' })
eq('clearing the priority on a priority lane sends it to Unassigned', R.priorityLanePatch({ bucket: 'high', priority: 'high' }, { priority: null }), { priority: null, bucket: 'inbox' })
eq('a junk priority clears it', R.priorityLanePatch({ bucket: 'air', priority: 'high' }, { priority: 'urgent' }), { priority: null })
eq('nothing sent, nothing follows', R.priorityLanePatch({ bucket: 'inbox', priority: null }, {}), {})
eq('desk priorities', ['now', 'week', 'later', 'x'].map(R.priorityFromDesk), ['high', 'med', 'low', null])

// Photos and videos: our own paths only, known kinds, no repeats, at most 20
{
  const id = '11111111-2222-3333-4444-555555555555'
  const ok1 = { kind: 'image', path: `cards/${id}/abcdef12.jpg`, thumb: `cards/${id}/abcdef13.jpg`, name: 'Leak\u0000.jpg', size: 1234, w: 800, h: 600 }
  const m = R.cleanMedia([ok1, { ...ok1 }, { kind: 'video', path: `cards/${id}/vid12345.mp4`, dur: 12.34 }, { kind: 'pdf', path: `cards/${id}/abcdef14.pdf` }, { kind: 'image', path: 'https://evil.com/x.jpg' }, { kind: 'image', path: `cards/${id}/../x/abcdef15.jpg` }], id)
  eq('kept: one photo, one video', m.map(x => [x.kind, x.path]), [['image', `cards/${id}/abcdef12.jpg`], ['video', `cards/${id}/vid12345.mp4`]])
  eq('control characters out of the name', m[0].name, 'Leak.jpg')
  eq('video length rounded', m[1].dur, 12.3)
  eq('a video with no name is called Video', m[1].name, 'Video')
  eq('another card\'s file is not this card\'s', R.cleanMedia([ok1], '99999999-2222-3333-4444-555555555555').length, 0)
  eq('at most 20', R.cleanMedia(Array.from({ length: 25 }, (_, i) => ({ kind: 'image', path: `cards/${id}/abcdef${String(i).padStart(2, '0')}.png` }))).length, 20)
  eq('not a list', R.cleanMedia('x'), [])
}

// Agent lines survive a fresh Claude line (or the desk's detail)
eq('agent lines kept on top', R.withAgentLines('Dec 12 (Eve): Sent the COI.\nOld summary here.', 'Mike replied; your move.'), 'Dec 12 (Eve): Sent the COI.\nMike replied; your move.')
eq('no agent lines, just the new one', R.withAgentLines('Old.', 'New.'), 'New.')
eq('three newest agent lines at most', R.withAgentLines('Dec 12 (a): 1\nDec 11 (b): 2\nDec 10 (c): 3\nDec 9 (d): 4\nold', 'new').split('\n'), ['Dec 12 (a): 1', 'Dec 11 (b): 2', 'Dec 10 (c): 3', 'new'])
eq('the same twice is stable', R.withAgentLines(R.withAgentLines('Dec 12 (Eve): x\nold', 'new'), 'new'), 'Dec 12 (Eve): x\nnew')
eq('nothing at all', R.withAgentLines(null, ''), null)

// Email priority: Gmail's Important mark, or a subject that says so
eq('important', R.emailPriority('Lunch', ['INBOX', 'IMPORTANT']), 'high')
eq('urgent subject', R.emailPriority('URGENT: water leak 17W', []), 'high')
eq('action required', R.emailPriority('Action required: renew license', undefined), 'high')
eq('plain', R.emailPriority('Newsletter', ['INBOX']), null)
eq('not urgently a word inside another', R.emailPriority('Nonurgent follow-up', []), null)
{
  const c = cardsFromThreads([{ id: 't9', subject: 'ASAP please', from: 'Ana <a@x.com>' }, { id: 't8', subject: 'Hi', from: '', labelIds: [] }], new Set(), null)
  eq('urgent email lands in High priority, the rest in Unassigned', c.map(x => [x.thread_id, x.bucket, x.priority]), [['t9', 'high', 'high'], ['t8', 'inbox', null]])
}

console.log(`boards-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
