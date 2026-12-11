// node lib/__tests__/guide-stay.test.mjs: the Stay guest guide's show/hide rules (Mia + Lucy 12-11). Fake data only.
import { readFileSync } from 'node:fs'
const R = await import('../guide-stay-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

// name: never the nickname / listing name / title
eq('guest name used', R.guestName({ sections: { guestName: 'Alpha 502' }, listing_name: 'ALPHA Spacious 3BR - 502', _building: 'Alpha' }), 'Alpha 502')
eq('falls back to the building only', R.guestName({ sections: {}, listing_name: 'ALPHA Spacious 3BR - 502', title: 'ALPHA Spacious — Guest Guidebook', _building: 'Alpha' }), 'Alpha')
eq('never the nickname', R.guestName({ sections: {}, listing_name: 'ALPHA Spacious 3BR - 502', title: 'x' }), 'Your stay')
eq('subtitle', R.guestSubtitle({ sections: { guestSubtitle: 'Studio for 2 · Bravo City' } }), 'Studio for 2 · Bravo City')

// times
eq('4:00 PM', R.normTime('4:00 PM'), '4 PM')
eq('10:30 am', R.normTime('10:30 am'), '10:30 AM')
eq('16:00', R.normTime('16:00'), '4 PM')
eq('11 AM', R.normTime('11 AM'), '11 AM')
eq('00:30', R.normTime('00:30'), '12:30 AM')

// placeholders
for (const t of ['[ASK] which floor', 'Confirm nearest beach for the unit', 'Ask which neighborhood - recommend nearby', 'Hours: [HIDE until CCS]', 'EV charger: TBD', 'Hank adds the store'])
  eq('placeholder: ' + t, R.isPlaceholder(t), true)
eq('real text is not a placeholder', R.isPlaceholder('Bins are behind the parking area.'), false)

// good to know
const g = R.goodToKnow({ goodToKnow: { pool: 'Courtyard pool.', parking: '', trash: '[HIDE until CCS]', grocery: { text: 'Market on Main St.', map: 'https://maps.google.com/?q=x' }, ac: 'Keep doors closed.', extra: 'ignored' } })
eq('good rows: order, hidden empty/placeholder', g.map(r => r.key), ['pool', 'ac', 'grocery'])
eq('good row map', g[2].map, 'https://maps.google.com/?q=x')
eq('good: none', R.goodToKnow({}), [])

// rules
eq('rules from array', R.rulesShort({ rulesShort: [{ label: 'Quiet hours', value: '10 PM to 9 AM' }, { label: 'Pets', value: '[HIDE]' }] }), [{ label: 'Quiet hours', value: '10 PM to 9 AM' }])
eq('rules from object', R.rulesShort({ rulesShort: { Smoking: 'Not allowed' } }), [{ label: 'Smoking', value: 'Not allowed' }])
eq('long value dropped', R.rulesShort({ rulesShort: [{ label: 'Quiet hours', value: 'x'.repeat(121) }] }), [])
eq('never the long guidelines', R.rulesShort({ guidelines: { items: [{ title: 'Quiet hours', body: 'y'.repeat(5000) }] } }), [])
eq('max 6 rules', R.rulesShort({ rulesShort: Array.from({ length: 9 }, (_, i) => ({ label: 'R' + i, value: 'v' })) }).length, 6)

// getting in
eq('steps from gettingIn', R.gettingIn({ gettingIn: { steps: [{ title: 'Park out front', body: 'One car.' }, { title: '[ASK]', body: '' }], notes: ['Gate sticks; pull hard.'] } }), { steps: [{ title: 'Park out front', body: 'One car.' }], notes: ['Gate sticks; pull hard.'] })
eq('steps from numbered entry', R.gettingIn({ arrival: { entry: '1. Go to the lobby. 2. Take the elevator to 5. 3. Unit on the left.' } }).steps.map(x => x.body), ['Go to the lobby.', 'Take the elevator to 5.', 'Unit on the left.'])
eq('steps from sentences', R.gettingIn({ arrival: { entry: 'Enter through the main door. Your unit is the first on the left.' } }).steps.length, 2)
eq('placeholder entry hidden', R.gettingIn({ arrival: { entry: 'Confirm with the team' } }).steps, [])

// before / checkout / nearby
eq('default before-arrival lines', R.beforeArrive({}).map(x => x.title), ['Verify your ID', 'Watch for your codes'])
eq('codes line says never on this page', /never on this page/.test(R.beforeArrive({})[1].body), true)
eq('checkout list trims and caps', R.checkoutList({ beforeYouGo: { items: ['a', '', '[ASK] x', 'b', 'c', 'd', 'e', 'f'] } }), ['a', 'b', 'c', 'd', 'e'])
eq('nearby drops placeholders', R.nearby({ localPlaces: { items: [{ name: 'Charlie Beach', note: 'Wide sand' }, { name: 'Nearest grocery', note: 'Hank adds the store' }, { name: '' }] } }).map(x => x.name), ['Charlie Beach'])

// wiring
const src = p => readFileSync(new URL(p, import.meta.url), 'utf8')
const page = src('../../app/g/[id]/page.tsx'), comp = src('../../components/GuideStay.tsx')
eq('page renders GuideStay by default', /return <GuideStay gb=\{gb\} \/>/.test(page), true)
eq('page still masks codes first', /guestSafeBook\(/.test(page), true)
eq('classic at ?classic=1', /sp\.classic/.test(page), true)
eq('no gold or serif in the Stay guide', /#c9a96a|#8a7350|#c7a14a|Playfair|Georgia/i.test(comp), false)
eq('stored theme ignored', /themeForBook/.test(comp), false)
eq('hero uses guestName', /guestName\(gb\)/.test(comp), true)

// Vic PR 293: hrefs are https only
eq('safeHttps blocks javascript:', R.safeHttps('javascript:alert(1)'), '')
eq('safeHttps blocks JaVaScRiPt with spaces', R.safeHttps('  JaVaScRiPt:alert(1)'), '')
eq('safeHttps blocks data:', R.safeHttps('data:text/html,x'), '')
eq('safeHttps blocks http', R.safeHttps('http://x.example'), '')
eq('safeHttps keeps https', R.safeHttps('https://maps.example/?q=a'), 'https://maps.example/?q=a')
eq('nearby mapUrl javascript: falls back', R.nearby({ localPlaces: { items: [{ name: 'Alpha Cafe', mapUrl: 'javascript:alert(1)' }] } })[0].map, '')
eq('nearby mapUrl javascript: uses address map', R.nearby({ localPlaces: { items: [{ name: 'Alpha Cafe', address: '1 Bravo St', mapUrl: 'javascript:alert(1)' }] } })[0].map.startsWith('https://maps.google.com/'), true)
eq('review url guarded', /safeHttps\(clean\(s\.review\?\.url\)\)/.test(comp), true)
// Mia: icons
eq('icon id', R.beforeIcon('Verify your ID'), 'id')
eq('icon hold', R.beforeIcon('$350 hold'), 'card')
eq('icon driving', R.beforeIcon('Driving?'), 'car')
eq('icon codes', R.beforeIcon('Watch for your codes'), 'key')

console.log(`guide-stay: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
