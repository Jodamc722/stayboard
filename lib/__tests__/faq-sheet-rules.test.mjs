// node --experimental-strip-types lib/__tests__/faq-sheet-rules.test.mjs
// THE FAQ SHEET CHECK FOR THE LAUNCH CHECKLIST (Jon, 2026-12-30). Made-up tabs and homes only: nothing from the real sheet.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../faq-sheet-rules.ts')
const L = await import('../onboarding-launch.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const home = { building: 'Testview', nickname: 'Testview 404', unit: null }
const titles = ['TESTVIEW', 'OTHERPLACE', 'TESTVIEW 909', 'TESTVIEW 404', '404', 'Test Account Numbers', 'Prior Door Codes', 'Vendors/Service Providers', 'Testview Inventory', 'Sheet8']
eq('tabs: building tab, own unit tab and number-only tab; never the private ones', R.tabsFor(titles, home), ['TESTVIEW', 'TESTVIEW 404', '404'])
eq('tabs: another unit of the building is left out', R.tabsFor(['TESTVIEW 909'], home), [])
eq('unit numbers from the nickname', R.unitNumbers({ building: 'X', nickname: 'Plaza 906/1 - Studio', unit: '1' }), ['906'])

// two-column tab: label, value
const two = [['Parking', 'Valet at the front entrance, $40 a night'], ['Trash', 'Chute next to the elevator'], ['Check-in', 'TBD'], ['Building rules', 'No pets in the lobby; quiet hours from 10 PM; pool closes at dusk']]
eq('two columns: real words count, TBD does not', R.readTab(two, home), { parking: true, trash: true, checkin: false, house_rules: true })

// wide tab: a column per unit
const wide = [['', '101', '404', '909'], ['Parking', 'Garage level 2', '', 'Garage level 3 spot 12'], ['Check-in instructions', 'Front desk with ID, keycard for the elevator', 'Front desk with ID, then the lockbox', '']]
eq('wide: reads this unit\'s column only', R.readTab(wide, home), { parking: false, trash: false, checkin: true, house_rules: false })

// stacked sections per unit
const stacked = [['Unit 909'], ['Parking', 'Spot 9 in the back lot'], ['Unit 404'], ['Trash', 'Bins behind the building'], ['House rules', 'No smoking anywhere on the property, no parties']]
eq('stacked: skips another unit\'s section', R.readTab(stacked, home), { parking: false, trash: true, checkin: false, house_rules: true })

// label below, label with its own words, placeholders
const below = [['Parking'], ['Street parking only, permit from the office'], ['Trash: N/A'], ['Arrival', '-']]
eq('value below the label; N/A and dashes do not count', R.readTab(below, home), { parking: true, trash: false, checkin: false, house_rules: false })

// the checklist with the sheet
const base = { id: 'L1', checkInNotes: '', entry: '', parking: '', trash: '', integrations: [] }
const faq = { tabs: ['TESTVIEW'], found: { parking: true, trash: false, checkin: true, house_rules: true } }
eq('parking ticks from the sheet and says where', L.detectLaunch('parking', [{ ...base, faq, faqRead: true }]), { done: true, detail: 'In the FAQ sheet (TESTVIEW)', sure: true })
eq('house rules tick from the sheet', L.detectLaunch('house_rules', [{ ...base, faq, faqRead: true }]).done, true)
eq('house rules stay by hand with no tab', L.detectLaunch('house_rules', [{ ...base, faq: null, faqRead: true }]), null)
eq('house rules stay as they are when the sheet was not read', L.detectLaunch('house_rules', [{ ...base, faq, faqRead: false }]), null)
eq('trash not found anywhere: a sure no when the sheet was read', L.detectLaunch('trash', [{ ...base, faq, faqRead: true }]), { done: false, detail: 'Not in Guesty or the FAQ sheet (TESTVIEW) yet', sure: true })
eq('a no is not sure when the sheet could not be read', L.detectLaunch('trash', [{ ...base, faq, faqRead: false }]).sure, false)
eq('Guesty still wins first', L.detectLaunch('parking', [{ ...base, parking: 'Valet at the door for $35', faq, faqRead: true }]).detail, 'In Guesty parking instructions')

console.log(`faq-sheet-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
