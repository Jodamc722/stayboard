// node lib/__tests__/onboarding-faq.test.mjs
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../onboarding-faq-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + ' got ' + JSON.stringify(got)) } }
const home = { address: '101 Southeast 23rd Street, Fort Lauderdale, FL 33316', unit: '', bedrooms: 2, bathrooms: 1, guests: 6, parking: 'Driveway', access: 'Lockbox', wifiName: 'Net', wifiPass: 'pw' }
const r = { code: 'e1c', attach: { property: '101 SE 23rd Street (Bunkhouse)', listingId: '' }, home, more: [{ ...home, unit: '2', bedrooms: 1, parking: 'Street' }] }
const u = R.onboardingUnits(r)
eq('one page per unit', u.map(x => x.listingId), ['oo-e1c-1', 'oo-e1c-2'])
eq('named after the place and unit', u.map(x => x.nickname), ['101 SE 23rd Street (Bunkhouse) · Unit 1', '101 SE 23rd Street (Bunkhouse) · Unit 2'])
eq('facts carried', [u[0].bedrooms, u[0].maxGuests, u[1].parking, u[0].wifiPass], [2, 6, 'Street', 'pw'])
eq('a unit with its Guesty listing gets none', R.onboardingUnits({ ...r, attach: { ...r.attach, listingId: 'L1' } }).map(x => x.listingId), ['oo-e1c-2'])
eq('a second unit with its own listing gets none', R.onboardingUnits({ ...r, more: [{ ...home, listingId: 'L2' }] }).map(x => x.listingId), ['oo-e1c-1'])
eq('archived gives nothing', R.onboardingUnits({ ...r, archived: true }), [])
eq('no home yet gives nothing', R.onboardingUnits({ code: 'x', home: null }), [])
eq('a single home is just the place', R.onboardingUnits({ code: 's', attach: { property: 'Casa' }, home }).map(x => x.nickname), ['Casa'])
eq('ids are recognised', [R.isOnboardingId('oo-e1c-1'), R.isOnboardingId('6ad4')], [true, false])
eq('linking hands the page over', R.onboardingLinks({ ...r, attach: { ...r.attach, listingId: 'L1' }, more: [{ ...home, listingId: 'L2' }] }), [{ from: 'oo-e1c-1', to: 'L1' }, { from: 'oo-e1c-2', to: 'L2' }])
eq('nothing linked, nothing handed over', R.onboardingLinks(r), [])
eq('quirks merge without repeats, listing first', R.mergeQuirks([{ t: 'a' }], [{ t: 'a' }, { t: 'b' }]), [{ t: 'a' }, { t: 'b' }])
console.log(`onboarding-faq: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
