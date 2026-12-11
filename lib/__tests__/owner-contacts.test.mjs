// node lib/__tests__/owner-contacts.test.mjs
// OWNER CONTACTS (Jon, 2026-12-10): one card per owner from the Guesty mirror, and the page's search.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { ownerContact, sortOwners, findOwners, addressLine } = await import('../owner-contacts.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Made-up owners and units in the shape of the real rows. No real names or numbers live in the repository.
const listings = {
  l1: { id: 'l1', nickname: 'Tower 402', building: 'Tower', address_city: 'Miami Beach' },
  l2: { id: 'l2', nickname: 'Tower 1001', building: 'Tower', address_city: 'Miami Beach' },
  l3: { id: 'l3', title: 'Beach House', building: 'Shore', address_city: 'Pompano Beach' },
}
const full = ownerContact({
  id: 'o1', full_name: 'Dana Ruiz', email: 'dana@example.com', phone: '(954) 555-0101', listing_ids: ['l2', 'l3', 'l1', 'l1', 'gone'],
  raw: {
    active: true, hasLoggedInAtLeastOnce: true, lastLoggedInAt: '2026-11-30T14:00:00Z', createdAt: '2025-03-02T10:00:00Z', notes: ' Prefers text ',
    personalAddress: { street: '1 Main St', city: 'Miami', state: 'FL', zipcode: '33101', country: 'US' },
    businessInformation: { businessName: 'Ruiz Holdings LLC' },
  },
}, listings)

eq('name', full.name, 'Dana Ruiz')
eq('company', full.company, 'Ruiz Holdings LLC')
eq('address on one line', full.address, '1 Main St, Miami, FL 33101, US')
eq('units: de-duplicated, unknown listing dropped, by building then number', full.units.map(u => u.name), ['Beach House', 'Tower 402', 'Tower 1001'])
eq('buildings: most units first', full.buildings, ['Tower', 'Shore'])
eq('nothing missing', full.missing, [])
eq('portal', [full.portalSeen, full.lastLogin, full.since], [true, '2026-11-30', '2025-03-02'])
eq('notes trimmed', full.notes, 'Prefers text')
eq('notes left out when asked', ownerContact({ id: 'o1', raw: { notes: 'x' } }, listings, false).notes, '')

const bare = ownerContact({ id: 'o2', email: 'kim@example.com', listing_ids: [], raw: { firstName: 'Kim', lastName: 'Lee', active: false } }, listings)
eq('name from first and last', bare.name, 'Kim Lee')
eq('missing phone and units', bare.missing, ['phone', 'units'])
eq('not active', bare.active, false)
eq('never in the portal', bare.portalSeen, false)

const biz = ownerContact({ id: 'o3', raw: { businessInformation: { businessName: 'Shore LLC', address: '9 Dock Rd' } } }, listings)
eq('a company with no person is the name, not repeated as the company', [biz.name, biz.company], ['Shore LLC', ''])
eq('business address when there is no personal one', biz.address, '9 Dock Rd')
eq('no name at all', ownerContact({ id: 'o4' }, listings).name, 'Owner with no name')
eq('address: nothing', addressLine(null), '')
eq('address: full wins', addressLine({ full: '5 A St, Miami', street: 'x' }), '5 A St, Miami')

const list = sortOwners([bare, biz, full])
eq('owners with units first, then by name', list.map(o => o.id), ['o1', 'o2', 'o3'])
const ids = t => findOwners(list, t).map(o => o.id)
eq('no words: everyone', ids(''), ['o1', 'o2', 'o3'])
eq('by name, any case', ids('dana'), ['o1'])
eq('by unit', ids('1001'), ['o1'])
eq('by building', ids('tower'), ['o1'])
eq('by city', ids('pompano'), ['o1'])
eq('by company', ids('shore llc'), ['o1', 'o3'])
eq('by email', ids('kim@'), ['o2'])
eq('by phone digits, however typed', ids('954-555'), ['o1'])
eq('every word must fit', ids('dana pompano kim'), [])

console.log(`owner-contacts: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
