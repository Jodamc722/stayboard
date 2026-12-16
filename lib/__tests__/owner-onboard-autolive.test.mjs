// node lib/__tests__/owner-onboard-autolive.test.mjs
// Live two weeks = onboarded (Jon, 2026-12-16), lib/owner-onboard-autolive. Also checks that a record it closes out
// gets no owner email: the reminder rules turn off and the onboarding-call booking email is not owed.
import { readFileSync } from 'node:fs'
import { autoLiveSteps, daysFrom, autoLiveNote, AUTO_LIVE_DAYS } from '../owner-onboard-autolive.ts'
import { remindState } from '../owner-onboard-remind.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }

const KEYS = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live']
const steps = (done = []) => KEYS.map(k => ({ key: k, status: done.includes(k) ? 'done' : k === 'details' ? 'doing' : 'todo', date: done.includes(k) ? '2026-11-20' : '', note: done.includes(k) ? 'by hand' : '' }))
const stage = s => { const x = s.find(y => y.status !== 'done'); return x ? x.key : 'live!' }
const today = '2026-12-16'

// dates
ok('daysFrom', daysFrom('2026-12-02', today) === 14 && daysFrom('2026-12-03', today) === 13 && daysFrom('2026-11-30', '2026-12-01') === 1)
ok('daysFrom bad input', Number.isNaN(daysFrom('', today)) && Number.isNaN(daysFrom('2026-12-02T10:00', today)))
ok('two weeks', AUTO_LIVE_DAYS === 14)

// not yet two weeks, or no stay at all: the same array back
{ const s = steps(['details'])
  for (const [n, d] of [['13 days', '2026-12-03'], ['today', today], ['future', '2026-12-20'], ['none', ''], ['garbage', 'soon']]) {
    const r = autoLiveSteps(s, d, today); ok('unchanged: ' + n, r.steps === s && r.changed.length === 0, r) } }

// exactly 14 days: everything but the paperwork, dated today, noted
{ const s = steps(['details', 'supplies'])
  const r = autoLiveSteps(s, '2026-12-02', today)
  ok('14 days: changed the open steps but paperwork', JSON.stringify(r.changed) === JSON.stringify(['photos', 'listing', 'guesty', 'call', 'live']), r.changed)
  ok('paperwork untouched', JSON.stringify(r.steps.find(x => x.key === 'paperwork')) === JSON.stringify(s.find(x => x.key === 'paperwork')))
  ok('changed steps: done, today, note', r.changed.every(k => { const x = r.steps.find(y => y.key === k); return x.status === 'done' && x.date === today && x.note === 'Auto: live since 2026-12-02, 2+ weeks' }))
  ok('already-done steps keep their date and note', ['details', 'supplies'].every(k => { const x = r.steps.find(y => y.key === k); return x.date === '2026-11-20' && x.note === 'by hand' }))
  ok('input not mutated', s.find(x => x.key === 'call').status === 'todo')
  ok('stage reads Payouts and tax (paperwork) when the W-9/ACH is still open', stage(r.steps) === 'paperwork')
  ok('order kept', r.steps.map(x => x.key).join() === KEYS.join()) }

// a call booked (doing) still closes, as Jon said ("even if call not booked or marked done")
{ const s = steps(['details']); s.find(x => x.key === 'call').status = 'doing'
  const r = autoLiveSteps(s, '2026-10-01', today)
  ok('call in progress → done', r.steps.find(x => x.key === 'call').status === 'done' && r.changed.includes('call')) }

// paperwork already done: the whole thing reads Live
{ const r = autoLiveSteps(steps(['paperwork']), '2026-11-01', today)
  ok('paperwork done → Live', stage(r.steps) === 'live!' && !r.changed.includes('paperwork')) }

// only paperwork open (Ricardo Heraclio's case): nothing to do, same array
{ const s = steps(KEYS.filter(k => k !== 'paperwork'))
  const r = autoLiveSteps(s, '2026-09-01', today)
  ok('only paperwork open → unchanged', r.steps === s && r.changed.length === 0) }

// a full timestamp as the first check-in is read as its date
ok('timestamp first check-in', autoLiveSteps(steps(), '2026-12-01T16:00:00Z', today).changed.length === 7)
ok('note text', autoLiveNote('2026-12-01') === 'Auto: live since 2026-12-01, 2+ weeks')

// NO EMAILS. A record the rule closed out, with the intro call owed and the paperwork reminder due before the change:
{ const D = 86_400_000, now = Date.parse('2026-12-16T15:00:00Z')
  const rec = (s) => ({ code: 'abc', custom: { ownerName: 'Maria', ownerEmail: 'maria@example.com', askHome: true, askSupplies: true, askPayout: true, gm: {}, sales: {} },
    attach: {}, home: null, marks: {}, steps: s, intro: { at: '2026-12-14T15:00:00Z' }, introCall: null, call: { at: '' },
    auth: { tokens: [], sent: [], ver: 1, invitedAt: new Date(now - 30 * D).toISOString(), activatedAt: new Date(now - 20 * D).toISOString(), lastSeenAt: new Date(now - 20 * D).toISOString(), pass: { salt: 's', hash: 'h' } } })
  const before = remindState(rec(steps(['details'])), now, { introCallOn: true })
  ok('before: an owner email was due (the daily intro-call one)', before.on && before.plans.some(p => p.due), before)
  const after = remindState(rec(autoLiveSteps(steps(['details']), '2026-12-01', today).steps), now, { introCallOn: true })
  // Jon, 2026-12-16: "Keep those [W-9 and ACH reminders] going, but you can still mark it live"
  ok('after: only the W-9 / bank-details reminder, no intro-call or set-up email', after.plans.length === 1 && after.plans[0].kind === 'paperwork', after)
  const paid = { ...rec(autoLiveSteps(steps(['details', 'paperwork']), '2026-12-01', today).steps), payout: { x: 1 } }
  const after2 = remindState(paid, now, { introCallOn: true })
  ok('after, paperwork done too: reminders off, nothing planned, no escalation', !after2.on && after2.plans.length === 0 && after2.escalate.length === 0, after2) }

// the onboarding-call booking email is not owed once the call step is done (callInviteDue, lib/owner-onboard.ts; that
// file is not loadable in plain node, so its rule is read from the source)
{ const src = readFileSync(new URL('../owner-onboard.ts', import.meta.url), 'utf8')
  const line = src.split('\n').find(l => l.startsWith('export const callInviteDue')) || ''
  ok('callInviteDue checks the call step is not done', line.includes("s.key === 'call')?.status !== 'done'"), line) }

// the pass itself never reaches an email sender
{ const src = readFileSync(new URL('../owner-onboard-autolive-run.ts', import.meta.url), 'utf8')
  const imports = src.split('\n').filter(l => l.startsWith('import')).join('\n')
  ok('auto-live run imports no mail, invite, reminder or notify code', !/mail|callinvite|remind|notify|auth/i.test(imports), imports)
  ok('auto-live run saves through saveRecord (rebuilds oo_index)', /saveRecord\(r, 'auto-live'\)/.test(src)) }

console.log(`owner-onboard-autolive: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
