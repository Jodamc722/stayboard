// Jon's quiet plan (lib/jon-digest-rules.ts) and the agent post rules (spLint, slack_post in lib/agent-ops-rules.ts).
const D = await import('../jon-digest-rules.ts')
const R = await import('../agent-ops-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }

// DM slots
ok(D.dmSlotFor(9 * 60) === 780, '9 AM → 1 PM')
ok(D.dmSlotFor(13 * 60) === 1020, '1 PM → 5 PM')
ok(D.dmSlotFor(17 * 60 + 30) === 1020, 'after 5 PM → 5 PM (sent next flush)')

// now-urgent turns
ok(D.nowUrgent({ trigger: 'turn', started: false, arrivalMin: 16 * 60, nowMin: 13 * 60 + 30 }) === true, 'guest in 2.5 h, not started → now')
ok(D.nowUrgent({ trigger: 'turn', started: false, arrivalMin: 16 * 60, nowMin: 12 * 60 }) === false, 'guest in 4 h → digest')
ok(D.nowUrgent({ trigger: 'turn', started: true, arrivalMin: 15 * 60, nowMin: 14 * 60 }) === false, 'started → digest')
ok(D.nowUrgent({ trigger: 'turn', started: false, arrivalMin: null, nowMin: 14 * 60 }) === false, 'unknown arrival → digest')
ok(D.nowUrgent({ trigger: 'long', started: false, arrivalMin: 14 * 60, nowMin: 14 * 60 }) === false, 'only turns')
ok(D.nowUrgent({ trigger: 'turn', started: false, arrivalMin: 13 * 60, nowMin: 14 * 60 }) === true, 'arrival passed → now')

// pick + text
const rows = [
  { key: 'a', source: 'hk_kpi', rank: 10, line: 'A long', at: '1' },
  { key: 'a', source: 'hk_kpi', rank: 2, line: 'A worse', at: '2' },
  { key: 'b', source: 'saver_inactivity', rank: 40, line: 'B idle', at: '1' },
  ...Array.from({ length: 6 }, (_, i) => ({ key: 'x' + i, source: 'hk_kpi', rank: 20 + i, line: 'X' + i, at: '1' })),
]
const p = D.pickLines(rows)
ok(p.lines.length === 5 && p.more === 3, 'max 5 lines, rest counted: ' + p.lines.length + '/' + p.more)
ok(p.lines[0].line === 'A worse', 'worst first, one line per key')
const t = D.digestText({ slotMin: 780, lines: p.lines, more: p.more, boardUrl: 'https://x/command' })
ok(/^\*1 PM check-in · 8 items, worst first\*/.test(t), 'header: ' + t.split('\n')[0])
ok(t.split('\n').length === 7 && /\+3 more on the board/.test(t), 'lines + more')
ok(D.digestText({ slotMin: 1020, lines: [p.lines[0]], more: 0 }).startsWith('*5 PM check-in · 1 item,'), '5 PM, singular')

// mail routing
const S = D.bundleSettingsFrom(null, 'jon@x.com')
const R1 = D.mailRoute({ source: 'ops-brief', subject: 'Ops morning · Mon', to: ['jon@x.com'], cc: ['k@x.com'], s: S })
ok(R1.kind === 'split' && R1.slot === 'morning' && R1.to.length === 0 && R1.cc[0] === 'k@x.com', 'ops brief: Jon held, cc kept')
const R2 = D.mailRoute({ source: 'booking-audit', subject: 'Booking audit', to: ['b@x.com', 'JON@x.com'], cc: [], s: S })
ok(R2.kind === 'split' && R2.slot === null && R2.to.join() === 'b@x.com', 'booking audit: Jon dropped')
ok(D.mailRoute({ source: 'eod-recap', subject: '⚠️ End-of-day recap did not send', to: ['jon@x.com'], cc: [], s: S }).kind === 'send', 'warning goes now')
ok(D.mailRoute({ source: 'ops-brief', subject: '[TEST] GM', to: ['jon@x.com'], cc: [], s: S }).kind === 'send', 'test goes now')
ok(D.mailRoute({ source: 'owner-onboarding', subject: 'Welcome email to approve', to: ['jon@x.com'], cc: [], s: S }).kind === 'send', 'event emails unchanged')
ok(D.mailRoute({ source: 'eod-recap', subject: 'EOD', to: ['k@x.com'], cc: [], s: S }).kind === 'send', 'Jon not on it → as is')
ok(D.mailRoute({ source: 'eod-recap', subject: 'EOD', to: ['jon@x.com'], cc: [], s: D.bundleSettingsFrom({ on: false }, 'jon@x.com') }).kind === 'send', 'off switch')
ok(D.mailRoute({ source: 'jon-bundle', subject: 'Morning', to: ['jon@x.com'], cc: [], s: S }).kind === 'send', 'the bundle itself is never re-bundled')
ok(D.bundleSettingsFrom({ dropJon: false }, 'j@x.com').dropJon.length === 0, 'dropJon off')

const b = D.bundleMail({ slot: 'morning', dayLabel: 'Mon, Dec 14', parts: [
  { source: 'projects-today', subject: 'Projects today: 12 overdue', html: '<html><body><p>P</p></body></html>' },
  { source: 'ops-brief', subject: 'GM morning · Mon · 1 to decide', html: '<!doctype html><html><body style="x"><p>G</p></body></html>' },
] })
ok(b.subject === 'Morning · Mon, Dec 14 · GM morning + Projects today', 'subject: ' + b.subject)
ok(b.html.indexOf('<p>G</p>') < b.html.indexOf('<p>P</p>') && (b.html.match(/<body/g) || []).length === 1, 'ordered, one body')
ok(D.projectsSig([{ project_id: 'p', task_id: 't', type: 'overdue', title: 'A' }, { project_id: 'q', task_id: null, type: 'due_soon', title: 'B' }]) === D.projectsSig([{ project_id: 'q', task_id: null, type: 'due_soon', title: 'B' }, { project_id: 'p', task_id: 't', type: 'overdue', title: 'A' }]), 'sig ignores order')
ok(D.projectsSig([{ project_id: 'p', task_id: 't', type: 'overdue', title: 'A' }]) !== D.projectsSig([{ project_id: 'p', task_id: 't', type: 'overdue', title: 'B' }]), 'sig changes')

// tiers + nudges
const T = (o) => D.tierOf({ urgent: false, dueDay: null, today: '2026-12-14', kind: 'problem', firstSeenDay: '2026-12-14', ...o })
ok(T({ urgent: true }) === 'now', 'urgent → now')
ok(T({ dueDay: '2026-12-14' }) === 'today', 'due today → today')
ok(T({ dueDay: '2026-12-15' }) === 'week', 'due tomorrow → week (the 17W refund case)')
ok(T({}) === 'week', 'no due → week')
ok(T({ kind: 'guest_ask' }) === 'today', 'guest ask raised today → today')
const H = 3600000, base = Date.parse('2026-12-14T15:00:00Z')
const N = (o) => D.nudgeDue({ tier: 'now', nudgeCount: 0, firstSeenMs: base, lastNudgeMs: null, nowMs: base, nowEtMin: 600, firstSeenEtMin: 600, firstSeenToday: true, ...o })
ok(!N({ nowMs: base + 29 * 60000 }).due, 'now: not before 30 min')
ok(N({ nowMs: base + 30 * 60000 }).to === 'owner', 'now: owner at 30 min')
ok(N({ nudgeCount: 1, lastNudgeMs: base + 30 * 60000, nowMs: base + 60 * 60000 }).to === 'supervisor', 'now: supervisor 30 min later')
ok(!N({ nudgeCount: 2, lastNudgeMs: base, nowMs: base + 5 * H }).due, 'now: then stop')
ok(!N({ tier: 'today', nowEtMin: 13 * 60 + 59 }).due, 'today: not before 2 PM')
ok(N({ tier: 'today', nowEtMin: 14 * 60 }).to === 'owner', 'today: 2 PM')
ok(!N({ tier: 'today', nowEtMin: 15 * 60, firstSeenEtMin: 14 * 60 + 30 }).due, 'today: raised after 2 PM → recap, no nudge')
ok(N({ tier: 'today', nowEtMin: 14 * 60 + 10, firstSeenEtMin: 18 * 60, firstSeenToday: false }).due, 'today: raised yesterday, due today → 2 PM')
ok(!N({ tier: 'today', nudgeCount: 1, nowEtMin: 16 * 60 }).due, 'today: once')
ok(!N({ tier: 'week', nowMs: base + 48 * H, nowEtMin: 15 * 60 }).due, 'week: never')

// agent posts
const L = (t) => R.spLint(t)
ok(L("Jon's AI assistant (Gus, maintenance): Eden 2201 AC fixed.").ok, 'plain post ok')
ok(L("Jon's AI assistant (Gus, maintenance): fixed. <@U0BR6RFTX8R>").text === "Jon's AI assistant (Gus, maintenance): fixed.", 'translator tag taken out')
ok(L("Jon's AI assistant (Gus, maintenance): x").agent === 'Gus, maintenance', 'agent read from opener')
ok(!L('Eden 2201 AC fixed.').ok, 'opener required')
ok(!L("Jon's AI assistant (Gus, maintenance): <!channel> look").ok, 'no @channel')
ok(!L("Jon's AI assistant (Gus, maintenance): <@UAAAAAAA1> <@UAAAAAAA2> <@UAAAAAAA3>").ok, '3 tags refused')
ok(L("Jon's AI assistant (Gus, maintenance): <@UAAAAAAA1> <@UAAAAAAA2> <@U04G9B24ECT>").ok, 'Jon does not count')
const list = (n) => "Jon's AI assistant (Bree, team briefs):\n" + Array.from({ length: n }, (_, i) => `${i + 1}. item ${i}`).join('\n')
ok(L(list(10)).ok, '5 items in two languages ok')
ok(!L(list(11)).ok, 'more than 5 items refused')
ok(!L("Jon's AI assistant (Gus, maintenance): " + 'x'.repeat(3600)).ok, 'too long')
const c = R.cleanArgs('slack_post', { channel: 'C0123456789', text: "Jon's AI assistant (Gus, maintenance): hi", thread_ts: '1797028512.722849' })
ok(c.ok && c.args.threadTs === '1797028512.722849' && c.args.agent === 'Gus, maintenance', 'cleanArgs slack_post')
ok(!R.cleanArgs('slack_post', { channel: 'D0123456789', text: "Jon's AI assistant (Gus, x): hi" }).ok, 'no DMs')
ok(!R.cleanArgs('slack_post', { channel: 'C0123456789', text: "Jon's AI assistant (Gus, x): hi", thread_ts: 'abc' }).ok, 'bad thread ts')
const may = R.mayRun({ id: 1, op: 'slack_post', args: {}, dry: false, approved_by: '', approval_ref: '', status: 'queued' }, 0, (w) => w === 'jon@x.com', { slack_post: { by: 'jon@x.com', ref: 'cmsg_ABCDEFGHIJKL' } })
ok(may.run && may.standing && may.standing.ref === 'cmsg_ABCDEFGHIJKL', 'slack_post runs on the standing yes')
ok(!R.mayRun({ id: 1, op: 'slack_post', args: {}, dry: false, approved_by: '', approval_ref: '', status: 'queued' }, 0, (w) => w === 'jon@x.com', {}).run, 'no standing yes → blocked')

// Vic 12-14: where and when a standing-yes post may go
ok(R.spWhereRefusal({ id: 'C0123456789', name: 'vr-gm' }, false) !== null, 'never #vr-gm, even with Jon\'s yes')
ok(R.spWhereRefusal({ id: 'C0123456789', name: 'x', is_ext_shared: true }, true) !== null, 'shared refused on standing')
ok(R.spWhereRefusal({ id: 'C0123456789', name: 'x', is_ext_shared: true }, false) === null, 'shared ok with Jon\'s own yes')
ok(R.spWhereRefusal({ id: 'C01MURXK2QL', name: 'everybody' }, true) !== null, '#everybody refused on standing')
ok(R.spWhereRefusal({ id: 'C04JB4FG6JD', name: 'renamed' }, false) !== null, '#vr-gm by id too')
ok(R.spWhereRefusal({ id: 'C0123456789', name: 'vr-ops' }, true) === null, 'normal channel ok')
ok(R.spQuietRefusal(21, null, false, true) !== null, '9 PM top-level refused')
ok(R.spQuietRefusal(6, null, false, true) !== null, '6 AM top-level refused')
ok(R.spQuietRefusal(21, '1797028512.722849', false, true) === null, 'thread reply ok at night')
ok(R.spQuietRefusal(21, null, true, true) === null, 'now:true ok at night')
ok(R.spQuietRefusal(10, null, false, true) === null, 'daytime ok')
ok(R.cleanArgs('slack_post', { channel: 'C0123456789', text: "Jon's AI assistant (Gus, x): hi", now: true }).args.now === true, 'now flag')

// slack_update / slack_delete / slack_join standing (Jon 12-14: one current version)
const T1 = '1797000000.000100'
ok(R.cleanArgs('slack_delete', { channel: 'C0123456789', ts: T1 }).ok, 'delete args')
ok(!R.cleanArgs('slack_delete', { channel: 'D0123456789', ts: T1 }).ok, 'no DM deletes')
ok(!R.cleanArgs('slack_delete', { channel: 'C0123456789', ts: 'x' }).ok, 'bad ts')
const up = R.cleanArgs('slack_update', { channel: 'C0123456789', ts: T1, text: "Jon's AI assistant (Carmen, customer service): FINAL <@U0BR6RFTX8R>" })
ok(up.ok && up.args.agent === 'Carmen, customer service' && !/U0BR6RFTX8R/.test(up.args.text), 'update args linted')
ok(!R.cleanArgs('slack_update', { channel: 'C0123456789', ts: T1, text: 'no opener' }).ok, 'update needs opener')
ok(R.isBotOwn({ user: 'UBOT', bot_id: 'B1' }, { userId: 'UBOT', botId: 'B1' }), 'bot own')
ok(!R.isBotOwn({ user: 'U04G9B24ECT' }, { userId: 'UBOT', botId: 'B1' }), 'a person post is not the bot one')
ok(!R.isBotOwn(null, { userId: 'UBOT' }), 'missing message')
for (const op of ['slack_update', 'slack_delete', 'slack_join']) ok(R.mayRun({ id: 1, op, args: {}, dry: false, approved_by: '', approval_ref: '', status: 'queued' }, 0, (w) => w === 'jon@x.com', { [op]: { by: 'jon@x.com', ref: 'cmsg_ABCDEFGHIJKL' } }).run, op + ' on standing yes')
// Vic 12-14: standing edit/delete only on a slack_post row, by the same agent; never delete a message with replies
ok(R.spOwnRefusal(null, 'Carmen'), 'not from slack_post: refused')
ok(R.spOwnRefusal({ agent: 'Carmen' }, 'Adam'), 'another agent: refused')
ok(R.spOwnRefusal({ agent: 'Carmen' }, null), 'no agent named: refused')
ok(R.spOwnRefusal({ agent: '' }, 'Carmen'), 'original with no agent: refused')
ok(R.spOwnRefusal({ agent: 'Carmen' }, 'carmen') === null, 'same agent (any case): allowed')
ok(R.spDeleteRepliesRefusal({ reply_count: 2 }), 'replies: no delete')
ok(R.spDeleteRepliesRefusal({ reply_count: 0 }) === null && R.spDeleteRepliesRefusal({}) === null, 'no replies: delete ok')
const del = R.cleanArgs('slack_delete', { channel: 'C0123456789', ts: T1, agent: 'Carmen' })
ok(del.ok && del.args.agent === 'Carmen', 'delete carries agent')

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
