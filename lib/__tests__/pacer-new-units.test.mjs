// node lib/__tests__/pacer-new-units.test.mjs
// NEW UNITS TO PACER (lib/pacer-new-units-rules.ts) and the PriceLabs launch check (lib/photo-import-rules.ts)
const R = await import('../pacer-new-units-rules.ts')
const P = await import('../photo-import-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const raw = {
  _id: '6b233349aafdd100139dc2d8', nickname: 'Amrit 1101 - 2BR', title: 'Oceanfront 2BR', active: true, createdAt: '2026-12-17T00:56:40.915Z',
  address: { full: '3100 North Ocean Drive, 33404 Riviera Beach', unit: '1101 H' }, propertyType: 'Other', bedrooms: 2, bathrooms: 2.5, accommodates: 4,
  areaSquareFeet: '10763.91', listingRooms: [{ beds: [{ type: 'KING_BED', quantity: 1 }] }, { beds: [{ type: 'QUEEN_BED', quantity: 1 }] }, { beds: [] }],
  prices: { basePrice: 2000, weekendBasePrice: 2000, cleaningFee: 299, extraPersonFee: 0, guestsIncludedInRegularFee: 1, weeklyPriceFactor: 0.93, monthlyPriceFactor: 0.9 },
  terms: { minNights: 1, maxNights: 365 }, useAccountTaxes: true, integrations: [], markups: {},
  wifiName: 'SECRETNET', wifiPassword: 'SECRETPASS',
}
const ob = { ownerName: 'Nick Lossia', liveDate: '2027-01-04', fee: 15, home: { sqft: 1400, bedrooms: 2, bathrooms: 2, guests: 4, beds: { King: 1, Queen: 2 }, parking: 'Valet' } }
const u = R.pacerUnit({ id: raw._id, nickname: raw.nickname, building: 'Amrit', raw }, { pricelabs: false, onboard: ob, comps: [{ nickname: 'Amrit 1205 - 2BR', bedrooms: 2, basePrice: 1200, cleaningFee: 299, minNights: 1 }] })
eq('beds by room', u.beds, 'King, Queen · 2 beds')
eq('weekly discount', u.weeklyDiscount, 7)
eq('monthly discount', u.monthlyDiscount, 10)
ok('flags PriceLabs not set up', u.flags.some(f => /PriceLabs/.test(f)))
ok('flags the bogus square feet', u.flags.some(f => /Square feet/.test(f)))
ok('no live-date flag when it is set', !u.flags.some(f => /live date/.test(f)))
const html = R.pacerHtml([u], '2026-12-16')
ok('email has the management fee', html.includes('15% of revenue'))
ok('email has the cleaning fee', html.includes('$299'))
ok('email has the live date', html.includes('Jan 4, 2027'))
ok('email has the comp', html.includes('Amrit 1205 - 2BR'))
ok('email never has the Wi-Fi', !html.includes('SECRETNET') && !html.includes('SECRETPASS'))
ok('names are escaped', !R.pacerHtml([{ ...u, nickname: '<b>x</b>' }], '2026-12-16').includes('<b>x</b>'))
eq('subject, one unit', R.pacerSubject([u], '2026-12-16'), 'New unit for pricing review: Amrit 1101 - 2BR')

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
const chk = (pl) => P.launchChecks(raw, { breezeway: false, pricelabs: pl }).find(c => c.key === 'pricelabs')
ok('PriceLabs check fails until marked', chk(false).ok === false)
ok('PriceLabs check passes when marked', chk(true).ok === true)
ok('a swift-pix.com delivery page is accepted', !!P.deliveryUrl('https://listings.swift-pix.com/sites/rdaagglk/unbranded'))

eq('created day is Eastern', R.etDay('2026-12-17T00:56:40.915Z'), '2026-12-16')
ok('says today only for today\'s listings', R.pacerHtml([u], '2026-12-16').includes('today (Dec 16, 2026)') && !R.pacerHtml([u], '2026-12-18').includes('today ('))
eq('24h to 12h', R.clock('16:00'), '4:00 PM')
console.log(`pacer-new-units: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
