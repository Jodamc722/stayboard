// node lib/__tests__/guesty-portal-weekly.test.mjs
// OWNERS TO ADD TO THE GUESTY PORTAL (lib/guesty-portal-weekly-rules.ts, the email in lib/guesty-portal-weekly-email.ts).
// Made-up names only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../guesty-portal-weekly-rules.ts')
const { portalEmail } = await import('../guesty-portal-weekly-email.ts')
const { stripBlocked, DEFAULT_BLOCKED } = await import('../mail-block-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const now = Date.parse('2027-01-08T14:06:00Z'), sync = '2027-01-08T14:05:00Z'
const G = (id, active, listingIds, o = {}) => ({ id, name: id, email: id + '@example.com', active, listingIds, syncedAt: sync, ...o })
const rec = (code, listingIds, o = {}) => ({ code, name: 'Owner ' + code, home: 'Home ' + code, emails: [code + '@example.com'], listingIds, createdAt: '2026-12-01T00:00:00Z', liveDate: '', ...o })
const L = ['L1', 'L2', 'L3', 'L4', 'L5'].map(id => ({ id, name: 'Unit ' + id, active: true })).concat([{ id: 'OFF', name: 'Old copy', active: false }])
const run = (recs, owners, skip) => R.portalList(recs, owners, L, now, skip)

eq('access on and every unit held = off the list', run([rec('a', ['L1'])], [G('a', true, ['L1'])]).todo, [])
{
  const r = run([rec('a', ['L1', 'L2'])], [G('a', false, ['L1', 'L2', 'L3', 'OFF'])]).todo[0]
  eq('access off: listed, with every live unit that owner holds', [r.units, R.stepsFor(r)], [['Unit L1', 'Unit L2', 'Unit L3'], 'Turn on portal access'])
}
{
  const r = run([rec('a', ['L1'])], [G('z', true, ['L2'])]).todo[0]
  eq('nobody holds the unit and Guesty has no owner', [r.assign, r.known, R.stepsFor(r)], [['Unit L1'], false, 'Create the owner, assign the unit and turn on portal access'])
}
{
  const r = run([rec('a', ['L1', 'L2'], { emails: ['A@Example.com'] })], [G('a', true, ['L1'])]).todo[0]
  eq('one unit missed: only that is asked for', [r.assign, r.access, R.stepsFor(r)], [['Unit L2'], false, 'Assign Unit L2'])
}
eq('Guesty knows the email but holds no unit', R.stepsFor(run([rec('a', ['L1'])], [G('a', false, [])]).todo[0]), 'Assign the unit and turn on portal access')
eq('the LLC holds it under another email = done', run([rec('a', ['L1'])], [G('llc', true, ['L1'])]).todo, [])
ok('an owner Guesty deleted no longer counts', run([rec('a', ['L1'])], [G('a', true, ['L1'], { syncedAt: '2026-09-14T00:00:00Z' }), G('b', true, ['L2'])]).todo.length === 1)
eq('no live listing = waiting, not to do', [run([rec('a', []), rec('b', ['OFF'])], [G('z', true, [])]).waiting.length, run([rec('a', [])], []).todo.length], [2, 0])
eq('skip leaves one off', run([rec('a', ['L1'])], [], ['a']).todo, [])
eq('no owner first, then soonest live date', run([rec('a', ['L1'], { liveDate: '2027-01-20' }), rec('b', ['L2'], { liveDate: '2027-01-10' }), rec('c', ['L3'])], [G('a', false, ['L1']), G('b', false, ['L2'])]).todo.map(r => r.code), ['c', 'b', 'a'])

const quiet = run([rec('a', ['L1']), rec('b', [])], [G('a', true, ['L1'])])
ok('nothing to add and nobody new = no email', !R.hasNews(quiet))
const freshDone = run([rec('a', ['L1'], { createdAt: '2027-01-05T00:00:00Z' })], [G('a', true, ['L1'])])
ok('a new owner already added is still named', R.hasNews(freshDone) && freshDone.newDone.length === 1)

// the day
eq('a plain Friday', R.sendDayOf('2027-01-06'), '2027-01-08')
eq("New Year's Friday goes Thursday", R.sendDayOf('2027-01-01'), '2026-12-31')
eq('the Friday after Thanksgiving goes Wednesday', R.sendDayOf('2027-11-26'), '2027-11-24')
eq('Christmas on a Saturday is kept on Friday', R.sendDayOf('2027-12-20'), '2027-12-23')
eq('July 4 on a Sunday leaves Friday alone', R.sendDayOf('2027-06-28'), '2027-07-02')
ok('not before the start, once a week after', !R.isSendDay('2026-12-24') && !R.isSendDay('2026-12-25') && R.isSendDay('2026-12-31') && !R.isSendDay('2027-01-01') && R.isSendDay('2027-01-08') && !R.isSendDay('2027-01-07'))

// the email
{
  const list = run([rec('a', ['L1'], { name: 'Ana <b>Testa</b>' }), rec('b', [], { createdAt: '2027-01-05T00:00:00Z' })], [G('z', true, [])])
  const m = portalEmail(list, { origin: 'https://x.test', today: '2027-01-08', checkedAt: sync })
  eq('subject', m.subject, 'Owners to add to the Guesty portal: 1 · Fri, Jan 8')
  ok('names are escaped', m.html.includes('Ana &lt;b&gt;') && !m.html.includes('Ana <b>'))
  ok('no owner email in it', !m.html.includes('@example.com'))
  ok('both subjects reach a blocked address', [m.subject, portalEmail(freshDone, { origin: 'https://x.test', today: '2027-01-08', checkedAt: sync }).subject].every(s => stripBlocked(DEFAULT_BLOCKED, DEFAULT_BLOCKED, [], [], s).to.length === 1))
}
console.log(`guesty-portal-weekly: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
