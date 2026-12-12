// node lib/eve/__tests__/person-limits.test.mjs
// TEAM LIMITS (lib/eve/agent-rules.ts, Jon 2026-12-12): per-person rules on what a team member may ask
// Eve for, what they may approve, and a daily request cap. Pure — no network, no database. The one rule
// above all: someone with no entry behaves exactly as before.
const R = await import('../agent-rules.ts')
const { normalizePeople, personRuleOf, mayAsk, mayApprove, countsAsRequest, etDayStart, PERSON_ACTIONS, PERSON_GROUPS, ACTION_LIMITS, ACTION_TYPES, NEEDS_HUMAN } = R
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)

const JON = 'jon@stay-hospitality.com', ANA = 'ana@stay-hospitality.com', BOB = 'bob@stay-hospitality.com', ROB = 'roberto@stay-hospitality.com'
const base = { approvers: [JON, ROB], deskApprovals: true, people: {} }

console.log('\nnormalizePeople')
eq('nothing stored is nobody limited', normalizePeople(undefined), {})
eq('an array is not a people map', normalizePeople([1, 2]), {})
{
  const p = normalizePeople({
    ' Ana@Stay-Hospitality.com ': { ask: ['task_create', 'task_create', 'calendar_block', 'memory_rule', 'nonsense'], approve: 'none', dailyCap: '12.7', note: '  new hire  ' },
    'not-an-email': { ask: 'all' },
    [BOB]: { approve: ['guesty_write', 'banana'], dailyCap: 0 },
    [ROB]: { ask: 'all', approve: 'desk', dailyCap: 99999 },
  })
  eq('emails are lower-cased and trimmed; junk keys dropped', Object.keys(p).sort(), [ANA, BOB, ROB].sort())
  eq('ask keeps known actions once; never calendar blocks or her notebook', p[ANA].ask, ['task_create'])
  eq('approve none is kept', p[ANA].approve, 'none')
  eq('daily cap is a whole number', p[ANA].dailyCap, 12)
  eq('note is trimmed', p[ANA].note, 'new hire')
  eq('a missing ask is all', p[BOB].ask, 'all')
  eq('an approve list keeps known actions only', p[BOB].approve, ['guesty_write'])
  eq('a cap of 0 is no cap', p[BOB].dailyCap, undefined)
  eq('a cap is held at 500', p[ROB].dailyCap, 500)
}
ok('PERSON_ACTIONS never includes calendar blocks, memory or recommendations', !['calendar_block', 'memory_rule', 'recommendation'].some(a => PERSON_ACTIONS.includes(a)))
ok('every group action is a known person action', PERSON_GROUPS.every(g => g.actions.every(a => PERSON_ACTIONS.includes(a))))
ok('every person action is in exactly one group', PERSON_ACTIONS.every(a => PERSON_GROUPS.filter(g => g.actions.includes(a)).length === 1))
ok('the welded actions are the locked chips', PERSON_GROUPS.filter(g => g.locked).flatMap(g => g.actions).sort().join() === NEEDS_HUMAN.filter(a => a !== 'calendar_block').slice().sort().join())
eq('personRuleOf finds by any case', personRuleOf({ people: normalizePeople({ [ANA]: { ask: 'all' } }) }, ' ANA@stay-hospitality.com'), { ask: 'all', approve: 'desk' })
eq('personRuleOf: no entry is null', personRuleOf(base, BOB), null)
eq('personRuleOf: no people at all is null', personRuleOf({}, BOB), null)

