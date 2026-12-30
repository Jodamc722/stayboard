// node --experimental-strip-types --no-warnings lib/__tests__/gm-todo-rules.test.mjs
// Fake names and ids only (the repo is public).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const T = await import('../gm-todo-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL ', n) } }
const eq = (n, a, b) => ok(n + ` (got ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b))
const U = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const K = n => 'desk:' + U(n)
const now = '2026-12-30T15:00:00.000Z'

// Keys
ok('desk key ok', T.isKey(K(1))); ok('card key ok', T.isKey('card:' + U(2))); ok('bad source refused', !T.isKey('mail:' + U(3))); ok('bad id refused', !T.isKey('desk:123'))

// Jon's changes lock the field
{
  const m = T.emptyMeta(K(1))
  const r = T.applyJonMeta(m, { section: 'today', area: 'Money' }, 'Jon', now)
  ok('section + area ok', r.ok)
  eq('both locked', r.next.set_by_jon, ['section', 'area'])
  eq('two changes', r.changes.map(c => c.field), ['section', 'area'])
  const back = T.applyJonMeta(r.next, { section: null }, 'Jon', now)
  eq('clearing a section unlocks it', back.next.set_by_jon, ['area'])
  eq('old is not a place', T.applyJonMeta(m, { section: 'old' }).ok, false)
  eq('unknown area refused', T.applyJonMeta(m, { area: 'Spaceships' }).ok, false)
  eq('rank is not the page\u2019s', T.applyJonMeta(m, { rank: 1 }).ok, false)
  eq('set_by_jon is not the page\u2019s', T.applyJonMeta(m, { set_by_jon: [] }).ok, false)
  eq('comments cannot be replaced', T.applyJonMeta(m, { comments: [] }).ok, false)
  eq('nothing changed', T.applyJonMeta({ ...r.next }, { section: 'today' }).ok, false)
  const rp = T.applyJonMeta(m, { repeat: 'weekly' })
  ok('repeat locks', rp.ok && rp.next.set_by_jon.includes('repeat'))
  eq('never clears the repeat', T.applyJonMeta(rp.next, { repeat: 'never' }).next.repeat, null)
}

// Subtasks
{
  const r = T.cleanSubtasks([{ t: '  Ask about   the pump ' }, { t: '' }, { t: 'Check the gate', done: true }], [], now)
  ok('subtasks ok', r.ok)
  eq('blank dropped, spaces tidied', r.list.map(s => s.t), ['Ask about the pump', 'Check the gate'])
  eq('ticked gets a time', [r.list[0].at, r.list[1].at], [null, now])
  const again = T.cleanSubtasks([{ id: r.list[1].id, t: 'Check the gate', done: true }], r.list, '2026-12-31T00:00:00.000Z')
  eq('known id kept, first tick time kept', [again.list[0].id, again.list[0].at], [r.list[1].id, now])
  eq('too many refused', T.cleanSubtasks(Array.from({ length: 41 }, (_, i) => ({ t: 'x' + i }))).ok, false)
  eq('line', T.subtaskLine(r.list), '1 of 2')
  eq('fresh copies are unticked with new ids', T.freshSubtasks(r.list).map(s => [s.t, s.done, s.id !== r.list[0].id && s.id !== r.list[1].id]), [['Ask about the pump', false, true], ['Check the gate', false, true]])
}

// Comments only add
{
  const m = T.emptyMeta(K(2))
  const r = T.applyJonMeta(m, { comment: 'Called Sam Fake, no answer' }, 'Jon', now)
  eq('one comment', r.next.comments.map(c => [c.by, c.t]), [['Jon', 'Called Sam Fake, no answer']])
  eq('empty refused', T.applyJonMeta(m, { comment: '   ' }).ok, false)
}

// Undo
{
  const m = { ...T.emptyMeta(K(3)), updated_at: now }
  const r = T.applyJonMeta(m, { section: 'later' })
  const u = T.undoMeta(r.next, r.changes)
  ok('undo ok', u.ok); eq('back to none', u.next.section, null)
  const moved = T.applyJonMeta(r.next, { section: 'today' }).next
  eq('undo refused when it moved again', T.undoMeta(moved, r.changes).ok, false)
}

// Locking source fields
{
  const m = T.emptyMeta(K(4))
  eq('due and owner lock', T.lockFields(m, ['due', 'owner', 'nonsense']).set_by_jon, ['due', 'owner'])
  ok('nothing new = same object', T.lockFields(T.lockFields(m, ['due']), ['due']).set_by_jon.length === 1)
}

// Placing rows
{
  const row = (n, section, o = {}) => ({ key: K(n), source: 'desk', id: U(n), title: 'Row ' + n, why: '', area: 'Email', owner: 'jon', ownerName: 'Jon', due: null, section, overdue: false, waitingOn: '', waitKind: '', main: null, more: [], draft: null, link: null, also: [], updated_at: now, ...o })
  const metas = new Map([
    [K(2), { ...T.emptyMeta(K(2)), section: 'urgent', set_by_jon: ['section'] }],
    [K(3), { ...T.emptyMeta(K(3)), rank: 1, rank_reason: 'Guest in house' }],
    [K(5), { ...T.emptyMeta(K(5)), section: 'today', area: 'Money' }],
  ])
  const out = T.placeTodo([row(1, 'today'), row(2, 'week'), row(3, 'today'), row(4, 'old'), row(5, 'old')], metas)
  eq('order: Jon moved 2 to Urgent, ranked 3 above 1, 5 out of the old fold', out.map(i => [i.key.slice(-1), i.section]), [['2', 'urgent'], ['3', 'today'], ['1', 'today'], ['5', 'today'], ['4', 'old']])
  eq('auto section kept', out[0].autoSection, 'week')
  eq('area laid on', out.find(i => i.key === K(5)).area, 'Money')
  eq('reason carried', out.find(i => i.key === K(3)).rankReason, 'Guest in house')
  const g = T.placeTodo([row(6, 'today', { kids: [row(7, 'today')] })], new Map([[K(6), { ...T.emptyMeta(K(6)), section: 'later' }]]))
  eq('group rows keep the board place', g[0].section, 'today')
}

// Repeats and new tasks
{
  eq('daily', T.nextRepeat('daily', '2026-12-30', '2026-12-30'), '2026-12-31')
  eq('weekly from a future due', T.nextRepeat('weekly', '2027-01-04', '2026-12-30'), '2027-01-11')
  eq('overdue counts from today', T.nextRepeat('weekly', '2026-12-01', '2026-12-30'), '2027-01-06')
  eq('weekdays skips the weekend (Fri -> Mon)', T.nextRepeat('weekdays', '2027-01-01', '2026-12-30'), '2027-01-04')
  eq('monthly keeps the day', T.nextRepeat('monthly', '2027-01-15', '2026-12-30'), '2027-02-15')
  eq('monthly short month', T.nextRepeat('monthly', '2027-01-31', '2026-12-30'), '2027-02-28')
  eq('monthly over the year', T.nextRepeat('monthly', '2026-12-30', '2026-12-30'), '2027-01-30')
  eq('due by section', ['urgent', 'today', 'week', 'later', 'waiting'].map(s => T.dueForSection(s, '2026-12-30')), ['2026-12-30', '2026-12-30', null, null, null])
  eq('title tidy', T.cleanTitle('  Call   the  pool guy \n'), 'Call the pool guy')
}

// Eve (piece B)
{
  const rows = [{ key: K(1), section: 'today', due: '2026-12-30', title: 'Refund for | Pat Fake\nstay' }, { key: K(2), section: 'week', due: null, title: 'Pool pump' }]
  eq('input is title, section, due only, one line each', T.eveInput(rows), K(1) + ' | today | 2026-12-30 | Refund for Pat Fake stay\n' + K(2) + ' | week | - | Pool pump')
  ok('hash changes with the list', T.eveHash('a') !== T.eveHash('b') && T.eveHash('a') === T.eveHash('a'))
  const allowed = new Set([K(1), K(2)])
  const picks = T.readEve('Here: [{"key":"' + K(2) + '","reason":"Guest safety, pump down"},{"key":"desk:nope"},{"key":"' + K(2) + '"},{"key":"' + K(1) + '","reason":"Refund of $1,200 waiting"}]', allowed)
  eq('only given keys, once, ranked in order', picks.map(p => [p.key.slice(-1), p.rank]), [['2', 1], ['1', 2]])
  eq('dollar amounts stripped from reasons', picks[1].reason, 'Refund of waiting')
  eq('garbage gives nothing', T.readEve('no json', allowed), [])
  const m = T.emptyMeta(K(1))
  const a = T.applyEve(m, picks[0], now)
  ok('rank written', a.ok && a.next.rank === 1 && a.next.ranked_at === now)
  eq('only rank fields change', a.changes.map(c => c.field), ['rank', 'rank_reason'])
  eq('section untouched', a.next.section, null)
  eq('Jon order wins', T.applyEve({ ...m, set_by_jon: ['order'] }, picks[0], now).ok, false)
  eq('left out loses rank', T.applyEve({ ...m, rank: 3, rank_reason: 'x' }, null, now).next.rank, null)
  eq('no change refused', T.applyEve(m, null, now).ok, false)
  const u = T.undoMeta(a.next, a.changes)
  ok('Eve change can be undone', u.ok && u.next.rank === null && u.next.rank_reason === '')
  const top = T.eveTop([{ key: 'a', rank: 3, section: 'today' }, { key: 'b', rank: 1, section: 'waiting' }, { key: 'c', rank: 2, section: 'urgent' }, { key: 'd', rank: null, section: 'today' }, { key: 'e', rank: 1, section: 'today', kids: [1] }])
  eq('top: ranked, not waiting, no groups, best first', top.map(x => x.key), ['c', 'a'])
}

// Eve never reads private or hand-marked legal rows (Vic, PR 665; PR 640 rule: fail closed)
{
  const D = await import('../gm-desk-rules.ts')
  const rows = [
    { key: K(1), source: 'desk', id: U(1), also: [] },
    { key: K(2), source: 'desk', id: U(2), also: [] },                                   // hand-marked legal
    { key: 'card:' + U(3), source: 'card', id: U(3), also: [{ source: 'desk', id: U(4) }] }, // joined to a private desk row
    { key: 'card:' + U(5), source: 'card', id: U(5), also: [{ source: 'desk', id: U(2) }] }, // joined to the legal row
  ]
  eq('only the clean row is left', T.eveEligible(rows, new Set([U(4)]), new Set([U(2)])).map(r => r.key), [K(1)])
  const legal = await D.readLegalIds(async () => ({ data: [{ value: JSON.stringify([U(2).toUpperCase()]) }], error: null }))
  ok('legal list read', legal && legal.has(U(2)))
  eq('upper-case id still dropped', T.eveEligible(rows.slice(0, 2), new Set(), legal).map(r => r.key), [K(1)])
  eq('a throwing read is null (Eve stops)', await D.readLegalIds(() => { throw new Error('down') }), null)
  eq('a read error is null', await D.readLegalIds(async () => ({ data: null, error: { message: 'x' } })), null)
}

// Jon's ordering rules on top of the model (GM desk 12-30, first live run)
{
  const today = '2026-12-30'
  const R = (n, title, due = null, section = 'today') => ({ key: K(n), section, due, title })
  const rows = [
    R(1, 'Fake Streaming subscription renews soon'),
    R(2, 'Card receipt from Fake Store'),
    R(3, 'Approve the Fake Tower budget', '2026-12-30'),
    R(4, 'County tax filing for Fake LLC', '2026-12-31'),
    R(5, 'Guest in unit 402 reports a ceiling leak', null, 'urgent'),
    R(6, 'Unit 402: send the plumber invoice'),
    R(7, 'Close-out for Fake Bay 2201', '2026-12-31'),
    R(8, 'Fake Bay 2201 keys and codes handoff'),
    R(9, 'Unit 1 hot water: guest has none', null, 'today'),
    R(10, 'Reply to Sam Fake about the parking spot'),
    R(11, 'Old note', '2026-12-01', 'old'),
  ]
  // The model's (bad) order: small money first, hazards low, one subject spread out.
  const picks = [1, 2, 10, 6, 5, 8, 3].map((n, i) => ({ key: K(n), rank: i + 1, reason: n === 10 ? 'The manager is waiting.' : 'Because.' }))
  const out = T.eveOrder(picks, rows, today)
  const order = out.map(p => Number(p.key.slice(-2)))
  eq('hazards first, then deadlines, small money last', order, [5, 6, 9, 3, 4, 7, 8, 10, 1, 2])
  ok('the second 402 row sits right under the first', order.indexOf(6) === order.indexOf(5) + 1)
  ok('the 2201 rows are together', order.indexOf(8) === order.indexOf(7) + 1)
  ok('old fold never ranked', !order.includes(11))
  eq('a role the row does not name is dropped', out.find(p => p.key === K(10)).reason, '')
  eq('a row Eve left out gets a plain reason', out.find(p => p.key === K(4)).reason, 'Due tomorrow.')
  eq('hazard reason', out.find(p => p.key === K(9)).reason, 'Guest safety: a guest is in the unit with this problem.')
  eq('subject of a deal number', T.subjectOf('Close-out for Fake Bay 2201'), '2201')
  eq('years and amounts are not subjects', T.subjectOf('Pay $450 by 2026 for unit 12'), '')
  ok('small money', T.isSmallMoney('Your subscription renewal') && !T.isSmallMoney('Approve the refund for a guest'))
  ok('hazard unless the unit is empty or it waits for checkout', T.isGuestHazard('Unit 1 hot water: plumber due') && !T.isGuestHazard('Replace hot water heater after checkout'))
eq('no subject from an amount', T.subjectOf('Confirm Fake at $2,100/mo'), '')
eq('no subject from an invoice number', T.subjectOf('Invoice #4975 ready'), '')
  // Top list shows each subject once
  const items = out.map(p => ({ key: p.key, rank: p.rank, section: 'today', title: rows.find(r => r.key === p.key).title }))
  eq('top 5, one per subject', T.eveTop(items).map(x => Number(x.key.slice(-2))), [5, 9, 3, 4, 7])
}

console.log(`gm-todo-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
