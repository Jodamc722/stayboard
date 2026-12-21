// node --experimental-strip-types lib/__tests__/ship-quote.test.mjs
import { countryCode, addrProblem, shippoShipment, readRates, quoteFromRates, quoteHistoryLine, shipFrom, HUB_FROM } from '../ship-quote-rules.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; if (!ok) console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want)) }
eq('blank country is US', countryCode(''), 'US')
eq('USA is US', countryCode('U.S.A.'), 'US')
eq('Canada', countryCode('Canada'), 'CA')
eq('2-letter', countryCode('gb'), 'GB')
eq('unknown', countryCode('Narnia'), '')
const to = { name: 'Sam Lee', street: '120 Main St', city: 'Austin', state: 'TX', zip: '78701', country: 'US' }
eq('good to', addrProblem(to, 'to'), '')
eq('no zip', addrProblem({ ...to, zip: '' }, 'to'), 'The ship-to address needs a ZIP.')
eq('no street', addrProblem({ ...to, street: '' }, 'to'), 'The ship-to address needs a street.')
eq('null from', addrProblem(null, 'from'), 'The office address we ship from is not set yet.')
eq('abroad needs no ZIP', addrProblem({ ...to, zip: '', country: 'Canada', city: 'Toronto' }, 'to'), '')
const sh = shippoShipment({ from: HUB_FROM.Miami, to, lbs: 2, dims: [9, 6, 4] })
eq('shipment from', sh.address_from.zip, '33139')
eq('shipment to', [sh.address_to.name, sh.address_to.country], ['Sam Lee', 'US'])
eq('parcel', sh.parcels[0], { length: '9', width: '6', height: '4', distance_unit: 'in', weight: '2', mass_unit: 'lb' })
eq('sync', sh.async, false)
const rates = readRates({ rates: [
  { amount: '12.40', currency: 'USD', provider: 'UPS', servicelevel: { name: 'Ground' }, estimated_days: 4, object_id: 'r1' },
  { amount: '8.95', currency: 'USD', provider: 'USPS', servicelevel: { name: 'Ground Advantage' }, estimated_days: 3, object_id: 'r2' },
  { amount: '0', currency: 'USD', provider: 'X', servicelevel: { name: 'Free?' } },
  { amount: '9.10', currency: 'CAD', provider: 'Canada Post', servicelevel: { name: 'Reg' } },
  { amount: '10.20', currency: 'USD', provider: 'USPS', servicelevel: { name: 'Priority Mail' }, estimated_days: 2, object_id: 'r3' },
] })
eq('rates usd only, real, sorted', rates.map(r => r.amount), [8.95, 10.2, 12.4])
const q = quoteFromRates(rates, 20)
eq('cheapest + 20%', [q.provider, q.service, q.postage, q.markup, q.total], ['USPS', 'Ground Advantage', 8.95, 1.79, 10.74])
eq('two others', q.others.map(o => o.amount), [10.2, 12.4])
eq('no rates', quoteFromRates([], 20).ok, false)
const line = quoteHistoryLine(q, 'small box', 2)
eq('history has no zip', /\d{5}/.test(line), false)
eq('history line', line, '$8.95 USPS Ground Advantage (small box, 2 lb) + 20% for our time $1.79 = $10.74 — live carrier quote')
eq('hub Broward = Eden', shipFrom('Broward', null).street, '3020 Seville Street')
eq('hub North = Eden', shipFrom('North', null).zip, '33304')
eq('unknown market -> Miami', shipFrom('', null).zip, '33139')
eq('override wins', shipFrom('Miami', { Miami: { street: '1 Office Rd', city: 'Miami', state: 'FL', zip: '33130' } }).zip, '33130')
console.log('ship-quote: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
