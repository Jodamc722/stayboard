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

// Amenity photos
ok('pool is an amenity', R.isAmenityCaption('Resort-style pool'))
ok('gym is an amenity', R.isAmenityCaption('Fitness center'))
ok('lobby is an amenity', R.isAmenityCaption('Lobby'))
ok('bedroom is not', !R.isAmenityCaption('Primary bedroom'))
ok('a pool view from the balcony is not', !R.isAmenityCaption('Pool view from the balcony'))
ok('no caption is not', !R.isAmenityCaption(''))
ok('kitchen is not', !R.isAmenityCaption('Kitchen with bar seating'))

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
const raw = { prices: { cleaningFee: 130, basePrice: 180 }, taxes: [{ type: 'x' }], wifiName: 'SECRETNET', wifiPassword: 'hunter2', checkInInstructions: 'Door code 4821', houseManual: 'x', publicDescription: { houseRules: 'No parties' }, pictures: Array.from({ length: 28 }, () => ({ caption: 'c' })), owners: ['o'], integrations: [{ platform: 'googleVacationRentals' }] }
const lc = R.launchChecks(raw, { breezeway: true })
ok('all pass for a ready listing', lc.every(c => c.ok))
ok('no values leak', !/SECRETNET|hunter2|4821/.test(JSON.stringify(lc)))
eq('house rules over 600 fail', R.launchChecks({ ...raw, publicDescription: { houseRules: 'x'.repeat(601) } }, { breezeway: true }).find(c => c.key === 'rules').ok, false)
eq('missing Wi-Fi password fails', R.launchChecks({ ...raw, wifiPassword: '' }, { breezeway: true }).find(c => c.key === 'wifi').ok, false)
eq('a channel fails the last check', R.launchChecks({ ...raw, integrations: [{ platform: 'airbnb2' }] }, { breezeway: true }).find(c => c.key === 'channels').ok, false)
eq('account taxes count', R.launchChecks({ ...raw, taxes: [], useAccountTaxes: true }, { breezeway: true }).find(c => c.key === 'taxes').ok, true)

console.log(`photo-import: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
