// node lib/__tests__/lost-found-ship.test.mjs
// THE SHIPPING ESTIMATE WITH OUR MARKUP (lib/lost-found-ship.ts): zone by distance from South Florida, postage by
// package, 20% on top unless the setting says otherwise.
const S = await import('../lost-found-ship.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('Miami ZIP is local', S.zoneFor(S.milesBetween({ lat: 26, lng: -80.2 }, S.zipPlace('33132')), 'FL'), 1)
eq('Jacksonville is zone 4', S.zoneFor(S.milesBetween({ lat: 26, lng: -80.2 }, S.zipPlace('32202')), 'FL'), 4)
eq('New York is zone 6', S.zoneFor(S.milesBetween({ lat: 26, lng: -80.2 }, S.zipPlace('10001')), 'NY'), 6)
eq('Los Angeles is zone 8', S.zoneFor(S.milesBetween({ lat: 26, lng: -80.2 }, S.zipPlace('90012')), 'CA'), 8)
eq('Hawaii is zone 9', S.zoneFor(5000, 'HI'), 9)
eq('unknown ZIP', S.zipPlace('00000'), null)

const e = S.estimateShipping({ zip: '10001', pkg: 'small' })
ok('estimate ok', e.ok)
eq('small box to NY', [e.lbs, e.zone, e.postage, e.markupPct, e.markup, e.total], [2, 6, 12.65, 20, 2.53, 15.18])
const m = S.estimateShipping({ zip: '10001', pkg: 'small', markupPct: 30 })
eq('markup setting', [m.markup, m.total], [3.8, 16.45])
eq('weight edited', S.estimateShipping({ zip: '33132', pkg: 'envelope', lbs: 0.9 }).postage, 7.75)
eq('large box billed by size', S.estimateShipping({ zip: '33132', pkg: 'large', lbs: 4 }).billable, 13)
ok('abroad refused', !S.estimateShipping({ zip: 'M5V', country: 'Canada', pkg: 'small' }).ok)
ok('no zip refused', !S.estimateShipping({ zip: '', pkg: 'small' }).ok)
ok('too heavy refused', !S.estimateShipping({ zip: '33132', pkg: 'large', lbs: 80 }).ok)
eq('bad markup falls back', S.cleanMarkup('abc'), 20)
eq('zip from ship_to', S.zipFromShipTo('Ana, 12 Elm St, Austin, TX 78701'), '78701')

console.log(`lost-found-ship: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
