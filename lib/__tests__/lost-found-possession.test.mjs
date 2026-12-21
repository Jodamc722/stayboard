// node --experimental-strip-types lib/__tests__/lost-found-possession.test.mjs
// IN OUR HANDS BEFORE THE GUEST PAYS (Jon 2026-12-17), the step chips and the Monday/Tuesday brief line.
const R = await import('../lost-found-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const base = { item: 'Sunglasses', status: 'held', found_date: '2026-12-10', history: [{ at: '2026-12-10T14:00:00Z', who: 'Slack', what: 'logged', note: 'Found' }] }
eq('new item is not in hand', R.inHandAt(base), null)
eq('new item: pay blocked', !!R.payBlockedReason(base), true)
eq('new item step = found', R.stepOf(base), 'found')

const held = { ...base, history: [...base.history, { at: '2026-12-11T15:00:00Z', who: 'ana@x.com', what: 'in hand', note: 'Office shelf B' }] }
eq('in hand read back', R.inHandAt(held), { at: '2026-12-11T15:00:00Z', who: 'ana@x.com', where: 'Office shelf B' })
eq('in hand: pay open', R.payBlockedReason(held), null)
eq('in hand step', R.stepOf(held), 'in_hand')

const bot = { ...base, history: [...base.history, { at: '2026-12-11T15:00:00Z', who: 'Lighthouse', what: 'in hand', note: '' }] }
eq('the system can never say we have it', R.inHandAt(bot), null)

const undone = { ...held, history: [...held.history, { at: '2026-12-11T16:00:00Z', who: 'ana@x.com', what: 'not in hand', note: 'wrong item' }] }
eq('not in hand clears it', R.inHandAt(undone), null)
const again = { ...undone, history: [...undone.history, { at: '2026-12-12T16:00:00Z', who: 'bo@x.com', what: 'in hand', note: '' }] }
eq('in hand again after a clear', R.inHandAt(again)?.who, 'bo@x.com')

eq('asked before the rule keeps going', R.payBlockedReason({ ...base, pay_requested_at: '2026-12-09T10:00:00Z' }), null)
eq('paid before the rule keeps going', R.payBlockedReason({ ...base, shipping_paid: true }), null)

eq('contacted step', R.stepOf({ ...held, contacted_at: '2026-12-12T10:00:00Z', status: 'contacted' }), 'contacted')
eq('paid step', R.stepOf({ ...held, shipping_paid: true, status: 'claimed' }), 'paid')
eq('shipped step', R.stepOf({ ...held, shipping_paid: true, sent_at: '2026-12-15T10:00:00Z' }), 'shipped')
eq('returned step', R.stepOf({ ...held, status: 'returned' }), 'returned')

const paid = { ...held, id: 'a', shipping_paid: true, status: 'claimed' }
const sent = { ...held, id: 'b', shipping_paid: true, sent_at: '2026-12-14T10:00:00Z' }
const unpaid = { ...held, id: 'c' }
eq('brief: Monday lists paid, unshipped', R.briefDeliveries([paid, sent, unpaid], '2026-12-21').map(i => i.id), ['a'])
eq('brief: Tuesday too', R.briefDeliveries([paid], '2026-12-22').map(i => i.id), ['a'])
eq('brief: quiet on Thursday', R.briefDeliveries([paid], '2026-12-17').length, 0)
eq('brief: returned ones drop', R.briefDeliveries([{ ...paid, status: 'returned' }], '2026-12-21').length, 0)

const N = await import('../lost-found-note-text.ts')
const n = N.paidNoteText({ item: 'Black iPhone 15 case, call 305 555 1234 $18.50', unit: 'Elser 2705', guest: 'Maria Lopez', date: '2026-12-22', people: ['Ana Ruiz', 'Bo Lee'] })
ok('note opens with the agent label', n.text.startsWith("Jon's AI assistant (Lighthouse, Lost & Found):\n"))
ok('note: no money', !/\$/.test(n.text))
ok('note: no phone digits', !/\d{3}/.test(n.text.replace(/2026|Elser 2705/g, '')))
ok('note: guest first name only', /guest Maria\)/.test(n.text) && !/Lopez/.test(n.text))
ok('note: Tuesday date both languages', /Tuesday Dec 22/.test(n.text) && /martes 22 de dic/.test(n.text))
ok('note: ref lines are in the text, not the opener', n.lines.every(l => n.text.split('\n').slice(1).includes(l)))
ok('note: unassigned says so', /not assigned yet/.test(N.paidNoteText({ item: 'Hat', unit: 'Capri 101', guest: '', date: '2026-12-22', people: [] }).text))

eq('own post from permalink', N.ownPost({ slack_ts: '1765900000.123456', slack_permalink: 'https://stay.slack.com/archives/C0LOSTFND1/p1765900000123456' }), { channel: 'C0LOSTFND1', ts: '1765900000.123456' })
eq('permalink of another message refused', N.ownPost({ slack_ts: '1765900000.123456', slack_permalink: 'https://stay.slack.com/archives/C0LOSTFND1/p1765900099123456' }), null)
eq('logged by hand: no post', N.ownPost({ slack_ts: null, slack_permalink: null }), null)
console.log(`lost-found-possession: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
