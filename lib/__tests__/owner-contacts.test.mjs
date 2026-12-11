// node lib/__tests__/owner-contacts.test.mjs
// OWNER CONTACTS (lib/owner-contacts.ts): the owner cards, the flags, filters and search. Made-up names only.
const R = await import('../owner-contacts.ts')
const F = await import('../features.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const owners = [
  { id: 'own_alpha1', full_name: 'Ana Testa', email: 'Ana@Example.com', phone: '+1 305 555 0101', listing_ids: ['L1', 'L2'], synced_at: '2026-12-10T17:44:00Z',
    raw: { firstName: 'Ana', lastName: 'Testa', active: true, hasLoggedInAtLeastOnce: true, lastLoggedInAt: '2026-12-01T10:00:00Z', personalAddress: { street: '1 Fake St', city: 'Miami', state: 'FL', zipcode: '33100', country: 'United States' } } },
  { id: 'own_bravo2', full_name: 'Vievy Morro', email: 'bm@example.com', phone: '', listing_ids: ['L3'], synced_at: '2026-12-10T05:44:00Z', raw: { lastName: 'Morro', active: true } },
  { id: 'own_charl3', full_name: 'Gone Owner', email: '', phone: '', listing_ids: [], synced_at: '2026-12-10T17:44:00Z', raw: { active: false, lastName: 'Owner' } },
  { id: 'own_delta4', full_name: 'Sunny Shore Holdings LLC', email: 'llc@example.com', phone: '', listing_ids: ['L5'], synced_at: '2026-12-10T17:44:00Z', raw: { active: true } },
]
const listings = [
  { id: 'L1', nickname: 'Testbldg 101', building: 'Testbldg', active: true },
  { id: 'L2', nickname: 'Testbldg 102', building: 'Testbldg', active: true },
  { id: 'L3', nickname: 'Other 5', building: 'Other', active: true },
  { id: 'L4', nickname: 'Orphan 9', building: 'Other', active: true },
  { id: 'L5', nickname: 'Shore 1', building: 'Shore', active: true },
  { id: 'L6', nickname: 'Old 1', building: 'Old', active: false },
]
const ob = (o) => ({ code: 'c0', archived: false, names: [], entities: [], emails: [], listingIds: [], fee: null, liveDate: '', agreement: false, w9: false, ach: false, paperworkOnly: false, stage: 'Your home', ...o })
const onboarding = [
  ob({ code: 'aaaa', names: ['Ana Testa'], entities: ['Testa Homes LLC'], emails: ['ana@example.com'], fee: 15, liveDate: '2026-12-28', agreement: true, w9: true, ach: true, stage: 'Photos' }),
  ob({ code: 'bbbb', names: ['Bea Levvo'], listingIds: ['L3'], w9: true, ach: false }),
  ob({ code: 'cccc', names: ['New Person'], listingIds: ['L9'] }),
  ob({ code: 'dddd', names: ['Old Record'], archived: true }),
  ob({ code: 'eeee', names: ['Sam Shore'], entities: ['Sunny Shore Holdings LLC'], emails: ['llc@example.com'], w9: 'na', ach: 'na' }),
]
const statements = [
  { owner_id: 'own_alpha1', period_month: '2026-10', period_end: '2026-10-31', due_to_owner: 1200, status: 'APPROVED' },
  { owner_id: 'own_alpha1', period_month: '2026-11', period_end: '2026-11-30', due_to_owner: 950.5, status: 'PENDING' },
]
const b = R.buildBoard({ owners, listings, onboarding, statements, notes: [{ owner_id: 'own_alpha1', note: 'Prefers text', updated_by: 'x@y', updated_at: '2026-12-11T00:00:00Z' }] })
const A = b.owners.find(c => c.id === 'own_alpha1'), B = b.owners.find(c => c.id === 'own_bravo2'), C = b.owners.find(c => c.id === 'own_charl3'), D = b.owners.find(c => c.id === 'own_delta4')

