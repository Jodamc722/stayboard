// node lib/__tests__/ship-address.test.mjs
// THE SHIP-TO IN PARTS (lib/ship-address.ts): picked suggestions fill the form, typed lines split back, bad ZIPs caught.
const A = await import('../ship-address.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const addr = o => ({ ...A.EMPTY_ADDR, ...o })

eq('state by name', A.stateCode('Florida'), 'FL')
eq('state lower code', A.stateCode('tx'), 'TX')
eq('not a state', A.stateCode('Ontario'), '')
ok('US empty', A.isUS('') && A.isUS('United States') && A.isUS('U.S.A.') && !A.isUS('Canada'))

eq('format US', A.formatShipTo(addr({ name: 'Ana Ruiz', street: '12 Elm St', unit: '4B', city: 'Austin', state: 'Texas', zip: '78701' })), 'Ana Ruiz, 12 Elm St Apt 4B, Austin, TX 78701')
eq('format keeps Suite', A.formatShipTo(addr({ street: '1 Main St', unit: 'Suite 200', city: 'Miami', state: 'FL', zip: '33132' })), '1 Main St Suite 200, Miami, FL 33132')
eq('format abroad', A.formatShipTo(addr({ name: 'Jo', street: '5 King St W', city: 'Toronto', state: 'ON', zip: 'M5V 2T6', country: 'Canada' })), 'Jo, 5 King St W, Toronto, ON M5V 2T6, Canada')

eq('parse full line', A.parseShipTo('Ana Ruiz, 12 Elm St Apt 4B, Austin, TX 78701'), addr({ name: 'Ana Ruiz', street: '12 Elm St', unit: 'Apt 4B', city: 'Austin', state: 'TX', zip: '78701' }))
eq('parse no name', A.parseShipTo('398 NE 5th St, Miami, FL 33132'), addr({ street: '398 NE 5th St', city: 'Miami', state: 'FL', zip: '33132' }))
eq('parse with country', A.parseShipTo('12 Elm St, Austin, Texas 78701, USA'), addr({ street: '12 Elm St', city: 'Austin', state: 'TX', zip: '78701' }))
eq('parse round trip', A.parseShipTo(A.formatShipTo(addr({ name: 'B Lee', street: '9 Oak Ave', unit: 'Unit 3', city: 'Boston', state: 'MA', zip: '02108' }))), addr({ name: 'B Lee', street: '9 Oak Ave', unit: 'Unit 3', city: 'Boston', state: 'MA', zip: '02108' }))
eq('parse junk keeps it as street', A.parseShipTo('call guest for address').street, 'call guest for address')

const good = A.checkShipAddr(addr({ name: 'Ana', street: '12 Elm St', city: 'Austin', state: 'TX', zip: '78701' }))
eq('valid address', [good.problems, good.warnings], [[], []])
ok('bad zip blocks', A.checkShipAddr(addr({ name: 'A', street: '1 A St', city: 'X', state: 'FL', zip: '3313' })).problems.some(p => /ZIP/.test(p)))
ok('bad state blocks', A.checkShipAddr(addr({ name: 'A', street: '1 A St', city: 'X', state: 'Florda', zip: '33132' })).problems.some(p => /not a US state/.test(p)))
ok('zip/state mismatch warns', A.checkShipAddr(addr({ name: 'A', street: '1 A St', city: 'X', state: 'NY', zip: '33132' })).warnings.some(p => /usually FL/.test(p)))
ok('abroad needs no US state', A.checkShipAddr(addr({ name: 'A', street: '5 King St', city: 'Toronto', state: 'ON', zip: 'M5V', country: 'Canada' })).problems.length === 0)
eq('zip state', A.zipState('10001'), ['NY'])

eq('pick fills parts, keeps name + apt', A.applyPick(addr({ name: 'Ana', unit: '4B' }), '12 elm', { street: '12 Elm Street', city: 'Austin', state: 'Texas', zip: '78701', country: 'United States' }), addr({ name: 'Ana', street: '12 Elm Street', unit: '4B', city: 'Austin', state: 'TX', zip: '78701' }))
eq('pick without house number keeps the typed one', A.applyPick(addr({}), '45 Elm St', { street: 'Elm Street', city: 'Austin', state: 'TX', zip: '78701' }).street, '45 Elm Street')

eq('guesty full address', A.fromGuestyGuest({ name: 'Ana Ruiz', address: { street: '12 Elm St', city: 'Austin', state: 'Texas', zipcode: '78701', country: 'United States' } }), addr({ name: 'Ana Ruiz', street: '12 Elm St', city: 'Austin', state: 'TX', zip: '78701' }))
eq('guesty hometown only', A.fromGuestyGuest({ name: 'Bo', hometown: 'Chicago, IL' }), addr({ name: 'Bo', city: 'Chicago', state: 'IL' }))
eq('guesty hometown abroad', A.fromGuestyGuest({ name: 'Cy', hometown: 'Toronto, Canada' }), addr({ name: 'Cy', city: 'Toronto', country: 'Canada' }))
eq('guesty nothing', A.fromGuestyGuest({ name: 'Di' }), null)

console.log(`ship-address: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
