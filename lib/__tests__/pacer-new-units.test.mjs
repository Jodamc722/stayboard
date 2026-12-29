// node lib/__tests__/pacer-new-units.test.mjs
// NEW UNITS TO PACER (lib/pacer-new-units-rules.ts) and the PriceLabs launch check (lib/photo-import-rules.ts)
const R = await import('../pacer-new-units-rules.ts')
const P = await import('../photo-import-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const TODAY = '2026-12-23', SITE = 'https://lighthouse.example'

const pics = Array.from({ length: 20 }, () => ({ original: 'x' }))
const raw = (over = {}) => ({
  title: 'Bright 3BR near the beach', active: true, isListed: false, createdAt: '2026-12-17T00:56:40.915Z', pictures: pics,
  address: { full: '400 Example Ave #306, Palm Bay, FL 00001, USA', street: '400 Example Avenue', city: 'Palm Bay', zipcode: '00001' }, bedrooms: 3, bathrooms: 3.5, accommodates: 8,
  areaSquareFeet: '10763.91', listingRooms: [{ beds: [{ type: 'KING_BED', quantity: 1 }] }, { beds: [{ type: 'QUEEN_BED', quantity: 1 }] }, { beds: [{ type: 'DOUBLE_BED', quantity: 2 }] }, { beds: [] }],
  prices: { basePrice: 1000, cleaningFee: 300 }, terms: { minNights: 1 }, wifiName: 'SECRETNET', wifiPassword: 'SECRETPASS', ...over,
})
let n = 0
const unit = (nickname, owner, liveDate, over = {}, home = null, comps = []) =>
  R.pacerUnit({ id: String(++n).padStart(24, 'a'), nickname, raw: raw(over) }, { onboard: owner === null ? null : { ownerKey: owner, liveDate, home }, comps })

// Reading a listing
const s306 = unit('Harbor 306', 'owner one', '2026-12-31', {}, null, [{ nickname: 'Harbor 401 - 3BR', bedrooms: 3, minNights: 2 }, { nickname: 'Harbor 110', bedrooms: 1, minNights: 2 }])
eq('beds, counted across rooms', s306.beds, '1 King + 1 Queen + 2 Fulls')
eq('a finished listing holds nothing', s306.holds, [])
eq('bogus square feet are left out', s306.sqft, null)
eq('nickname without its size', R.cleanName('Tower 1101 - 2BR'), 'Tower 1101')
eq('beds come from the owner while Guesty has none', unit('A 1', 'o', '2027-01-04', { listingRooms: [] }, { sqft: 900, bedrooms: 3, bathrooms: 2, guests: 6, beds: { King: 1, Twin: 2, Full: 0 } }).beds, '1 King + 2 Twins')

// Finished or not
const bare = unit('Cottage 2', 'o', '', { title: 'Cottage 2', pictures: [], listingRooms: [], prices: {} })
eq('an unfinished listing says what it needs', bare.holds, ['photos', 'guest title', 'beds', 'cleaning fee', 'live date'])
ok('bedrooms that do not match the owner hold it', unit('A 2', 'o', '2027-01-04', { bedrooms: 1 }, { sqft: 0, bedrooms: 2, bathrooms: 1, guests: 4, beds: {} }).holds[0].startsWith('bedrooms (owner says 2'))
eq('no onboarding record: being listed is enough', unit('A 3', null, '', { isListed: true }).holds, [])
eq('no onboarding record and not listed: waits', unit('A 4', null, '').holds, ['live date'])

// Property, not building name
const key = (full, street, zipcode = '00001') => R.propertyKey({ full, street, zipcode }, 'x')
eq('same address, written differently', key('400 Example Ave #306, Palm Bay', ''), key('400 Example Ave, Palm Bay', '400 Example Avenue'))
eq('units on one lot', key('200 SE 9th St Unit 2, Lakeside', ''), key('', '200 Southeast 9th Street'))
ok('another building is another property', key('', '400 Example Avenue') !== key('', '402 Example Avenue'))
ok('the same street in another town is another property', key('', '400 Example Avenue') !== key('', '400 Example Avenue', '00003'))
eq('no address: on its own', R.propertyKey({}, 'x'), 'id:x')

// One email per property
const s303 = unit('Harbor 303', 'owner two', '2027-01-20'), s603 = unit('Harbor 603', 'owner three', '2027-01-10')
const lot = { address: { full: '200 SE 9th St #1, Lakeside, FL', street: '200 Southeast 9th Street', city: 'Lakeside', zipcode: '00002' } }
const b1 = unit('Cottage 1', 'owner four', '2027-01-02', lot), b2 = unit('Cottage 2', 'owner four', '2027-01-02', lot), b12 = unit('Cottage 1+2', 'owner four', '2027-01-02', lot)
const plan = R.planPacer([b12, s303, b2, s603, b1, s306], TODAY)
eq('two properties, two emails, soonest first, combined listing last', plan.emails.map(e => e.map(u => u.name)), [['Harbor 306', 'Harbor 603', 'Harbor 303'], ['Cottage 1', 'Cottage 2', 'Cottage 1+2']])
const b2Late = unit('Cottage 2', 'owner four', '2027-01-02', { ...lot, pictures: [] })
const held = R.planPacer([b1, b2Late], TODAY)
eq('one owner\'s listings wait for each other', held.emails, [])
eq('and say why', held.waiting.map(w => [w.name, w.needs]).sort(), [['Cottage 1', ['Cottage 2 to be finished']], ['Cottage 2', ['photos']]])
eq('unless it goes live within 3 days', R.planPacer([{ ...b1, liveDate: '2026-12-26' }, b2Late], TODAY).emails.map(e => e.map(u => u.name)), [['Cottage 1']])
eq('another owner\'s unfinished unit holds nobody up', R.planPacer([s306, { ...s303, holds: ['photos'] }], TODAY).emails.map(e => e.map(u => u.name)), [['Harbor 306']])

// Owners: whether they differ, never who they are
eq('all different', R.ownerLine([s306, s303, s603]), 'Each of these three units has a different owner.')
eq('all the same', R.ownerLine([b1, b2, b12]), 'All three listings have the same owner.')
eq('two, different', R.ownerLine([s306, s303]), 'These two units have different owners.')
eq('a mix', R.ownerLine([s306, { ...s303, ownerKey: 'owner one' }, s603]), 'These units have two different owners. Harbor 306 and Harbor 303 share one.')
eq('one unit: no line', R.ownerLine([s306]), '')
eq('unknown owner: no line', R.ownerLine([s306, { ...s303, ownerKey: '' }]), '')

// The email
const html = R.pacerHtml(plan.emails[0], TODAY, SITE + '/')
eq('a button to each unit', plan.emails[0].filter(u => html.includes(`https://app.guesty.com/properties/${u.id}"`)).length, 3)
eq('a table for each unit', html.split('UNIT DETAILS').length - 1, 3)
ok('property and count in the intro', html.includes('three new listings') && html.includes('<strong>Harbor</strong> in Palm Bay'))
ok('the owner line is in it, the owners are not', html.includes('has a different owner.') && !/owner (one|two|three)/.test(html))
ok('never the Wi-Fi or the management fee', !html.includes('SECRETNET') && !html.includes('SECRETPASS') && !/management fee/i.test(html))
eq('only the unit live within a week is urgent', html.split('URGENT').length - 1, 0)
eq('urgent once it is a week away', R.pacerHtml(plan.emails[0], '2026-12-24', SITE).split('URGENT').length - 1, 1)
ok('comp of the same size', html.includes('Harbor 401, same 3BR layout') && !html.includes('Harbor 110'))
ok('minimum stay asks, and says what the building runs', html.includes('None set yet, please recommend one. Our other units here run 2 nights.'))
ok('logo and photo from the public address', html.includes(SITE + '/stay-logo-white.png') && html.includes(SITE + '/sig-jon-mcgill.png'))
ok('no dashes', !/[–—]/.test(html + R.pacerSubject(plan.emails[0], TODAY)))
ok('names are escaped', !R.pacerHtml([{ ...s306, name: '<b>x</b>' }], TODAY, SITE).includes('<b>x</b>'))
eq('subject, one unit', R.pacerSubject([s306], TODAY), 'New listing to price: Harbor 306, live December 31')
eq('subject, a property', R.pacerSubject(plan.emails[1], TODAY), 'New listings to price: Cottage 1, Cottage 2 and Cottage 1+2, live from January 2')

// A planned go-live that has gone by
const late = unit('Harbor 303', 'owner two', '2026-12-20'), lateHtml = R.pacerHtml([late], TODAY, SITE)
eq('a past date is not in the subject', R.pacerSubject([late], TODAY), 'New listing to price: Harbor 303')
ok('and is not given as the go-live date', !lateHtml.includes('going live') && lateHtml.includes('To be confirmed. It was planned for December 20, 2026.'))
ok('today still counts as a go-live date', R.pacerSubject([unit('Harbor 303', 'o', TODAY)], TODAY).endsWith('live December 23'))

// Picking
const rows = [
  { id: 'a', raw: { createdAt: '2026-12-16T10:00:00Z', active: true } },
  { id: 'b', raw: { createdAt: '2026-12-10T10:00:00Z', active: true } },
  { id: 'c', raw: { createdAt: '2026-12-16T12:00:00Z', active: false } },
  { id: 'd', raw: { createdAt: '2026-12-16T09:00:00Z', active: true } },
]
eq('only new, active, unsent, oldest first', R.pickNew(rows, '2026-12-15T00:00:00Z', { a: '2026-12-16' }), ['d'])
eq('nothing before it was turned on', R.pickNew(rows, '2026-12-17T00:00:00Z', {}), [])

// The launch check
const chk = (pl) => P.launchChecks(raw(), { breezeway: false, pricelabs: pl }).find(c => c.key === 'pricelabs')
ok('PriceLabs check fails until marked', chk(false).ok === false)
ok('PriceLabs check passes when marked', chk(true).ok === true)
ok('a swift-pix.com delivery page is accepted', !!P.deliveryUrl('https://listings.swift-pix.com/sites/rdaagglk/unbranded'))
console.log(`pacer-new-units: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
