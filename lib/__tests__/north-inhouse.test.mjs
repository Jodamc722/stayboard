// node lib/__tests__/north-inhouse.test.mjs
// NORTH IS OUR OWN CREW'S MARKET (Jon, 2026-12-07: "fix north tag and lucerne, capri and Boynton. We do
// them inhouse now"). Vendor is a fact about a building, not about a market: Capri, Lucerne and Boynton
// (its listings are named Surfside) are ours; Amrit, Park Towers and Botanica are still a vendor's.
const S = await import('../segments.ts')
const P = await import('../ops-presets.ts')
const C = await import('../clean-rates.ts')
const W = await import('../schedule-study-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// The building table.
eq('Capri, Lucerne and Surfside are in North', [S.marketOf('Capri', 'Lake Worth Beach', 'Capri 114 - Suite'), S.marketOf('101', 'Lake Worth Beach', '101/2 Lucerne - STU'), S.marketOf('Surfside', 'Boynton Beach', 'Surfside 9 - 2BR')], ['North', 'North', 'North'])
eq('and none of them is a vendor building', [S.isVendorManaged('Capri', 'Capri 114 - Suite'), S.isVendorManaged('101', '101/2 Lucerne - STU'), S.isVendorManaged('Surfside', 'Surfside 1 - Studio')], [false, false, false])
// Park Towers came in house 2026-12-22 (Jon); 12-30: "The only vendor that cleans as of today is Amrit" (Botanica is the hotel's own staff).
eq('Amrit and Botanica still are, Park Towers is ours', [S.isVendorManaged('Amrit', 'Amrit 1205 - 2BR'), S.isVendorManaged('', 'PT 1203'), S.isVendorManaged('Botanica', 'Botanica 1106')], [true, false, true])
eq('Boynton has one building name, however it is written', [S.buildingOf('Surfside', 'Surfside 3 - Studio'), S.buildingOf('', 'Boynton Beach cottage')], ['Surfside', 'Surfside'])
eq('a Capri pair is still Capri', S.buildingOf('Capri 115/116', 'Capri 115/116'), 'Capri')
const known = Object.fromEntries(S.KNOWN_BUILDINGS.map(b => [b.label, b]))
eq('the known buildings say the same', ['Capri', 'Lucerne', 'Surfside', 'Amrit'].map(l => [known[l]?.market, known[l]?.vendor]), [['North', false], ['North', false], ['North', false], ['North', true]])

// The vendor registry: off means in house.
const reg = P.mergePresets(null).vendorBuildings
const VR = P.vendorRegex(reg)
eq('Capri and Lucerne are switched off as vendor buildings, and kept on the list', ['capri', 'lucerne'].map(id => reg.find(v => v.id === id)?.enabled), [false, false])
eq('so nothing of theirs reads as vendor work', ['Capri 114 - Suite', '101/2 Lucerne - STU', 'Lucenre 3', 'Surfside 2 - Studio'].map(u => VR.test(u)), [false, false, false, false])
eq('Amrit and Botanica still do, Park Towers does not', ['Amrit 1205 - 2BR', 'PT 1203', 'Park Towers 904', 'Botanica 1106'].map(u => VR.test(u)), [true, false, false, true])
eq('no vendor company cleans Capri or Lucerne', [P.vendorCompanyOf(reg, 'Capri 211 - 1BR'), P.vendorCompanyOf(reg, '101 Lucerne FULL 4BR')], [null, null])
eq('Opal still cleans Amrit; Park Towers has no vendor today', [P.vendorCompanyOf(reg, 'Amrit 1205'), P.vendorCompanyOf(reg, 'PT 1203')], ['Opal Works', null])
ok('a saved setting can still switch a building back on', P.vendorRegex(P.mergePresets({ vendorBuildings: [{ id: 'capri', label: 'Capri', terms: ['capri'], enabled: true }] }).vendorBuildings).test('Capri 114'))
eq('only an enabled building is handed to a vendor account', reg.filter(v => v.enabled && v.assignTo).map(v => v.id), ['amrit'])

// History is not rewritten: a report about days before the switch still reads them as the vendor's.
const capriRow = reg.find(v => v.id === 'capri')
eq('the day our crew took over is on the row', [capriRow.inHouseFrom, reg.find(v => v.id === 'lucerne').inHouseFrom], ['2026-12-07', '2026-12-07'])
eq('a vendor building before that day, ours from it', [P.vendorOn(capriRow, '2026-11-30'), P.vendorOn(capriRow, '2026-12-06'), P.vendorOn(capriRow, '2026-12-07'), P.vendorOn(capriRow, '2026-12-20'), P.vendorOn(capriRow)], [true, true, false, false, false])
eq('a report that starts in November reads Capri as vendor work', [P.vendorRegex(reg, '2026-11-08').test('Capri 114 - Suite'), P.vendorRegex(reg, '2026-11-08').test('101/2 Lucerne - STU')], [true, true])
eq('one that starts on or after the day does not', [P.vendorRegex(reg, '2026-12-07').test('Capri 114 - Suite'), P.vendorRegex(reg, '2027-01-01').test('101/2 Lucerne - STU')], [false, false])
eq('Surfside was never a vendor building, in any month', P.vendorRegex(reg, '2026-10-01').test('Surfside 2 - Studio'), false)
eq('a building still switched on is a vendor building on every day', [P.vendorRegex(reg, '2026-10-01').test('Amrit 1205'), P.vendorRegex(reg, '2027-06-01').test('Amrit 1205')], [true, true])
eq('Park Towers reads as Probol\'s only before it came in house', [P.vendorRegex(reg, '2026-12-01').test('PT 1203'), P.vendorRegex(reg, '2027-06-01').test('PT 1203')], [true, false])
ok('a saved row with no date keeps the code date for its building', P.mergePresets({ vendorBuildings: [{ id: 'capri', label: 'Capri', terms: ['capri'], enabled: false }] }).vendorBuildings[0].inHouseFrom === '2026-12-07')
ok('a saved date wins', P.mergePresets({ vendorBuildings: [{ id: 'capri', label: 'Capri', terms: ['capri'], enabled: false, inHouseFrom: '2026-12-01' }] }).vendorBuildings[0].inHouseFrom === '2026-12-01')

// A vendor's account is the vendor wherever it worked.
eq('the Opal Works account, however Breezeway prints it', ['Opal Works Opal Works', 'opal works', 'Opal  Works'].map(n => P.vendorAccountOf(reg, n)), ['Opal Works', 'Opal Works', 'Opal Works'])
eq('one of our cleaners is not an account', ['Dana Example', 'Opal', '', null].map(n => P.vendorAccountOf(reg, n)), [null, null, null, null])

// The labor KPI: an in-house clean carries our crew's hours.
const rates = C.resolveCleanRates(null)
const price = (building, name, bedrooms) => C.priceClean(rates, { building, name, bedrooms })
const capri = price('Capri', 'Capri 114 - Suite', 0), luc = price('101', '101/2 Lucerne - STU', 0), surf = price('Surfside', 'Surfside 9 - 2BR', 2), amrit = price('Amrit', 'Amrit 1205 - 2BR', 2)
eq('Capri and Lucerne are no longer outsourced', [capri.outsourced, luc.outsourced], [false, false])
ok('and their cleans carry hours', capri.hours > 0 && luc.hours > 0)
eq('a Surfside unit is priced on the Boynton row', [surf.building, surf.source, surf.outsourced], ['Boynton', 'building', false])
eq('Amrit and Park Towers are still outsourced', [amrit.outsourced, price('', 'PT 1203', 1).outsourced], [true, true])

// The schedule study and drafts.
eq('North is one of the in-house markets', W.IN_HOUSE, ['Miami', 'Broward', 'North'])


// THE VENDOR LIST NEVER MAKES AN IN-HOUSE BUILDING A VENDOR'S (Jon, 2026-12-30: "We currently clean all of
// Capri, Lucerne, and Boynton in-house. The only vendor that cleans as of today is Amrit.")
const vreg = [
  { key: 'fix-it', label: 'Sample Handyman LLC', buildings: ['Capri', 'Lucerne'], notes: 'Handyman (drywall, plumbing).' },
  { key: 'lock', label: 'Sample Locksmith', buildings: ['Capri'], notes: 'Locksmith, 24/7.' },
  { key: 'sparkle', label: 'Sample Cleaning Co', buildings: ['Capri', 'Lucerne', 'Surfside', 'Harbor View'], notes: 'Cleaning company.' },
  { key: 'maids', label: 'Sample Maids', buildings: ['Park Towers'], notes: 'Housekeeping agency.' },
  { key: 'gone', label: 'Old Cleaning', buildings: ['Harbor View'], notes: '', active: false },
]
const rows = P.registryVendorRows(P.DEFAULT_VENDOR_BUILDINGS, vreg)
eq('handymen and locksmiths never become vendor buildings', rows.some(r => r.id === 'vendor:fix-it' || r.id === 'vendor:lock'), false)
eq('a cleaning company keeps only buildings no preset decides', rows.map(r => [r.id, r.wordTerms]), [['vendor:sparkle', ['Surfside', 'Harbor View']]])
eq('Park Towers is decided by its own in-house row', rows.some(r => r.id === 'vendor:maids'), false)
eq('inactive vendors stay out', rows.some(r => r.id === 'vendor:gone'), false)
eq('Capri and Lucerne still read in-house with the handymen merged', (() => { const all = [...P.DEFAULT_VENDOR_BUILDINGS, ...P.registryVendorRows(P.DEFAULT_VENDOR_BUILDINGS, vreg.slice(0, 2))]; const re = P.vendorRegex(all); return [re.test('Capri 114 - Suite'), re.test('101/2 Lucerne - STU'), re.test('Amrit 1205 - 2BR')] })(), [false, false, true])

console.log(`north in house: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
