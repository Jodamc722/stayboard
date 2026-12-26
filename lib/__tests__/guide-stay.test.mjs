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
eq('page renders GuideStay by default', /return <GuideStay gb=\{\{ \.\.\.gb, _featured: featuredFor\(gb\) \}\} \/>/.test(page), true)
// BOOK DIRECT (Jon 12-18): the band, the Book tab, the homes carousel and its "See more" card to the direct site.
eq('book-direct band says book directly', /Book your next stay directly with us/.test(comp), true)
eq('Book tab in the bottom bar', /href="#gs-book"/.test(comp), true)
eq('homes carousel lists featured', /featured\.map\(/.test(comp), true)
eq('carousel ends with See more to the direct site', /className="home more" href=\{bookUrl\}/.test(comp), true)
const feat = src('../guide-featured.ts')
eq('featured list leaves out the guest\'s own home', /filter\(h => !h\.match\.test\(here\)\)/.test(feat), true)
eq('featured list has the nicer homes', ['Salato', 'The Elser', 'Amrit', '17 West', 'Arya'].every(n => feat.includes("name: '" + n + "'")), true)
eq('page still masks codes first', /guestSafeBook\(/.test(page), true)
eq('classic at ?classic=1', /sp\.classic/.test(page), true)
eq('no gold or serif in the Stay guide', /#c9a96a|#8a7350|#c7a14a|Playfair|Georgia/i.test(comp), false)
eq('stored theme ignored', /themeForBook/.test(comp), false)
eq('hero uses stayHeading (guestName wins inside it)', /stayHeading\(gb/.test(comp), true)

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

// Jon 12-11 photos round (Lucy + Mia rules)
const U = n => 'https://img.example/' + n
const PS = { _photoAssign: { cover: U('c') }, _photoMeta: [
  { url: U('c'), category: 'living', coverWorthy: true, quality: 5 },
  { url: U('p'), category: 'pool', coverWorthy: true, quality: 5 },
  { url: U('pt'), category: 'pool', coverWorthy: true, hasText: true, quality: 5 },
  { url: U('b'), category: 'bedroom', coverWorthy: true, quality: 4 },
  { url: U('k'), category: 'kitchen', coverWorthy: true, quality: 4 },
  { url: U('col'), category: 'view', coverWorthy: true, collage: true, quality: 5 },
  { url: U('e1'), category: 'exterior', coverWorthy: false, quality: 3 },
  { url: U('e2'), category: 'exterior', coverWorthy: true, quality: 4 },
  { url: 'javascript:alert(1)', category: 'beach', coverWorthy: true, quality: 5 },
] }
const ps = R.photoSet(PS)
eq('cover = assigned', ps.cover, U('c'))
eq('strip: cover-worthy, no text/collage, not the cover, one per category first', ps.strip, [U('p'), U('b'), U('k'), U('e2')])
eq('pool row thumb skips the text photo', ps.rows.pool, U('p'))
eq('laundry falls back to kitchen', ps.rows.laundry, U('k'))
eq('parking uses exterior', ps.rows.parking, U('e2'))
eq('no beach photo from a bad url', ps.rows.beach, undefined)
eq('entry = best exterior', ps.entry, U('e2'))
eq('text cover is not used', R.photoSet({ _photoAssign: { cover: U('pt') }, _photoMeta: PS._photoMeta }).cover, U('c'))
eq('fewer than 3 → no strip', R.photoSet({ _photoMeta: [PS._photoMeta[0], PS._photoMeta[1]] }).strip, [])
eq('no photos → nulls', R.photoSet({}), { cover: null, strip: [], rows: {}, entry: null })
eq('subtitle falls back to cover subtitle', R.guestSubtitle({ sections: {} }, 'BOYNTON BEACH'), 'Boynton Beach')
eq('own subtitle wins', R.guestSubtitle({ sections: { guestSubtitle: 'Studio for 2' } }, 'X'), 'Studio for 2')
eq('logo, never typed STAY', />STAY</.test(comp), false)

// photo text tags split (Lucy + Lola 12-11)
eq('scene text alone is allowed', R.blocksPhoto({ url: 'https://a/1', overlayText: false, sceneText: true, hasText: true }), false)
eq('overlay text blocks', R.blocksPhoto({ url: 'https://a/1', overlayText: true }), true)
eq('a lock always blocks', R.blocksPhoto({ url: 'https://a/1', overlayText: false, showsLock: true }), true)
eq('a collage always blocks', R.blocksPhoto({ url: 'https://a/1', overlayText: false, collage: true }), true)
eq('old tags: hasText still blocks', R.blocksPhoto({ url: 'https://a/1', hasText: true }), true)
eq('old tags: clean photo allowed', R.blocksPhoto({ url: 'https://a/1', hasText: false }), false)
eq('no tags object blocks', R.blocksPhoto(null), true)
{ const pm = n => Array.from({ length: n }, (_, i) => ({ url: 'https://p/' + i, category: ['living', 'bedroom', 'pool', 'kitchen'][i % 4], coverWorthy: true, quality: 5 - (i % 3), overlayText: false, sceneText: i % 2 === 0, hasText: false }))
  const ps = R.photoSet({ _photoMeta: [...pm(5), { url: 'https://p/lock', category: 'exterior', coverWorthy: true, quality: 5, overlayText: false, showsLock: true }] })
  eq('scene-text photos reach the strip', ps.strip.length >= 3, true)
  eq('a lock photo never shows', [ps.cover, ...ps.strip, ps.entry].includes('https://p/lock'), false) }

// Vic 12-11: step photos and CSS-safe urls
{ const ps = R.photoSet({ _photoMeta: [{ url: 'https://p/lock', showsLock: true, overlayText: false }, { url: 'https://p/ok', overlayText: false }] })
  eq('step photo with a lock dropped', ps.allow('https://p/lock'), null)
  eq('plain http step photo dropped', ps.allow('http://p/ok'), null)
  eq('clean step photo kept', ps.allow('https://p/ok'), 'https://p/ok')
  eq('quote in url refused', R.safeHttps('https://x/a")b'), '')
  eq('paren in url refused', R.safeHttps('https://x/a)b'), '')
  eq('backslash refused', R.safeHttps('https://x/a\\b'), '')
  const q = R.photoSet({ _photoMeta: [{ url: 'https://p/a"b', coverWorthy: true, quality: 5, overlayText: false }], _photoAssign: { cover: 'https://p/c(1)' } })
  eq('unsafe urls never become the cover', q.cover, null) }

// Mia 12-11: heading from the building's display name; hero never navy above a photo strip
{ const h = (n, b, u, c, sec = {}) => R.stayHeading({ sections: sec, _nickname: n, _building: b, _unitField: u, _city: c })
  eq('street-number building → name from nickname', h('101/2 Alpha - STU', '101', '2 Alpha', 'Bravo Beach').name, 'Alpha')
  eq('unit after the slash', h('101/2 Alpha - STU', '101', '2 Alpha', 'Bravo Beach').sub, 'Unit 2 · Bravo Beach')
  eq('display name keeps its case', h('17WEST - 502 - 3BR', '17WEST', '502', 'Miami Beach').sub, 'Unit 502 · Miami Beach')
  eq('title keeps its case', h('17WEST - 502 - 3BR', '17WEST', '502', 'Miami Beach').name, '17WEST')
  eq('number dropped from building', h('Charlie 302', 'Charlie 302', null, 'Delta').name, 'Charlie')
  eq('own guestName and subtitle win', JSON.stringify(h('x', 'y', null, 'z', { guestName: 'Echo', guestSubtitle: 'Studio for 2' })), JSON.stringify({ name: 'Echo', sub: 'Studio for 2' }))
  eq('no unit → city only', h('Foxtrot Golf - Stu', 'Foxtrot Golf', null, 'Hotel').sub, 'Hotel') }
{ const pm = Array.from({ length: 5 }, (_, i) => ({ url: 'https://p/' + i, category: ['living', 'bedroom', 'pool', 'kitchen', 'view'][i], coverWorthy: true, quality: 5 - i, overlayText: false }))
  const a = R.photoSet({ _photoMeta: pm })
  eq('best worthy photo is the cover', a.cover, 'https://p/0')
  const b = R.photoSet({ _photoMeta: pm, _photoAssign: { cover: 'https://p/x"y' } })
  eq('unsafe assigned cover → best strip photo is the hero', b.cover, 'https://p/0')
  eq('hero not repeated in strip', b.strip.includes(b.cover), false) }

// Jon 12-12: contact through the booking app, no call button
eq('via picks one app', R.otaChoices('airbnb').map(o => o.key).join(), 'airbnb')
eq('homeaway is vrbo', R.otaChoices('HomeAway').map(o => o.key).join(), 'vrbo')
eq('no via → all three', R.otaChoices('').map(o => o.key).join(), 'airbnb,booking,vrbo')
eq('junk via → all three', R.otaChoices('<script>').length, 3)
eq('every app link is https', R.OTAS.every(o => /^https:\/\//.test(o.url)), true)
eq('only 911 is a phone link', (comp.match(/tel:[^"'`]*/g) || []).join(), 'tel:911')
eq('no sms link', /sms:/.test(comp), false)
eq('no Call button', />Call( 24\/7)?</.test(comp), false)
eq('door help says booking app', /Message us in your booking app right away/.test(R.entryHelp([{ body: 'door code' }]).body) && /Message us in your booking app right away/.test(R.entryHelp([]).body), true)

// Jon 12-12 + Lucy v3: no pre-arrival steps; glance, about, getting in, good to know, things to do, checkout, rules
eq('no before-you-arrive section', /Before you arrive|gs-arrive|Quick steps/.test(comp), false)
eq('getting in kept (wayfinding)', /gs-getin/.test(comp), true)
eq('door help kept', /entryHelp\(gi\.steps\)/.test(comp) && R.entryHelp([{ body: 'keypad' }]).title === 'Code not working?', true)
eq('page order v3', ['gs-glance', 'gs-about', 'gs-getin', 'gs-good', 'gs-todo', 'gs-checkout'].map(k => comp.indexOf(k)).every((v, i, a) => v > 0 && (i === 0 || v > a[i - 1])), true)
{ const t = R.nearby({ localPlaces: { items: [{ name: 'Alpha Park', note: 'Green.' }, { name: 'Bravo Beach', note: 'Sand.' }] }, restaurants: { items: [{ name: 'Charlie Cafe', note: 'Coffee.', address: '1 Main St' }, { name: 'alpha park', note: 'dup' }] } })
  eq('things to do: places and restaurants in turn, deduped', t.map(x => x.name).join(), 'Alpha Park,Charlie Cafe,Bravo Beach')
  eq('restaurant gets a Map link', /^https:\/\/maps\.google\.com/.test(t[1].map), true)
  eq('max 6', R.nearby({ localPlaces: { items: Array.from({ length: 9 }, (_, i) => ({ name: 'P' + i, note: 'x' })) } }).length, 6) }
eq('about: 3 sentences max', R.aboutText({ about: { body: 'One. Two. Three. Four.' } }), 'One. Two. Three.')
// One photo rule for every version (Jon 12-18: "best photos, never use photos with tags or collages")
{ const PR = { _photoAssign: { cover: U('e1') }, _photoMeta: [...PS._photoMeta,
    { url: U('map'), category: 'map', coverWorthy: false, quality: 5 },
    { url: U('lo'), category: 'living', coverWorthy: true, quality: 2 }] }
  const r = R.photoRules(PR)
  eq('rules: text photo refused', r.clean(U('pt')), false)
  eq('rules: collage refused', r.clean(U('col')), false)
  eq('rules: map never on a page', r.clean(U('map')), false)
  eq('rules: low-rated photo refused', r.clean(U('lo')), false)
  eq('rules: untagged photo refused when the book has tags', r.clean(U('nope')), false)
  eq('rules: clean room photo allowed', r.clean(U('b')), true)
  eq('rules: ranked best first, nothing blocked', r.ranked.slice(0, 2), [U('c'), U('p')])
  eq('rules: ranked has no blocked photo', r.ranked.some(u => [U('pt'), U('col'), U('map'), U('lo')].includes(u)), false)
  eq('rules: a cover that is not cover-worthy gives way to the best one', r.cover(U('e1')), U('c'))
  eq('rules: a clean cover-worthy cover is kept', r.cover(U('k')), U('k'))
  eq('rules: a collage slot is swapped for the best unused photo', r.slot(U('col'), [U('c')]), U('p'))
  eq('rules: a clean slot is kept', r.slot(U('b'), []), U('b'))
  eq('rules: digital cover follows the same rule', R.photoSet(PR).cover, U('c'))
  const none = R.photoRules({ _photos: ['https://img.example/x'] })
  eq('rules: a book with no tags keeps its photos', none.clean('https://img.example/x'), true) }
eq('help: keycard building gets no code note', R.entryHelp([{ body: 'Collect your keycard at the front desk.' }]).title, 'Trouble getting in?')
eq('help: keypad gets the code note', R.entryHelp([{ body: 'Enter your door code on the keypad.' }]).title, 'Code not working?')
eq('about: ~340 chars, whole sentences', R.aboutText({ about: { body: 'A'.repeat(200) + '. ' + 'B'.repeat(200) + '.' } }).length <= 205, true)
eq('about: empty', R.aboutText({}), '')

console.log(`guide-stay: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
