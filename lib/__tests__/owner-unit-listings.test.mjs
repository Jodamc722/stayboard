// node lib/__tests__/owner-unit-listings.test.mjs
// EACH UNIT ITS OWN GUESTY LISTING (Jon via Remy, 2026-12-09).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const L = await import('../owner-onboard-listings.ts')
const O = await import('../owner-onboard.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }

const g = (id, building, unit, nickname, active = true) => ({ id, building, unit, nickname, active })
const all = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => g('ss' + n + 'aaaaaa', 'Surfside', String(n), `Surfside ${n} - Studio`)),
  g('ss9aaaaaa', 'Surfside', '9', 'Surfside 9 - 2BR'),
  ...[1, 2, 3, 4, 5].map(n => g('mr' + n + 'aaaaaa', '2023', String(n), `2023/${n}`)),
  g('mr6aaaaaa', '2023', '6', '2023/6 - 2BR'),
  g('elx2aaaaaa', 'Elser', '2', 'Elser 2'),
  g('old3aaaaaa', 'Surfside', '3', 'Surfside 3 old', false),
]

ok('listing ids: Guesty hex kept', L.cleanListingId('6ae3acdd29ef970012926d77') === '6ae3acdd29ef970012926d77')
ok('listing ids: junk dropped', L.cleanListingId('../x') === '' && L.cleanListingId(42) === '' && L.cleanListingId('') === '')
ok('cleanHome keeps a listing id', O.cleanHome({ unit: '2', listingId: 'ss2aaaaaa' }).listingId === 'ss2aaaaaa')
ok('cleanHome drops a bad one', !('listingId' in O.cleanHome({ unit: '2', listingId: 'x y' })))
ok('cleanHome without one has none', !('listingId' in O.cleanHome({ unit: '2' })))

ok('first unit falls back to the link listing', L.unitListing('ss1aaaaaa', { unit: '' }, 0) === 'ss1aaaaaa')
ok('later units do not', L.unitListing('ss1aaaaaa', { unit: '2' }, 1) === '')
ok('a unit\'s own wins', L.unitListing('ss1aaaaaa', { unit: '', listingId: 'ss9aaaaaa' }, 0) === 'ss9aaaaaa')

const ss = L.listingsFor('Surfside', all)
ok('Surfside: its 9 listings plus the inactive one', ss.length === 10 && ss.every(l => l.building === 'Surfside'))
ok('2023 Miami Road: the 2023 building only', L.listingsFor('2023 Miami Road', all).length === 6)
ok('generic words do not match everything', L.listingsFor('Street Road', all).length === 0)
ok('empty property matches nothing', L.listingsFor('', all).length === 0)

ok('unit keys', L.unitKey('Surfside 2') === '2' && L.unitKey('2023/6') === '6' && L.unitKey('PH4') === 'ph4' && L.unitKey('') === '')

// Taylor Levy: Surfside 1 on the link, units "", "Surfside 2" … "Surfside 9"
const taylor = [{ unit: '' }, ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ unit: 'Surfside ' + n }))]
const m1 = L.matchUnits(taylor, 'ss1aaaaaa', 'Surfside', all)
ok('Surfside 2 to 9 each find their listing', m1.length === 8 && m1.every(m => m.listingId === 'ss' + (m.index + 1) + 'aaaaaa'))
ok('the inactive Surfside 3 is never picked', !m1.some(m => m.listingId === 'old3aaaaaa'))
ok('nicknames come back for the preview', m1[0].nickname === 'Surfside 2 - Studio')
ok('unit 1 already attached is left alone', !m1.some(m => m.index === 0))

// Aron Goldstein: 2023 Miami Road, six units numbered 1 to 6, no link listing
const aron = [1, 2, 3, 4, 5, 6].map(n => ({ unit: String(n) }))
const m2 = L.matchUnits(aron, '', '2023 Miami Road', all)
ok('2023/1 to 6 all match, the first included', m2.length === 6 && m2[0].index === 0 && m2[0].listingId === 'mr1aaaaaa' && m2[5].listingId === 'mr6aaaaaa')

// blank labels on several units fall back to their order
const m3 = L.matchUnits([{ unit: '' }, { unit: '' }], '', '2023 Miami Road', all)
ok('blank labels use the unit order', m3.length === 2 && m3[1].listingId === 'mr2aaaaaa')
ok('one blank unit with nothing to go on is left for a person', L.matchUnits([{ unit: '' }], '', 'Surfside', all).length === 0)
ok('a listing already on another unit is not reused', L.matchUnits([{ unit: '2', listingId: 'ss2aaaaaa' }, { unit: '2' }], '', 'Surfside', all).length === 0)
ok('two possible listings: left for a person', L.matchUnits([{ unit: '5' }], '', 'Surfside', [...all, g('dupe5aaaa', 'Surfside', '5', 'Surfside 5 - copy')]).length === 0)
ok('an unknown property matches nothing', L.matchUnits(aron, '', 'Nowhere Towers', all).length === 0)

// the owner portal cannot set or clear a listing
const before = [{ uid: 'aaaa', unit: '1', listingId: 'mr1aaaaaa' }, { uid: 'bbbb', unit: '2', listingId: 'mr2aaaaaa' }]
const kept = L.keepListings(before, [{ uid: 'aaaa', unit: '1' }, { uid: 'bbbb', unit: '2', listingId: 'evil12345' }, { uid: 'cccc', unit: '3', listingId: 'mr3aaaaaa' }])
ok('owner save keeps the team\'s listings', kept[0].listingId === 'mr1aaaaaa' && kept[1].listingId === 'mr2aaaaaa')
ok('owner cannot add one to a new unit', !('listingId' in kept[2]))
ok('without uids, same place', L.keepListings([{ unit: '1', listingId: 'mr1aaaaaa' }], [{ unit: 'one' }])[0].listingId === 'mr1aaaaaa')

console.log(`owner-unit-listings: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
