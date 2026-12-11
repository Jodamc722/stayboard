// node lib/__tests__/onboard-intake-review.test.mjs
// THE INTAKE REVIEW (lib/onboard-intake-review.ts): a titled owner whose handoff does not match, and what a clean one looks like.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { reviewIntake, greetingName, street2, buildingKey, reversedName, buildingsNamed, isUnitCount } = await import('../onboard-intake-review.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('Dr keeps the surname', greetingName('Dr Sam Rivera'), 'Dr Rivera')
eq('Dr. with a dot', greetingName('Dr. Sam Rivera'), 'Dr Rivera')
eq('Mrs', greetingName('Mrs Ana Lopez'), 'Mrs Lopez')
eq('plain first name', greetingName('Pat Lee'), 'Pat')
eq('Drew is not a title', greetingName('Drew Barry'), 'Drew')
eq('a bare title never greets', greetingName('Dr'), 'there')
eq('street key', street2('100 NE 2nd Ave, Miami, FL 33132'), '100 2nd')
eq('street key, long form', street2('100 Northeast 2nd Avenue, Miami'), '100 2nd')
eq('Salato street', street2('305 Briny Ave, Pompano Beach, FL 33062, USA'), '305 briny')
eq('building key', buildingKey('Salato Residences'), 'salato')
ok('reversed names', reversedName('Rivera Sam', 'Dr Sam Rivera'))
ok('same order is not reversed', !reversedName('Sam Rivera', 'Dr Sam Rivera'))
eq('text names buildings', buildingsNamed('approved with the Gale Hotel building. Building Salato Residences').map(x => x.key), ['gale', 'salato'])

const listings = [
  { nickname: 'Salato 302', building: null, address: '305 Briny Ave, Pompano Beach, FL 33062, USA' },
  { nickname: 'Salato 602', building: null, address: '305 Briny Ave, Pompano Beach, FL 33062, USA' },
  { nickname: 'Salato 902', building: 'Salato 304', address: '305 Briny Ave, Pompano Beach, FL 33062, USA' },
  { nickname: 'Elser 2014', building: 'Elser', address: '398 Northeast 5th Street 2014, Miami, Florida 33132' },
]
const titled = {
  ownerName: 'Dr Sam Rivera', ownerEmail: 'owner@example.com', building: 'Salato Residences', address: '100 NE 2nd Ave, Miami, FL 33132', units: ['2008'], fee: 12,
  text: 'Building Salato Residences\nI was able to get this unit approved with the Gale Hotel building.',
  agreement: { ownerName: 'Rivera Sam', unit: '2008', fee: 12, feeTerms: '12% only while Salato 302, 602 and 902 stay under management; 15% otherwise' },
  cc: ['ryan@stay-hospitality.com', 'supervisor@gmail.com'], supervisors: { miami: ['supervisor@gmail.com'], broward: ['other@gmail.com'] }, area: 'miami', listings,
  guestyOwners: [{ name: 'Rivera Sam', email: 'owner@example.com', listings: 0 }],
}
const r = reviewIntake(titled)
const has = (rv, re) => rv.findings.some(f => re.test(f.what))
ok('the titled owner is held', r.hold)
eq('greets Dr Rivera', r.greeting, 'Dr Rivera')
ok('building vs address', has(r, /Salato is at 305 Briny/))
ok('a unit missing from Guesty is never a finding (Jon 12-11)', !has(r, /2008/))
ok('the Gale Hotel is named', has(r, /Gale Hotel/))
ok('fee with its condition', has(r, /12%, not the standard 15%: 12% only while/))
ok('already in Guesty, no listings', has(r, /Already a Guesty owner as "Rivera Sam", with no listings/))
ok('name order', has(r, /other way round/))
ok('an approved supervisor is not flagged', !has(r, /approved list/))
const stranger = reviewIntake({ ...titled, cc: ['someone@gmail.com'] })
ok('an unapproved outside copy holds', stranger.hold && has(stranger, /someone@gmail\.com/))

const wrongArea = reviewIntake({ ...titled, cc: ['other@gmail.com'] })
ok('the wrong market\'s supervisor holds', has(wrongArea, /other@gmail\.com is the broward supervisor, but the unit is in miami/))
const good = reviewIntake({ ownerName: 'Pat Lee', ownerEmail: 'pat@example.com', building: 'Salato', address: '305 Briny Ave, Pompano Beach, FL 33062', units: ['302'], fee: 15, text: 'Building Salato Residences', agreement: { unit: '302', fee: 15 }, cc: ['ryan@stay-hospitality.com'], listings, guestyOwners: [] })
ok('a clean handoff has no findings', !good.hold && good.findings.length === 0)
const newBldg = reviewIntake({ ownerName: 'A B', ownerEmail: 'a@example.com', building: 'Icon Brickell', address: '485 Brickell Ave, Miami', units: ['1'], fee: 15, text: '', cc: [], listings, guestyOwners: [] })
ok('a building we do not run yet is not held', !newBldg.hold)
const addrOther = reviewIntake({ ownerName: 'A B', ownerEmail: 'a@example.com', building: 'Salato', address: '398 NE 5th St, Miami', units: [], fee: 15, text: '', cc: [], listings, guestyOwners: [] })
ok('an address that is another building is held', addrOther.hold && has(addrOther, /is Elser in Guesty/))
const agr = reviewIntake({ ownerName: 'A B', ownerEmail: 'a@example.com', building: 'Salato', address: '305 Briny Ave', units: ['302'], fee: 15, text: '', agreement: { unit: '602', fee: 12 }, cc: [], listings, guestyOwners: [] })
ok('agreement unit differs', has(agr, /agreement is for unit 602/))
ok('agreement fee differs', has(agr, /agreement says a 12% fee/))
const newUnit = reviewIntake({ ownerName: 'Pat Lee', ownerEmail: 'pat@example.com', building: 'Salato', address: '305 Briny Ave, Pompano Beach', units: ['H1101'], fee: 15, text: '', agreement: { unit: 'H1101', fee: 15 }, cc: [], listings, guestyOwners: [] })
ok('a new unit not in Guesty is not held and not mentioned', !newUnit.hold && newUnit.findings.length === 0)
const lbl = reviewIntake({ ownerName: 'Pat Lee', ownerEmail: 'pat@example.com', building: 'Salato', address: '305 Briny Ave', units: ['H1101'], fee: 15, text: '', agreement: { unit: 'H1201', fee: 15 }, cc: [], listings, guestyOwners: [] })
ok('units are written as given', has(lbl, /unit H1201; the handoff says unit H1101/))
ok('"2 units" is a count', isUnitCount('2 units'))
ok('"two (2) residential units" is a count', isUnitCount('two (2) residential units'))
ok('"1 unit" is a count', isUnitCount('1 unit'))
ok('"302" is not a count', !isUnitCount('302'))
ok('"Unit 2" is not a count', !isUnitCount('Unit 2'))
ok('"PH 2" is not a count', !isUnitCount('PH 2'))
const counted = reviewIntake({ ownerName: 'Lee Park', ownerEmail: 'lee@example.com', building: 'Harbor House', address: '10 Example St, Fort Lauderdale', units: ['2 units'], fee: 15, text: '', agreement: { fee: 15 }, cc: [], listings, guestyOwners: [] })
ok('a unit count is a note, not a hold', !counted.hold && has(counted, /a count, not unit numbers/))
ok('says the agreement names none', has(counted, /agreement does not name them either/))
console.log(`onboard-intake-review: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
