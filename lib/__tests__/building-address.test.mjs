// node lib/__tests__/building-address.test.mjs
// THE ADDRESS FOLLOWS THE BUILDING (lib/building-address.ts): a Gale unit never keeps Salato's address.
const B = await import('../building-address.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('key of a long name', B.buildingKey('Gale Hotel & Residences'), 'gale')
eq('key in brackets wins', B.buildingKey('101 SE 23rd Street (Bunkhouse)'), 'bunkhouse')
eq('known building', B.buildingAddress('Gale Hotel & Residences'), '601 NE 1st Ave, Miami, FL 33132')
eq('Salato', B.buildingAddress('Salato Residences'), '305 Briny Ave, Pompano Beach, FL 33062')
const listings = [
  { nickname: 'Harbor 101', building: 'Harbor', address: '10 Example St, Fort Lauderdale, FL 33301, United States' },
  { nickname: 'Harbor 102', building: 'Harbor', address: '10 Example St, Fort Lauderdale, FL 33301, United States' },
  { nickname: 'Harbor 103', building: 'Harbor', address: '10 Example Street 103, Fort Lauderdale' },
]
eq('from Guesty, the most common address', B.buildingAddress('Harbor House', listings), '10 Example St, Fort Lauderdale, FL 33301')
eq('unknown building', B.buildingAddress('Nowhere Tower', listings), '')

// the Gale case: the link said Salato with the Gale address; the team corrects the building
const r = { attach: { property: 'Gale Hotel & Residences', unitLabel: '2008' }, deal: { address: '305 Briny Ave, Pompano Beach, FL 33062' }, home: { address: '305 Briny Ave, Pompano Beach, FL 33062', unit: '', lat: 1, lng: 2 }, more: [] }
const ch = B.followBuilding(r, { property: 'Salato Residences', address: '305 Briny Ave, Pompano Beach, FL 33062' }, '601 NE 1st Ave, Miami, FL 33132')
eq('deal address follows', r.deal.address, '601 NE 1st Ave, Miami, FL 33132')
eq('home address follows, pin cleared', [r.home.address, r.home.lat], ['601 NE 1st Ave, Miami, FL 33132', null])
eq('home unit filled', r.home.unit, '2008')
eq('what changed', ch, ['address', 'home address', 'home unit'])
// a unit change in the same building keeps an address the owner typed for somewhere else
const r2 = { attach: { property: 'Harbor', unitLabel: '104' }, deal: { address: '10 Example St, Fort Lauderdale, FL 33301' }, home: { address: '12 Other Rd, Miami', unit: '103' }, more: [] }
B.followBuilding(r2, { property: 'Harbor', address: '10 Example St, Fort Lauderdale, FL 33301' }, '10 Example St, Fort Lauderdale, FL 33301')
eq('typed address kept on a unit change', r2.home.address, '12 Other Rd, Miami')
eq('a home unit already set is kept', r2.home.unit, '103')
// a count is not a unit
const r3 = { attach: { property: 'Harbor', unitLabel: '2 units' }, deal: { address: '' }, home: { address: '', unit: '' }, more: [] }
B.followBuilding(r3, { property: '', address: '' }, '10 Example St')
eq('count never becomes the unit', r3.home.unit, '')
eq('empty address filled', r3.deal.address, '10 Example St')

console.log(`building-address: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
