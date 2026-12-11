// node lib/__tests__/guidebook-codes.test.mjs: codes never render on a public guidebook (Vic + Lucy 12-11).
import { readFileSync } from 'node:fs'
const { maskGuideText, maskGuideDeep, guestSafeBook, MASK } = await import('../guidebook-codes.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

eq('gate code with #', maskGuideText('Gate code 4821#'), `Gate code ${MASK}#`)
eq('bare number then #', maskGuideText('Press 4417# at the door'), `Press ${MASK}# at the door`)
eq('door code words', maskGuideText('The door code is 902211.'), `The door code is ${MASK}.`)
eq('two codes', maskGuideText('Use access codes 1234 and 5678 for the suite'), `Use access codes ${MASK} and ${MASK} for the suite`)
eq('keycard', maskGuideText('Keycard PIN: 7788'), `Keycard PIN: ${MASK}`)
eq('lockbox', maskGuideText('Lockbox combination 3344 on the rail'), `Lockbox combination ${MASK} on the rail`)
eq('spanish', maskGuideText('El código de la puerta es 5566'), `El código de la puerta es ${MASK}`)
// Vic 12-11: lists where only the first code was masked, and codes past the 30-character window.
eq('list with and', maskGuideText('access codes are 1234 and 5678'), `access codes are ${MASK} and ${MASK}`)
eq('door codes list', maskGuideText('Door codes for the unit: 1234 and 5678'), `Door codes for the unit: ${MASK} and ${MASK}`)
eq('comma list', maskGuideText('Access codes for reference: 1234, 5678'), `Access codes for reference: ${MASK}, ${MASK}`)
eq('far window + or', maskGuideText('For entry codes to the unit itself, use 1234 or 5678 as provided'), `For entry codes to the unit itself, use ${MASK} or ${MASK} as provided`)
eq('slash list', maskGuideText('keycard (access codes 1234 / 5678)'), `keycard (access codes ${MASK} / ${MASK})`)
eq('star suffix', maskGuideText('Dial 4321* to open'), `Dial ${MASK}* to open`)
eq('hash prefix', maskGuideText('Then #4821 on the pad'), `Then #${MASK} on the pad`)
eq('zip after suite kept', maskGuideText('Royal Palm Suite, Fort Lauderdale, Florida 33312'), 'Royal Palm Suite, Fort Lauderdale, Florida 33312')
eq('unit numbers after keycard kept', maskGuideText('Your keycard opens units 1204 and 1205.'), 'Your keycard opens units 1204 and 1205.')
eq('keycard access units kept', maskGuideText('Keycard access: units 1204 and 1205'), 'Keycard access: units 1204 and 1205')
eq('code then unit word still masked', maskGuideText('Unit door code 4455'), `Unit door code ${MASK}`)
eq('wifi kept', maskGuideText('Wi-Fi password: 12345678'), 'Wi-Fi password: 12345678')
eq('phone not near a trigger kept', maskGuideText('Call us 24/7 at 954 555 0101'), 'Call us 24/7 at 954 555 0101')
eq('times kept', maskGuideText('Check-in 4 PM, checkout 11 AM'), 'Check-in 4 PM, checkout 11 AM')
eq('url kept', maskGuideText('https://example.com/door/12345.jpg'), 'https://example.com/door/12345.jpg')
eq('sentence boundary stops it', maskGuideText('Enter through the lobby. Unit 1204 is on the left.'), 'Enter through the lobby. Unit 1204 is on the left.')

const book = { id: 'x', title: 'Gate 1234 House', answers: { entry: 'Gate code 4821#', wifiPassword: '12345678', wifi: 'Net / 99887766' },
  sections: { arrival: { body: 'Suite entry codes 1111 and 2222.' }, houseGuide: { items: [{ title: 'Lock', body: 'Smart lock pin 3456' }] }, _photos: ['https://x/door-1234.jpg'] } }
const safe = guestSafeBook(book)
eq('answers masked', safe.answers.entry, `Gate code ${MASK}#`)
eq('wifi answers kept', [safe.answers.wifiPassword, safe.answers.wifi], ['12345678', 'Net / 99887766'])
eq('code inside a section body masked', safe.sections.arrival.body, `Suite entry codes ${MASK} and ${MASK}.`)
eq('nested item masked', safe.sections.houseGuide.items[0].body, `Smart lock pin ${MASK}`)
eq('photos untouched', safe.sections._photos, ['https://x/door-1234.jpg'])
eq('title untouched (not answers/sections)', safe.title, 'Gate 1234 House')
eq('original not mutated', book.answers.entry, 'Gate code 4821#')
eq('deep count', maskGuideDeep(book.sections).changed, 2)

// Wiring: the public page renders the safe book, and every save path masks before writing.
const src = p => readFileSync(new URL(p, import.meta.url), 'utf8')
eq('public page uses guestSafeBook', /guestSafeBook\(/.test(src('../../app/g/[id]/page.tsx')), true)
for (const f of ['../../app/api/guidebook/route.ts', '../../app/api/guidebook/revise/route.ts', '../../app/api/guidebook/ingest/route.ts', '../../app/api/guidebook/review/route.ts'])
  eq('save masks: ' + f.split('/api/')[1], /maskGuideDeep\(/.test(src(f)), true)
eq('copywriter no longer told to keep codes', /Keep every FACT exactly \(codes/.test(src('../../app/api/guidebook/route.ts')), false)

console.log(`guidebook-codes: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