console.log('\nmayAsk')
const S = { ...base, people: normalizePeople({ [ANA]: { ask: ['task_create', 'task_note', 'guest_reply_draft'], approve: 'desk', dailyCap: 3 }, [BOB]: { ask: 'all', approve: 'none' }, [JON]: { ask: [], approve: 'none' } }) }
for (const a of ACTION_TYPES) ok(`no entry: anyone may ask for ${a} (today's behaviour)`, mayAsk(S, a, 'carla@stay-hospitality.com').ok)
ok('no requester: unchanged', mayAsk(S, 'slack_post', null).ok && mayAsk(S, 'slack_post', '').ok)
ok('on their list: may ask', mayAsk(S, 'task_create', ANA, { askedToday: 0 }).ok)
{
  const r = mayAsk(S, 'slack_post', ANA, { askedToday: 0 })
  ok('not on their list: steps down', !r.ok)
  ok('…with a reason that starts "person limit"', /^person limit: ana may not ask for slack post/.test(r.reason), r.reason)
  ok('…and says it went to Jon', /drafted for Jon/.test(r.reason))
}
ok('a door code not on their list steps down', !mayAsk(S, 'door_code_release', ANA).ok)
ok('ask all: anything', mayAsk(S, 'guesty_write', BOB).ok)
ok('under the daily cap: may ask', mayAsk(S, 'task_create', ANA, { askedToday: 2 }).ok)
{
  const r = mayAsk(S, 'task_create', ANA, { askedToday: 3 })
  ok('at the daily cap: steps down', !r.ok && /person limit: ana has made 3 requests today \(limit 3\)/.test(r.reason), r.reason)
}
ok('over the cap, even for an allowed action', !mayAsk(S, 'task_note', ANA, { askedToday: 9 }).ok)
ok('no cap: any count is fine', mayAsk(S, 'task_create', BOB, { askedToday: 1000 }).ok)
ok('a superadmin is never limited, even with an empty list', mayAsk(S, 'slack_post', JON, { superadmin: true }).ok)
ok('the same entry without superadmin would limit', !mayAsk(S, 'slack_post', JON).ok)
ok('mixed case requester is the same person', !mayAsk(S, 'slack_post', 'ANA@stay-hospitality.com').ok)

console.log('\nmayApprove — nobody listed is the old rule')
eq('an approver', mayApprove(base, 'guesty_write', {}, ROB, false), 'approver')
eq('a superadmin', mayApprove(base, 'guesty_write', {}, 'x@y.com', true), 'approver')
eq('a team member, desk work', mayApprove(base, 'task_create', {}, ANA, false), 'desk')
eq('a team member, owner work', mayApprove(base, 'guesty_write', {}, ANA, false), null)
eq('a team member, desk approvals off', mayApprove({ ...base, deskApprovals: false }, 'task_create', {}, ANA, false), null)
eq('desk work that reads as money is the owner\'s', mayApprove(base, 'guest_reply_send', { summary: 'refund a night' }, ANA, false), null)
eq('no people key at all (old settings)', mayApprove({ approvers: [JON], deskApprovals: true }, 'task_create', {}, ANA, false), 'desk')

console.log('\nmayApprove — per person')
const P = {
  ...base,
  people: normalizePeople({
    [ANA]: { ask: 'all', approve: 'none' },
    [BOB]: { ask: 'all', approve: 'desk' },
    'carla@stay-hospitality.com': { ask: 'all', approve: ['task_create', 'guesty_write', 'calendar_block'] },
    [ROB]: { ask: 'all', approve: ['task_note', 'door_code_release'] },
    [JON]: { ask: [], approve: 'none' },
  }),
}
const CARLA = 'carla@stay-hospitality.com'
eq('none: not even desk work', mayApprove(P, 'task_create', {}, ANA, false), null)
eq('desk: desk work', mayApprove(P, 'task_note', {}, BOB, false), 'desk')
eq('desk: guest sends with no money', mayApprove(P, 'guest_reply_send', { summary: 'thanks for staying' }, BOB, false), 'desk')
eq('desk: not owner work', mayApprove(P, 'guesty_write', {}, BOB, false), null)
eq('desk: not money dressed as desk work', mayApprove(P, 'task_create', { usd: 40 }, BOB, false), null)
eq('desk: their own entry holds even with desk approvals off', mayApprove({ ...P, deskApprovals: false }, 'task_note', {}, BOB, false), 'desk')
eq('list: an action on it', mayApprove(P, 'task_create', {}, CARLA, false), 'desk')
eq('list: an action not on it', mayApprove(P, 'task_note', {}, CARLA, false), null)
eq('list: owner work on the list but NOT on the approver list', mayApprove(P, 'guesty_write', {}, CARLA, false), null)
eq('list: calendar blocks are never approvable (cap 0) — and normalize dropped it', mayApprove(P, 'calendar_block', {}, CARLA, false), null)
eq('approver with a list: owner work on it', mayApprove(P, 'door_code_release', {}, ROB, false), 'approver')
eq('approver with a list: desk work on it', mayApprove(P, 'task_note', {}, ROB, false), 'approver')
eq('approver with a list: owner work NOT on it — the list narrows them', mayApprove(P, 'guesty_write', {}, ROB, false), null)
eq('approver with a list: desk work NOT on it', mayApprove(P, 'task_create', {}, ROB, false), null)
eq('a superadmin always may, whatever their entry', mayApprove(P, 'guesty_write', {}, JON, true), 'approver')
eq('a listed person with no email shape never', mayApprove({ ...P, people: { ana: { ask: 'all', approve: 'desk' } } }, 'task_note', {}, 'ana', false), null)
ok('an approval never changes a cap', ACTION_TYPES.every(a => ACTION_LIMITS[a].cap <= 4) && ACTION_LIMITS.guesty_write.cap === 2 && ACTION_LIMITS.door_code_release.cap === 2)

