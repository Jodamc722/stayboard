// node lib/__tests__/owner-portal-auto.test.mjs
// THE GUESTY OWNER, MADE WHEN THE LISTING IS (lib/owner-portal-auto-rules.ts).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../owner-portal-auto-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const today = new Date('2026-12-09T12:00:00Z')
const L = (id, name, address, o = {}) => ({ id, name, address, createdAt: '2026-12-05T00:00:00Z', ownerEmail: null, ...o })
const rec = (code, homes, o = {}) => ({ code, ownerName: 'Aron Goldstein', ownerEmail: 'aron@x.com', ownerPhone: '', property: '', homes, entities: [], ...o })
const S = R.cleanPAState(null)

eq('unit tokens', R.unitTokens('Arya 2011/2 - Studio'), ['2011', '2', '2011/2'])
{
  const ls = [L('a', '2023/1 - 2BR', '2023 Miami Road, Fort Lauderdale, FL'), L('b', '2023/2 - 2BR', '2023 Miami Rd, Fort Lauderdale')]
  const r = R.matchListings(ls, [rec('c1', [{ address: '2023 Miami Road', unit: '' }])], new Map(), S, today)
  eq('a house with no unit takes every new listing on its street', r.matches.map(m => m.listingId), ['a', 'b'])
}
{
  const ls = [L('a', 'Arya 1615 - Studio', '2889 McFarlane Road, Miami'), L('b', 'Arya 1407 - Studio', '2889 McFarlane Road, Miami')]
  const recs = [rec('c1', [{ address: '2889 McFarlane Rd', unit: '1615' }])]
  eq('in a tower the unit must match', R.matchListings(ls, recs, new Map(), S, today).matches.map(m => m.listingId), ['a'])
  const noUnit = [rec('c2', [{ address: '2889 McFarlane Rd', unit: '' }])]
  const owned = new Map([['2889 mcfarlane', new Set(['someone@else.com'])]])
  eq('no unit named + other owners on the street = no match', R.matchListings(ls, noUnit, owned, S, today).matches, [])
}
{
  const ls = [L('a', 'Unit 5', '10 Main St')]
  const r = R.matchListings(ls, [rec('c1', [{ address: '10 Main Street', unit: '5' }]), rec('c2', [{ address: '10 Main St', unit: 'Unit 5' }])], new Map(), S, today)
  eq('two onboardings that fit = asked, not guessed', [r.matches.length, r.skips.length], [0, 1])
}
{
  const ls = [L('a', 'Unit 5', '10 Main St', { ownerEmail: 'x@x.com' }), L('b', 'Unit 5', '10 Main St', { createdAt: '2026-09-01T00:00:00Z' })]
  eq('owned or old listings are left alone', R.matchListings(ls, [rec('c1', [{ address: '10 Main St', unit: '5' }])], new Map(), S, today).matches, [])
}
{
  const r = rec('c1', [{ address: '10 Main St', unit: '5', entity: 'e2' }], { entities: [{ id: 'e1', name: 'One LLC', guestyEmail: '' }, { id: 'e2', name: 'Two LLC', guestyEmail: 'two@x.com' }] })
  const o = R.ownerFor(r, r.homes[0])
  eq('the LLC that owns the home is the Guesty owner, with its own email', [o.email, o.businessName, o.firstName, o.lastName], ['two@x.com', 'Two LLC', 'Aron', 'Goldstein'])
  const o1 = R.ownerFor(r, { address: '', unit: '' })
  eq('the first LLC falls back to the owner email', [o1.email, o1.businessName], ['aron@x.com', 'One LLC'])
}
// Jon 12-29 "link the units to the owners": the listing the team attached on the record decides, and units come off streets.
eq('street drops the unit', [R.streetOf('485 Brickell Ave Apt 2510, Miami'), R.streetOf('3101 Bayshore Dr #1406, Fort Lauderdale')], [R.streetOf('485 Brickell Ave, Miami'), R.streetOf('3101 Bayshore Dr, Fort Lauderdale')])
{
  const ls = [L('t1', 'Tower 2510 - 2BR', '485 Example Ave Apt 2510, Miami'), L('h1', 'Tower 1101 - 2BR', '3100 Sample Drive, Riviera Beach'), L('s1', 'Bay 306', '305 Sample Ave #306, Pompano'), L('x1', 'Bay 307', '305 Sample Ave #307, Pompano')]
  const recs = [
    rec('c1', [{ address: '485 Example Ave, Miami', unit: '2510' }]),
    rec('c2', [{ address: '3100 Sample Drive', unit: 'H1101', listingId: 'h1' }], { ownerEmail: 'b@x.com' }),
    rec('c3', [{ address: '', unit: '', listingId: 's1' }], { ownerEmail: 'c@x.com' }),
  ]
  const r = R.matchListings(ls, recs, new Map(), S, today)
  eq('unit in the address, linked listing with odd unit, record with no home address', r.matches.map(m => m.listingId + ':' + m.code), ['t1:c1', 'h1:c2', 's1:c3'])
  eq('an unlinked neighbour on a no-address record is not taken', r.skips, [])
  const two = R.matchListings([L('s1', 'Bay 306', '305 Sample Ave #306')], [recs[2], rec('c4', [{ address: '', unit: '', listingId: 's1' }])], new Map(), S, today)
  eq('two records naming one listing = asked', [two.matches.length, two.skips.length], [0, 1])
}
{
  // Vic, PR 656: a record whose unit is only in its address must not take a neighbour's new listing in the same tower.
  const ls = [L('m1', 'Tower 1406', '3101 Sample Dr #1406, Fort Lauderdale'), L('n1', 'Tower 1502', '3101 Sample Dr #1502, Fort Lauderdale')]
  const r = R.matchListings(ls, [rec('c1', [{ address: '3101 Sample Dr #1406, Fort Lauderdale', unit: '' }])], new Map(), S, today)
  eq('two owners in one tower: only the unit in the address is taken', r.matches.map(m => m.listingId), ['m1'])
  eq('unit read from an address', [R.unitInAddress('3101 Sample Dr #1406, X'), R.unitInAddress('485 Example Ave Apt 2510'), R.unitInAddress('10 Main St, Town')], ['1406', '2510', ''])
}
console.log(`owner-portal-auto: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
