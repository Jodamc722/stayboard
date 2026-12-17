// node lib/__tests__/cron-failures.test.mjs
// CRON FAILURES + RED PING (lib/eve/cron-failures.ts, restart plan 12-17). Fake job names.
const R = await import('../eve/cron-failures.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const t = (h) => new Date(Date.parse('2026-12-17T12:00:00Z') - h * 3600_000).toISOString()

const rows = [
  { name: 'job-a', ok: false, ran_at: t(1), error: 'boom' }, { name: 'job-a', ok: true, ran_at: t(5) },
  { name: 'job-b', ok: true, ran_at: t(1) }, { name: 'job-b', ok: false, ran_at: t(2), error: 'x' }, { name: 'job-b', ok: false, ran_at: t(3) }, { name: 'job-b', ok: false, ran_at: t(4) },
  { name: 'job-c', ok: true, ran_at: t(1) }, { name: 'job-c', ok: false, ran_at: t(2) },
  { name: 'job-d', ok: true, ran_at: t(1) },
  { name: '', ok: false, ran_at: t(1) }, { name: 'job-e', ok: false, ran_at: 'not a date' },
]
const f = R.cronFailures(rows)
eq('ids', f.map(x => x.id), ['cron_failing:job-a', 'cron_flaky:job-b'])
eq('a detail', [f[0].fails, f[0].runs, f[0].lastError], [1, 2, 'boom'])
eq('b detail', [f[1].fails, f[1].runs, f[1].lastError], [3, 4, 'x'])
eq('one recovered failure is quiet', f.some(x => x.name === 'job-c'), false)
eq('empty', R.cronFailures([]), [])

eq('desk agent cron', R.deskAgentFor({ id: 'cron_failing:x', area: 'pipeline' }), 'builder')
eq('desk agent pipeline', R.deskAgentFor({ id: 'feed_stale:reservations', area: 'pipeline' }), 'data')
eq('desk agent guests', R.deskAgentFor({ id: 'guests_awaiting_reply', area: 'guests' }), 'guests')
eq('desk agent other', R.deskAgentFor({ id: 'x', area: 'eve' }), 'eve')
eq('desk agent automation writes', [R.deskAgentFor({ id: 'aw_ops_unknown', area: 'eve' }), R.deskAreaFor({ id: 'aw_ops_unknown', area: 'eve' })], ['security', 'app'])
eq('desk area', [R.deskAreaFor({ id: 'feed_stale:x', area: 'pipeline' }), R.deskAreaFor({ id: 'a', area: 'reviews' }), R.deskAreaFor({ id: 'a', area: 'listings' }), R.deskAreaFor({ id: 'a', area: 'money' })], ['app', 'guests', 'ops', 'statements'])

eq('settings default off', R.mergeRedPing(null), { on: false, max: 8 })
eq('settings on', R.mergeRedPing({ on: true, max: 3 }), { on: true, max: 3 })
eq('settings bad max', R.mergeRedPing({ on: 'yes', max: 99 }), { on: false, max: 8 })

const opened = [
  { id: 'cron_failing:job-a', area: 'pipeline', severity: 'critical', title: 'Job failed', detail: 'd', fix: 'f' },
  { id: 'feed_stale:x', area: 'pipeline', severity: 'warn', title: 'warn only' },
  { id: 'arrivals_no_clean', area: 'ops', severity: 'critical', title: 'Arrivals with no clean' },
]
const ev = R.redPingEvents(opened, 8, 'https://example.test/system-health')
eq('critical only', ev.map(e => e.title), ['Job failed', 'Arrivals with no clean'])
eq('event shape', ev[0], { agent: 'builder', kind: 'alert', area: 'app', title: 'Job failed', detail: 'd Fix: f', link: 'https://example.test/system-health' })
eq('max', R.redPingEvents(opened, 1, null).length, 1)
eq('non-https link dropped', R.redPingEvents(opened, 8, 'javascript:alert(1)')[0].link, null)
{ const s = R.redPingEvents([{ id: 'cron_failing:j', area: 'pipeline', severity: 'critical', title: 'Job 1234 failed', detail: 'door code 5678' }], 1, null, x => x.replace(/\d{4}/g, '••••'))[0]
  ok('scrub runs on title and detail', !/\d{4}/.test(s.title + ' ' + (s.detail || ''))) }

console.log(`cron-failures: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
