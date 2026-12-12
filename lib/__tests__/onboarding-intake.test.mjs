// node lib/__tests__/onboarding-intake.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../onboarding-intake-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + ' got ' + JSON.stringify(got)) } }
eq('bracket name', R.shortName('101 SE 23rd Street (Bunkhouse)', ''), 'Bunkhouse')
eq('plain name kept', R.shortName('Seville House', ''), 'Seville House')
eq('street-number property kept', R.shortName('2023 Miami Road', ''), '2023 Miami Road')
eq('address split', R.splitAddress('101 Southeast 23rd Street, Fort Lauderdale, FL 33316'), { street: '101 Southeast 23rd Street', city: 'Fort Lauderdale', state: 'FL', zip: '33316' })
eq('Florida spelled out', R.splitAddress('1 Main St, Miami, Florida 33101, United States').state, 'FL')
eq('markets', [R.marketOf('Fort Lauderdale'), R.marketOf('Miami Beach'), R.marketOf('Lake Worth Beach'), R.marketOf('Orlando')], ['Broward', 'Miami', 'North', ''])
const home = { address: '101 Southeast 23rd Street, Fort Lauderdale, FL 33316', unit: '', bedrooms: 2, bathrooms: 1, guests: 6, beds: { King: 1, Twin: 2 }, parking: 'Driveway', wifiName: 'Net', wifiPass: 'pw' }
const r = { code: 'e1c', attach: { property: '101 SE 23rd Street (Bunkhouse)' }, custom: { ownerName: 'Bruce Forbes' }, home, more: [{ ...home, unit: '2', bedrooms: 1, guests: 2 }] }
const d = R.intakeDrafts(r, new Set())
eq('one draft per unit, named like the team says it', d.map(x => x.nickname), ['Bunkhouse Unit 1', 'Bunkhouse Unit 2'])
eq('facts carried', [d[0].data.bedrooms, d[0].data.beds, d[0].data.occupancy, d[0].data.market, d[0].data.owner, d[0].data.zip], [2, 3, 6, 'Broward', 'Bruce Forbes', '33316'])
eq('linked back by onboarding unit', d[1].data.onboarding, { code: 'e1c', unit: 1 })
eq('a unit with a draft is not redone', R.intakeDrafts(r, new Set([0])).map(x => x.nickname), ['Bunkhouse Unit 2'])
eq('a unit with a listing gets none', R.intakeDrafts({ ...r, attach: { ...r.attach, listingId: 'L1' } }, new Set()).map(x => x.nickname), ['Bunkhouse Unit 2'])
eq('a single home is just the name', R.intakeDrafts({ code: 's', attach: { property: 'Casa Azul' }, home }, new Set()).map(x => x.nickname), ['Casa Azul'])
eq('archived gives none', R.intakeDrafts({ ...r, archived: true }, new Set()), [])
console.log(`onboarding-intake: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
