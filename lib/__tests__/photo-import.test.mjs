// node lib/__tests__/photo-import.test.mjs
// NEW-UNIT PHOTO IMPORT (lib/photo-import-rules.ts)
const R = await import('../photo-import-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Links
ok('an Aryeo page is accepted', !!R.deliveryUrl('https://stay.aryeo.com/sites/abc/unbranded'))
ok('a SwiftPix page is accepted', !!R.deliveryUrl('https://www.swiftpix.com/delivery/123'))
ok('http is refused', R.deliveryUrl('http://stay.aryeo.com/x') === null)
ok('another host is refused', R.deliveryUrl('https://aryeo.com.evil.net/x') === null)
ok('a port is refused', R.deliveryUrl('https://stay.aryeo.com:8443/x') === null)
ok('credentials in the link are refused', R.deliveryUrl('https://u:p@stay.aryeo.com/x') === null)
ok('localhost is refused', R.deliveryUrl('https://localhost/x') === null && R.imageUrl('https://169.254.169.254/a.jpg') === null)
ok('a CDN jpg is an image', !!R.imageUrl('https://d1x.cloudfront.net/listings/1/photo.jpg'))
ok('a CDN html is not', R.imageUrl('https://d1x.cloudfront.net/listings/1/page.html') === null)

const html = `<html><meta property="og:image" content="https://cdn.aryeo.com/a/cover.jpg">
<img src="https://cdn.aryeo.com/a/1-thumb.jpg"><a href="https://cdn.aryeo.com/a/1.jpg">1</a>
<img src="/a/2.jpg"><img srcset="https://cdn.aryeo.com/a/3.jpg?w=400 400w, https://cdn.aryeo.com/a/3.jpg?w=2000 2000w">
<img src="https://evil.example/x.jpg"><img src="data:image/png;base64,AAAA"></html>`
const got = R.parseImageLinks(html, 'https://stay.aryeo.com/sites/abc')
ok('full size kept over the thumbnail', got.includes('https://cdn.aryeo.com/a/1.jpg') && !got.includes('https://cdn.aryeo.com/a/1-thumb.jpg'))
ok('relative links resolve on the delivery host', got.includes('https://stay.aryeo.com/a/2.jpg'))
ok('og:image is taken', got.includes('https://cdn.aryeo.com/a/cover.jpg'))
ok('other hosts and data urls are dropped', !got.some(u => /evil|data:/.test(u)))
ok('at most MAX_IMPORT', R.parseImageLinks(Array.from({ length: 80 }, (_, i) => `<img src="https://cdn.aryeo.com/p/${i}.jpg">`).join(''), 'https://x.aryeo.com/').length === R.MAX_IMPORT)

// Full size, never the preview (Amrit 1101, 2026-12-17: the page's previews went to Guesty at 300x200)
const PREVIEW = 'https://aryeo.com/cdn-cgi/image/width=600,height=350,quality=72,format=auto/https://cdn.aryeo.com/listings/3100-n-ocean-dr-31699325/resized/large/large-01a27aea-169b-7568-b63b-6cfdc58a5cf2.jpeg'
const ORIGINAL = 'https://cdn.aryeo.com/listings/3100-n-ocean-dr-31699325/01a27aea-169b-7568-b63b-6cfdc58a5cf2.jpeg'
eq('a resizer preview becomes the original', R.fullSizeUrl(PREVIEW), ORIGINAL)
eq('a resized/large link becomes the original', R.fullSizeUrl('https://cdn.aryeo.com/listings/3100-n-ocean-dr-31699325/resized/large/large-01a27aea-169b-7568-b63b-6cfdc58a5cf2.jpeg'), ORIGINAL)
eq('an original stays as it is', R.fullSizeUrl(ORIGINAL), ORIGINAL)
eq('a plain CDN photo stays as it is', R.fullSizeUrl('https://d1x.cloudfront.net/listings/1/photo.jpg'), 'https://d1x.cloudfront.net/listings/1/photo.jpg')
eq('a resizer wrapping another host is not followed', R.fullSizeUrl('https://aryeo.com/cdn-cgi/image/width=600/https://evil.example/a.jpg'), 'https://aryeo.com/cdn-cgi/image/width=600/https://evil.example/a.jpg')
ok('the delivery page preview is found and upgrades to the original', R.parseImageLinks(`<img src="${PREVIEW.replace(/&/g, '&amp;')}">`, 'https://listings.swift-pix.com/listings/x/download-center').map(R.fullSizeUrl).includes(ORIGINAL))
ok('the photographer logo is not a unit photo', R.parseImageLinks('<meta property="og:image" content="https://www.aryeo.com/cdn-cgi/image/width=1200,format=png/https://aryeo.sfo2.cdn.digitaloceanspaces.com/company_media/0195/logo.png">', 'https://listings.swift-pix.com/x').length === 0)
ok('300x200 is refused', !R.bigEnough(300, 200))
ok('a 133x200 vertical is refused', !R.bigEnough(133, 200))
ok('6000x4000 passes', R.bigEnough(6000, 4000))
ok('a 4000x6000 vertical passes', R.bigEnough(4000, 6000))
ok('1024x683 passes', R.bigEnough(1024, 683))
ok('no size is refused', !R.bigEnough(undefined, null))

// Amenity photos
ok('pool is an amenity', R.isAmenityCaption('Resort-style pool'))
ok('gym is an amenity', R.isAmenityCaption('Fitness center'))
ok('lobby is an amenity', R.isAmenityCaption('Lobby'))
ok('bedroom is not', !R.isAmenityCaption('Primary bedroom'))
ok('a pool view from the balcony is not', !R.isAmenityCaption('Pool view from the balcony'))
ok('no caption is not', !R.isAmenityCaption(''))
ok('kitchen is not', !R.isAmenityCaption('Kitchen with bar seating'))
ok('a private garden courtyard is not', !R.isAmenityCaption('Garden courtyard with trimmed hedges, flowering plants and a small green seating area'))
ok('a private courtyard is not', !R.isAmenityCaption('Private courtyard with a white outdoor sofa'))
ok('the building exterior is', R.isAmenityCaption('Building exterior from the street'))
eq('unit numbers come off copied captions', R.cleanCaption('Pool at Capri 115, steps from unit 115'), 'Pool at Capri, steps from')
eq('nickname 1BR', R.nicknameBedrooms('Capri 102 - 1BR'), 1)
eq('nickname Studio', R.nicknameBedrooms('Capri 102 - Studio'), 0)
eq('nickname Suite', R.nicknameBedrooms('Eden 1204 - Suite'), 0)
eq('nickname unknown', R.nicknameBedrooms('Capri 102'), null)
eq('unit number', R.unitNumberOf('Capri 101 - 1BR'), '101')

// Channels and the guard
eq('Google VR does not count', R.majorChannels([{ platform: 'googleVacationRentals' }]), [])
eq('Airbnb counts', R.majorChannels([{ platform: 'airbnb2' }, { platform: 'googleVacationRentals' }]), ['airbnb2'])
eq('the channel key alone counts', R.majorChannels([{ bookingCom: { status: 'COMPLETED' } }]), ['bookingCom'])
eq('before the live date, no channels: allowed', R.pushBlock({ channels: [], liveDate: '2026-12-20', today: '2026-12-10' }), '')
ok('a channel blocks', /connected/.test(R.pushBlock({ channels: ['airbnb2'], liveDate: '2026-12-20', today: '2026-12-10' })))
ok('live date today blocks', /has come/.test(R.pushBlock({ channels: [], liveDate: '2026-12-10', today: '2026-12-10' })))
ok('no live date blocks', /no live date/.test(R.pushBlock({ channels: [], liveDate: null, today: '2026-12-10' })))

// Pictures
const pics = R.picturesFor(['https://h/1.jpg', 'https://h/2.jpg', 'https://h/1.jpg'], [{ url: 'https://g/pool.jpg', caption: 'Pool' }, { url: 'https://g/bed.jpg', caption: 'Bedroom' }])
eq('own first, deduped, then amenities only', pics.map(p => p.original), ['https://h/1.jpg', 'https://h/2.jpg', 'https://g/pool.jpg'])

// Launch checks: yes/no only, never a value
const SELF = 'aaaaaaaaaaaaaaaaaaaaaaaa', SIB = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const raw = { _id: SELF, nickname: 'Capri 101 - 1BR', bedrooms: 1, title: 'Bright 1BR', address: { full: '100 Main St, Capri 101' }, accommodates: 2, listingRooms: [{ beds: [{ type: 'QUEEN_BED', quantity: 1 }] }],
  customFields: [{ fieldId: R.DOOR_CODE_FIELD, value: '4821' }, { fieldId: R.PROGRAM_CODE_FIELD, value: '9911' }],
  prices: { cleaningFee: 130, basePrice: 180 }, taxes: [{ type: 'x' }], wifiName: 'SECRETNET', wifiPassword: 'hunter2', checkInInstructions: 'Door code 4821', houseManual: 'x', publicDescription: { houseRules: 'x'.repeat(500) }, pictures: Array.from({ length: 28 }, (_, i) => ({ caption: 'c', original: 'https://assets.guesty.com/x/' + SELF + '/' + i })), owners: ['o'], integrations: [{ platform: 'googleVacationRentals' }] }
const X = { breezeway: true, pricelabs: true, siblingIds: [SIB], siblingUnits: ['115', '101'], siblingHasProgram: true, titleTaken: false }
const lc = R.launchChecks(raw, X)
const chk = (r, k, x = X) => R.launchChecks(r, x).find(c => c.key === k)
ok('all pass for a ready listing', lc.every(c => c.ok))
ok('no values leak', !/SECRETNET|hunter2|4821|9911/.test(JSON.stringify(lc)))
const longRules = { ...raw, publicDescription: { houseRules: 'x'.repeat(4000) } }
eq('house rules over 600 characters fail', chk(longRules, 'rules').ok, false)
eq('over 600: the note gives the length', chk(longRules, 'rules').note, '4000 characters')
eq('600 exactly passes', chk({ ...raw, publicDescription: { houseRules: 'x'.repeat(600) } }, 'rules').ok, true)
eq('empty house rules fail', chk({ ...raw, publicDescription: { houseRules: '' } }, 'rules').ok, false)
eq('missing Wi-Fi password fails', chk({ ...raw, wifiPassword: '' }, 'wifi').ok, false)
eq('a channel fails the last check', chk({ ...raw, integrations: [{ platform: 'airbnb2' }] }, 'channels').ok, false)
eq('account taxes count, marked', (({ ok, note }) => ({ ok, note }))(chk({ ...raw, taxes: [], useAccountTaxes: true }, 'taxes')), { ok: true, note: 'account default' })
eq('listing taxes marked', chk(raw, 'taxes').note, 'listing-specific')
eq('no door code fails', chk({ ...raw, customFields: [] }, 'door').ok, false)
eq('program code checked when the building uses one', chk({ ...raw, customFields: [{ fieldId: R.DOOR_CODE_FIELD, value: '1' }] }, 'program').ok, false)
eq('program code not asked when no sibling has one', chk(raw, 'program', { ...X, siblingHasProgram: false }), undefined)
eq('studio nickname on a 1-bedroom fails', chk({ ...raw, nickname: 'Capri 101 - Studio' }, 'nickname').ok, false)
eq('address naming a sibling fails', chk({ ...raw, address: { full: '100 Main St, Capri 115' } }, 'address').ok, false)
eq('address naming this unit passes', chk(raw, 'address').ok, true)
eq('a taken title fails', chk(raw, 'title', { ...X, titleTaken: true }).ok, false)
const copiedRaw = { ...raw, pictures: [...raw.pictures.slice(0, 26), { caption: 'Bedroom', original: 'https://assets.guesty.com/x/' + SIB + '/1' }, { caption: 'Pool', original: 'https://assets.guesty.com/x/' + SIB + '/2' }] }
eq('a sibling interior photo fails, its pool photo does not', (({ ok, note }) => ({ ok, note }))(chk(copiedRaw, 'copied')), { ok: false, note: '1 copied' })
eq('5 guests on 2 beds fails', chk({ ...raw, accommodates: 5, listingRooms: [{ beds: [{ quantity: 2 }] }] }, 'guests').ok, false)
eq('4 guests on 2 beds passes', chk({ ...raw, accommodates: 4, listingRooms: [{ beds: [{ quantity: 2 }] }] }, 'guests').ok, true)

console.log(`photo-import: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