console.log('\ncountsAsRequest — what the daily cap counts')
ok('a chat ask that acted', countsAsRequest({ action: 'task_create', by: 'chat', reason: 'rung 3: act' }))
ok('a chat ask that was proposed', countsAsRequest({ action: 'slack_post', by: 'chat', reason: 'proposed; asked via slack' }))
ok('a panel nudge', countsAsRequest({ action: 'slack_post', by: 'panel', reason: 'rung 3: act' }))
ok('a door code ask', countsAsRequest({ action: 'door_code_release', by: 'chat', reason: 'parked for approval; rung 2: propose' }))
ok('not a yes they gave', !countsAsRequest({ action: 'task_create', by: 'chat', reason: 'approved by ana@x.com' }))
ok('not a one-off Do it', !countsAsRequest({ action: 'task_create', by: 'chat', reason: 'one-off: ana said do it from Thinking' }))
ok('not a guest draft they sent from Slack', !countsAsRequest({ action: 'guest_reply_send', by: 'chat', reason: 'sent by ana from Slack' }))
ok('not a request the limit already stopped', !countsAsRequest({ action: 'slack_post', by: 'chat', reason: 'person limit: ana may not ask for slack post — drafted for Jon' }))
ok('not a settings change', !countsAsRequest({ action: 'memory_rule', by: 'chat', reason: 'settings changed: parameters' }))
ok('not her notebook', !countsAsRequest({ action: 'memory_rule', by: 'chat', reason: 'rung 1: draft' }))
ok('not a cron', !countsAsRequest({ action: 'slack_post', by: 'cron:slack-watch', reason: 'rung 3: act' }))
ok('not a watch', !countsAsRequest({ action: 'task_create', by: 'watch:glitch_overdue', reason: 'rung 3: act' }))

console.log('\netDayStart — the ET day the cap counts')
eq('summer: midnight EDT is 04:00Z', etDayStart(new Date('2026-07-15T18:00:00Z')), '2026-07-15T04:00:00.000Z')
eq('winter: midnight EST is 05:00Z', etDayStart(new Date('2026-12-12T18:00:00Z')), '2026-12-12T05:00:00.000Z')
eq('11:30pm ET is still that ET day', etDayStart(new Date('2026-12-13T04:30:00Z')), '2026-12-12T05:00:00.000Z')
eq('12:30am ET is the new day', etDayStart(new Date('2026-12-13T05:30:00Z')), '2026-12-13T05:00:00.000Z')
eq('the day clocks go forward (8 Mar) starts at midnight EST', etDayStart(new Date('2026-03-08T15:00:00Z')), '2026-03-08T05:00:00.000Z')
eq('the day clocks go back (1 Nov) starts at midnight EDT', etDayStart(new Date('2026-11-01T15:00:00Z')), '2026-11-01T04:00:00.000Z')

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
