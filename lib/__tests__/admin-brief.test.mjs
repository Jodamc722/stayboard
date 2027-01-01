// The Admin morning (Jon, 2026-12-31): a to-do list, not a wall of counts. Facts in, email out.
import assert from 'node:assert/strict'
const R = await import('../briefs/admin-brief-rules.ts')
const { noCodes } = await import('../briefs/field-recap.ts')
const base = { today: '2026-12-31', site: 'https://lh.test', off: [], noCleaningFee: [], lowReplies: [], holdReplies: [], otherReplies: 0, claims: [], claimsUnconfirmed: { n: 0, total: 0, oldest: null }, noFeeStays: [], statementMonth: 'December', disputes: [], refresh: { next: [], never: 0, due: 0 }, done: [], unread: [] }
const off = (id, channel, since, booked14, more = {}) => ({ id, unit: 'Unit ' + id, channel, verdict: channel === 'airbnb2' ? 'delisted' : 'failed', since, booked14, sold: true, ...more })
let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error('  ✗ ' + name + '\n' + e.message); process.exitCode = 1 } }

t('a quiet day says so and lists nothing', () => {
  const e = R.buildAdminEmail(base)
  assert.match(e.html, /Nothing needs you today/); assert.match(e.subject, /nothing to do$/); assert.equal(e.todo, 0)
})
t('a failed read is never an all-clear', () => {
  const e = R.buildAdminEmail({ ...base, unread: ['claims'] })
  assert.doesNotMatch(e.html, /Nothing needs you today/); assert.match(e.html, /Not checked this morning:<\/strong> claims/)
})
t('one unit off two channels is one new item, and is not repeated below', () => {
  const f = { ...base, off: [off('A', 'airbnb2', '2026-12-30', 0), off('A', 'homeaway2', '2026-12-31', 0)] }
  const x = R.todos(f)
  assert.equal(x.length, 1); assert.equal(x[0].title, 'Unit A dropped off Airbnb and Vrbo'); assert.ok(x[0].isNew)
  assert.match(x[0].next, /Do not create a new listing/)
  assert.equal(R.stillOffAirbnb(f).length, 0); assert.equal(R.otherChannels(f).length, 0)
})
t('weeks-old channel trouble is a table row, not a to-do', () => {
  const f = { ...base, off: [off('B', 'airbnb2', '2026-12-05', 9), off('C', 'airbnb2', '2026-12-05', 0), off('D', 'airbnb2', '2026-12-05', null, { combined: true }), off('E', 'airbnb2', '2026-12-05', 0, { sold: false }), off('G', 'airbnb2', '2026-12-05', null)] }
  assert.equal(R.todos(f).length, 0)
  assert.deepEqual(R.stillOffAirbnb(f).map(o => o.id), ['C', 'B', 'G'])   // emptiest first, unknown last; no combined home, none still being set up
  assert.match(R.buildAdminEmail(f).html, /Not known/)
})
t('a claim with no invoice is never told to file', () => {
  const c = { id: '1', unit: 'Rustic 9', channel: 'Airbnb', what: 'Door', receipt: false, approved: true }
  assert.match(R.todos({ ...base, claims: [{ ...c, deadline: '2027-01-02' }] })[0].next, /Without both, do not file/)
  assert.match(R.todos({ ...base, claims: [{ ...c, deadline: '2026-12-20' }] })[0].title, /Close 1 claim that missed/)
  assert.equal(R.todos({ ...base, claims: [{ ...c, deadline: '2027-02-02' }] }).length, 0)
})
t('a held draft needs Jon, a ready one does not', () => {
  const r = { id: '1', unit: 'Capri 212', channel: 'Airbnb', score: '3-star', date: '2026-12-16', quote: 'Rough <b>stay</b>' }
  assert.match(R.todos({ ...base, lowReplies: [{ ...r, draft: 'held' }] })[0].next, /Jon's OK/)
  assert.doesNotMatch(R.todos({ ...base, lowReplies: [{ ...r, draft: 'ready' }] })[0].next, /Jon/)
  assert.match(R.buildAdminEmail({ ...base, lowReplies: [{ ...r, draft: 'ready' }] }).html, /Rough &lt;b&gt;stay/)
})
t('a review about someone getting hurt is held, never answered from the list', () => {
  assert.ok(R.needsHold('I stepped on a piece of glass in the bathroom')); assert.ok(R.needsHold('we called the police'))
  for (const s of ['Lovely glass doors and a big window', 'We fell in love with it', 'Not enough towels']) assert.ok(!R.needsHold(s), s)
  const x = R.todos({ ...base, holdReplies: [{ id: '1', unit: 'Capri 212', channel: 'Airbnb', score: '3-star', date: '2026-12-16' }] })
  assert.match(x[0].title, /^Do not reply yet/); assert.match(x[0].next, /until Jon says/); assert.ok(!x[0].quote)
})
t('a door code typed into a review, a claim or a removal reason never reaches the email', () => {
  const s = 'The door code 4821 did not work'
  const f = { ...base, lowReplies: [{ id: '1', unit: 'Capri 212', channel: 'Airbnb', score: '2-star', date: '2026-12-16', quote: s, draft: 'none' }],
    claims: [{ id: '1', unit: 'Rustic 9', channel: 'Airbnb', what: s, deadline: '2027-01-01', receipt: true, approved: true }],
    disputes: [{ id: '2', unit: 'Eden 1', score: '1-star', channel: 'Airbnb', date: '2026-12-16', ground: s, quote: s, evidence: s }] }
  assert.match(R.buildAdminEmail(f).html, /4821/)
  const e = R.buildAdminEmail(R.maskFacts(f, noCodes))
  assert.doesNotMatch(e.html + e.text, /4821/); assert.match(e.html, /did not work/)
})
t('early in the month the open folios are still last month\'s', () => {
  const dec = { month: '2026-12', statements: 0, unsigned: false }
  assert.equal(R.prepMonth('2027-01-01', '2027-01', dec), '2026-12')                                       // no statements made yet
  assert.equal(R.prepMonth('2027-01-06', '2026-12', { ...dec, statements: 46, unsigned: true }), '2026-12')
  assert.equal(R.prepMonth('2027-01-06', '2027-01', { ...dec, statements: 46 }), '2027-01')                 // all signed off
  const e = R.buildAdminEmail({ ...base, statementKey: '2026-12', noFeeStays: [{ unit: 'Elser 1', guest: 'Ana', checkIn: '2026-12-10', checkOut: '2026-12-11', channel: 'Expedia' }] })
  assert.match(e.html, /owner-audit\?month=2026-12"/)
  assert.equal(R.prepMonth('2027-01-11', '2027-01', dec), '2027-01')
})
t('guests by first name only, and zeros are not news', () => {
  const e = R.buildAdminEmail({ ...base, noFeeStays: [{ unit: 'Elser 1', guest: 'Ana Lopez', checkIn: '2026-12-10', checkOut: '2026-12-11', channel: 'Expedia' }], done: [{ label: 'Reviews answered', value: '6' }, { label: 'Claims filed', value: '0' }] })
  assert.match(e.html, /Ana, Dec 10/); assert.doesNotMatch(e.html, /Lopez/); assert.doesNotMatch(e.html, /Claims filed/)
})
t('unit names lose their size', () => {
  for (const [a, b] of [['Rustic 16 - 1BR', 'Rustic 16'], ['Lucerne 101/3 - STU', 'Lucerne 101/3'], ['Arya 1002-1 - Studio', 'Arya 1002-1'], ['Oasis Royal Palm', 'Oasis Royal Palm']]) assert.equal(R.plainUnit(a), b)
})
t('dates cross the year', () => { assert.equal(R.addDays('2026-12-31', 14), '2027-01-14'); assert.equal(R.daysBetween('2026-12-05', '2026-12-31'), 26) })
if (!process.exitCode) console.log(`admin-brief: ${n} passed`)
