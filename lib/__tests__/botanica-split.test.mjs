// node --experimental-strip-types lib/__tests__/botanica-split.test.mjs
// Botanica = Airbnb (Jon 2026-12-21; lib/garden/botanica-rule + lib/garden/segment-stays). Fake data only.
// segment-stays imports './botanica-rule' without an extension (Next resolves it); let node do the same here.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const R = await import('../garden/botanica-rule.ts')
const S = await import('../garden/segment-stays.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// The channel rule
eq('Airbnb sources are Botanica', ['Airbnb (API)', 'airbnb2', 'Airbnb'].map(R.isBotanicaSource), [true, true, true])
eq('HotelTonight and every other channel are not', ['HotelTonight', 'Hotel Tonight (Airbnb)', 'Expedia', 'Booking.com', 'Walk-In', '', null].map(R.isBotanicaSource), [false, false, false, false, false, false, false])

// Cloudbeds stays
const cb = { id: 'C1', status: 'confirmed', guest_name: 'Pat Fake', check_in: '2026-12-10', check_out: '2026-12-13', nights: 3, total: 380, room_revenue: 320, taxes_fees: 60, source: 'HotelTonight', room_names: ['6104'], lines: [], tpi: 'HT123' }
const ht = S.fromCb(cb)
eq('a HotelTonight booking on a Botanica room number is the Garden\'s', [ht.parts[0].room, ht.parts[0].segment], ['6104', 'garden'])
eq('Garden money stays room revenue alone', [ht.total, ht.rent, ht.fees], [320, 320, 0])
const ab = S.fromCb({ ...cb, id: 'C2', source: 'Airbnb (API)', room_names: ['4109'], tpi: 'HMFAKE1' })
eq('an Airbnb booking on a virtual room is Botanica\'s', ab.parts.map(p => p.segment), ['botanica'])
eq('Botanica money = room revenue + the fee (cleaning), grossed up by Airbnb\'s host fee, cleaning as paid', [ab.rent, ab.fees, ab.total, ab.basis], [389.7, 60, 449.7, 'room'])
eq('gross = (rent + fees) / (1 - 0.155)', Math.round(ab.total * 0.845), 380)
eq('Pacer keeps Airbnb payout (payout: true)', S.fromCb({ ...cb, id: 'C2', source: 'Airbnb (API)', room_names: ['4109'], tpi: 'HMFAKE1' }, undefined, { payout: true }).total, 380)
ok('a priced Botanica stay is not rate-missing', !ab.rateMissing)
const zero = S.fromCb({ ...cb, id: 'C3', source: 'Airbnb (API)', room_revenue: 0, taxes_fees: 0, total: 0 })
ok('an Airbnb stay with $0 room revenue is rate missing', zero.rateMissing === true)
ok('$3.37 for a night is rate missing too', S.fromCb({ ...cb, source: 'Airbnb (API)', nights: 1, check_out: '2026-12-11', room_revenue: 3.37, taxes_fees: 60 }).rateMissing === true)
ok('a Garden stay at $0 is not flagged (rule is Botanica only)', !S.fromCb({ ...cb, room_revenue: 0 }).rateMissing)

// Guesty history
const held = S.emptyHeld()
S.holdCb(held, { ...cb, guest_name: 'N/A N/A', check_in: '2026-12-03', tpi: 'HMPORT9' })
const gy = { id: 'G1', listing_id: 'L1', status: 'confirmed', check_in: '2026-12-03', check_out: '2026-12-06', nights: 3, source: 'airbnb2', guest_name: 'Sam Fake', confirmation_code: 'HMPORT9', accom: '300', clean: '90', items: [] }
const lr = { L1: '1207' }
eq('a ported stay ("N/A N/A" in Cloudbeds) is counted once, matched by code', S.fromGy(gy, lr, held), null)
const own = S.fromGy({ ...gy, id: 'G2', confirmation_code: 'HMOTHER' }, lr, held)
eq('an unmatched Guesty Airbnb stay before Dec 8 is Botanica, accommodation + cleaning', [own.parts[0].segment, own.total, own.checkOut], ['botanica', 390, '2026-12-06'])
eq('a Guesty Booking.com stay is not Botanica', S.fromGy({ ...gy, id: 'G3', source: 'booking.com', confirmation_code: 'X' }, lr, held), null)
eq('a Guesty stay after the cutover is not read', S.fromGy({ ...gy, id: 'G4', check_in: '2026-12-08', check_out: '2026-12-10', confirmation_code: 'Y' }, lr, held), null)
const cross = S.fromGy({ ...gy, id: 'G5', check_in: '2026-12-06', check_out: '2026-12-10', nights: 4, confirmation_code: 'Z', accom: '400', clean: '0' }, lr, held)
eq('a Guesty stay crossing Dec 8 keeps only its nights before it, with their share', [cross.checkOut, cross.nights, cross.total], ['2026-12-08', 2, 200])
const nameOnly = S.emptyHeld(); nameOnly.names.add(R.nameKey('Sam Fake', '2026-12-03'))
eq('the name + check-in match is still the fallback', S.fromGy({ ...gy, confirmation_code: '' }, lr, nameOnly), null)

// Guesty portfolio reports drop Botanica from the cutover
eq('not Botanica: untouched', R.clipBotanicaGuesty({ check_in: '2026-12-20', check_out: '2026-12-22' }, false), { check_in: '2026-12-20', check_out: '2026-12-22' })
eq('Botanica after the cutover: dropped', R.clipBotanicaGuesty({ check_in: '2026-12-09', check_out: '2026-12-12' }, true), null)
eq('Botanica crossing: clipped, whole-stay nights kept for money per night', R.clipBotanicaGuesty({ check_in: '2026-12-05', check_out: '2026-12-10' }, true), { check_in: '2026-12-05', check_out: '2026-12-08', nights: 5 })
eq('Botanica before: untouched', R.clipBotanicaGuesty({ check_in: '2026-12-01', check_out: '2026-12-04', nights: 3 }, true), { check_in: '2026-12-01', check_out: '2026-12-04', nights: 3 })

console.log(`botanica-split: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