eq('synced = newest', b.syncedAt, '2026-12-10T17:44:00Z')
eq('units by nickname', A.units.map(u => u.name), ['Testbldg 101', 'Testbldg 102'])
eq('address line', A.addressLine, '1 Fake St, Miami, FL 33100')
eq('portal', A.portal, { loggedIn: true, lastAt: '2026-12-01T10:00:00Z' })
eq('onboarding by email (case-insensitive)', A.onboarding.map(o => o.code), ['aaaa'])
eq('entity', A.entity, 'Testa Homes LLC')
eq('fee + live', [A.fee, A.liveDate], [15, '2026-12-28'])
eq('paperwork received', [A.agreement, A.w9, A.ach], ['on file', 'received', 'received'])
eq('latest statement', A.statement, { month: '2026-11', status: 'PENDING', due: 950.5 })
eq('note', A.note.note, 'Prefers text')
eq('no mismatch on same name', A.mismatch, '')
eq('match by unit', B.onboarding.map(o => o.code), ['bbbb'])
eq('mismatch flagged (typo)', B.mismatch, 'Bea Levvo')
eq('ACH missing', [B.w9, B.ach], ['received', 'missing'])
eq('agreement missing', B.agreement, 'missing')
eq('no onboarding: blanks', [C.agreement, C.w9, C.entity, C.statement], ['', '', '', null])
eq('inactive', C.active, false)
eq('LLC name matches entity: no mismatch', D.mismatch, '')
eq('payout not asked: blank, not missing', [D.w9, D.ach], ['', ''])
eq('no owner: active only', b.noOwner.map(u => u.name), ['Orphan 9'])
eq('not in Guesty: live unmatched only', b.notInGuesty.map(x => x.code), ['cccc'])
eq('not in Guesty: unit id when unknown', b.notInGuesty[0].units, ['L9'])

// No payout numbers can appear: the card type has no such field, and nothing numeric beyond fee/due.
const json = JSON.stringify(b)
ok('no tin/routing/account keys', !/"(tin\w*|routing\w*|account\w*|payout)"\s*:/i.test(json))

// Filters and search
eq('filter paperwork', R.filterCards(b.owners, 'paperwork').map(c => c.id), ['own_bravo2'])
eq('filter nounits', R.filterCards(b.owners, 'nounits').map(c => c.id), ['own_charl3'])
eq('filter mismatch', R.filterCards(b.owners, 'mismatch').map(c => c.id), ['own_bravo2'])
eq('filter inactive', R.filterCards(b.owners, 'inactive').map(c => c.id), ['own_charl3'])
eq('search unit', R.searchCards(b.owners, 'testbldg 102').map(c => c.id), ['own_alpha1'])
eq('search llc', R.searchCards(b.owners, 'testa homes').map(c => c.id), ['own_alpha1'])
eq('search phone digits', R.searchCards(b.owners, '3055550101').map(c => c.id), ['own_alpha1'])
eq('search building', R.searchCards(b.owners, 'shore').map(c => c.id), ['own_delta4'])

// Agents never get the address or notes
const ag = R.forAgents(b).owners.find(c => c.id === 'own_alpha1')
eq('agents: no address, no note', [ag.address, ag.addressLine, ag.note], [null, '', null])
eq('agents: keep email', ag.email, 'Ana@Example.com')

// Name helpers
eq('name words skip company words', R.nameWords('Sunny Shore Holdings, LLC'), ['sunny', 'shore'])
eq('mismatch blank when onboarding has no name', R.nameMismatch('A Person', []), '')
eq('cleanNote caps and strips control chars', R.cleanNote('a\u0001b'.padEnd(3000, 'x')).length, 2000)

// ACCESS: owners_contacts is per person. A role's '*' never opens it; a per-person setting or the role naming it does.
const viewer = { key: 'partner_viewer', perms: { '*': 'view' } }
eq("role '*' view does not open it", F.levelsForRole(viewer, {}).owners_contacts, 'off')
eq("role '*' full does not open it", F.levelsForRole({ key: 'x', perms: { '*': 'full' } }, {}).owners_contacts, 'off')
eq('per-person view opens it', F.levelsForRole(viewer, { owners_contacts: 'view' }).owners_contacts, 'view')
eq('role naming the key opens it', F.levelsForRole({ key: 'acct', perms: { owners_contacts: 'edit' } }, {}).owners_contacts, 'edit')
eq('per-person off beats the role', F.levelsForRole({ key: 'acct', perms: { owners_contacts: 'edit' } }, { owners_contacts: 'off' }).owners_contacts, 'off')
eq('legacy workspace: off', F.legacyLevels('admin', {}).owners_contacts, 'off')
eq('legacy + per-person', F.legacyLevels('ops', { owners_contacts: 'edit' }).owners_contacts, 'edit')
ok('not an everyone page', F.EVERYONE_VIEW_PAGES.indexOf('owners_contacts') < 0 && F.EVERYONE_PAGES.indexOf('owners_contacts') < 0)
eq('feature path', F.featureForPath('/owners')?.key, 'owners_contacts')

console.log(`owner-contacts: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
