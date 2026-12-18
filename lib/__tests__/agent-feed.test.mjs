// node lib/__tests__/agent-feed.test.mjs — the Agent desk feed's grouping and windows (lib/agent-desk).
const A = await import('../agent-desk.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
// 2026-12-09 15:00 ET = 20:00Z
const now = new Date('2026-12-09T20:00:00Z')
ok('today', A.feedBucket('2026-12-09T13:00:00Z', now) === 'today')
ok('just after midnight ET is today', A.feedBucket('2026-12-09T05:30:00Z', now) === 'today')
ok('late last night ET is yesterday', A.feedBucket('2026-12-09T03:00:00Z', now) === 'yesterday')
ok('three days back is this week', A.feedBucket('2026-12-06T15:00:00Z', now) === 'week')
ok('seven days back is this week', A.feedBucket('2026-12-02T17:00:00Z', now) === 'week')
ok('eight days back is earlier', A.feedBucket('2026-12-01T17:00:00Z', now) === 'earlier')
const ev = [
  { id: 'a', at: '2026-12-01T10:00:00Z' }, { id: 'b', at: '2026-12-09T14:00:00Z' }, { id: 'c', at: '2026-12-09T18:00:00Z' }, { id: 'd', at: '2026-12-08T18:00:00Z' },
]
const g = A.groupFeed(ev, now)
ok('groups in order, empty skipped', g.map(x => x.key).join() === 'today,yesterday,earlier', g.map(x => x.key).join())
ok('newest first inside a group', g[0].items.map(x => x.id).join() === 'c,b')
ok('window today', ev.filter(e => A.inWindow(e.at, 'today', now)).length === 2)
ok('window week', ev.filter(e => A.inWindow(e.at, 'week', now)).length === 3)
ok('window all', ev.filter(e => A.inWindow(e.at, 'all', now)).length === 4)
ok('feed kinds match the migration', A.FEED_KINDS.map(k => k.key).sort().join() === ['update', 'result', 'pr', 'email', 'decision', 'review', 'alert'].sort().join())
ok('kind guard', A.isFeedKind('pr') && !A.isFeedKind('nope'))
ok('Adam (Cloudbeds & Garden Hotel) is on the desk', A.DESK_AGENT_KEYS.has('adam') && A.DESK_AGENTS.find(a => a.key === 'adam')?.chat.endsWith('FFq44fp4FVuLU9KxPaN2kh3'.slice(1)))
// Bea, Penny's assistant (Jon, 2026-12-16: "Looks like Penny is being overloaded, give her an agent assistant.")
const bea = A.DESK_AGENTS.find(a => a.key === 'billing'), penny = A.DESK_AGENTS.find(a => a.key === 'money')
ok('Bea is on the desk', A.DESK_AGENT_KEYS.has('billing') && bea?.name === 'Bea · Billables' && bea.runs === 'On request')
ok('Bea sits right after Penny', A.DESK_AGENTS.indexOf(bea) === A.DESK_AGENTS.indexOf(penny) + 1)
ok('Penny keeps statements, owner reports and payouts', penny.role === 'Owner statements, owner reports and payouts')
ok('no chat yet: deskChat is null (the desk says "Chat not set up yet")', bea.chat === '' && A.deskChat('billing') === null)
ok('a real chat comes back', A.deskChat('money') === penny.chat && /^https:\/\//.test(penny.chat))
ok('an unknown agent has no chat', A.deskChat('nobody') === null)
ok('agent keys are unique', new Set(A.DESK_AGENTS.map(a => a.key)).size === A.DESK_AGENTS.length)
console.log(`agent-feed: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
