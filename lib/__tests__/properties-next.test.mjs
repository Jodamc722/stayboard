// node lib/__tests__/properties-next.test.mjs
// Properties "Fix next" rules and the summary (Lighthouse revamp PR 5).
const L = await import('../properties-next.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

eq('plain photo count', L.plainWrong({ label: 'Photo count', note: '18 photos - good, target 20+' }), 'Photo count: 18 of 20 needed')
eq('plain photo count over', L.plainWrong({ label: 'Photo count', note: '50 photos - too many; cut repeats' }), 'Photo count: 50 photos, too many; cut repeats')
eq('plain with note', L.plainWrong({ label: 'Title length', note: '38 characters - aim for 45+' }), 'Title length: 38 characters, aim for 45+')
eq('win photos', L.winPhrase('Photo count'), 'more photos')
eq('win missing', L.winPhrase('Missing safety amenity'), 'adding the missing safety amenity')
eq('win other', L.winPhrase('Title length'), 'fixing the title length')
eq('plain no note', L.plainWrong({ label: 'Photo captions', note: '' }), 'Photo captions')
eq('canDraft title', L.canDraft('title'), true)
eq('canDraft photos', L.canDraft('photos'), false)
eq('href draft', L.fixHref({ unitId: 'abc', pillar: 'description', label: 'Pet policy' }), '/listings/abc?draft=Pet%20policy#content')
eq('href photos', L.fixHref({ unitId: 'abc', pillar: 'photos', label: 'Photo count' }), '/listings/abc#photos')
eq('href settings', L.fixHref({ unitId: 'abc', pillar: 'settings', label: 'Instant Book' }), '/listings/abc#settings-panel')

const g = (unitId, building, label, points, pillar = 'photos') => ({ unitId, unitName: building + ' ' + unitId, building, pillar, label, note: '', points, severity: 'warn' })
const gaps = [g('1', 'Arya', 'Photo count', 3), g('1', 'Arya', 'Title length', 1.5, 'title'), g('2', 'Arya', 'Photo count', 2.5), g('3', 'Arya', 'Photo count', 2), g('4', 'Capri', 'Missing safety amenity', 4, 'amenities'), g('5', 'Capri', 'Missing safety amenity', 4, 'amenities'), g('6', 'Elser', 'Photo captions', 0.6)]
eq('weakest by unit', L.weakestByUnit(gaps).map(x => x.unitId + ':' + x.label), ['4:Missing safety amenity', '5:Missing safety amenity', '1:Photo count', '2:Photo count', '3:Photo count', '6:Photo captions'])
const units = [{ id: '1', building: 'Arya', dead: false }, { id: '2', building: 'Arya', dead: false }, { id: '3', building: 'Arya', dead: false }, { id: '4', building: 'Capri', dead: false }, { id: '5', building: 'Capri', dead: false }, { id: '6', building: 'Elser', dead: false }, { id: '7', building: 'Arya', dead: false, isNew: true }, { id: '8', building: 'Arya', dead: true }]
const f = L.summaryFacts(gaps, units)
eq('facts', f, { active: 7, toFix: 5, points: 17, clusters: [{ building: 'Arya', fix: 'Photo count', units: 3 }, { building: 'Capri', fix: 'Missing safety amenity', units: 2 }], fresh: [{ building: 'Arya', units: 1 }] })
eq('plain', L.plainSummary(f), '5 of 7 active units could gain a point or more on their Optimize Score. Biggest wins: more photos at Arya (3 units), and adding the missing safety amenity at Capri (2 units). 1 new Arya unit is still being set up.')
eq('plain passes guard', L.summaryOk(L.plainSummary(f), f), true)
eq('guard ok', L.summaryOk('Arya has 3 units short on photos and Capri 2 missing a safety amenity.', f), true)
eq('guard extra number', L.summaryOk('Arya has 9 units short on photos.', f), false)
eq('guard harsh', L.summaryOk('Arya photos are terrible.', f), false)
eq('guard digits in names', L.summaryOk('2023 Miami Rd has 3 to fix.', { ...f, clusters: [{ building: '2023 Miami Rd', fix: 'Photo count', units: 3 }] }), true)
eq('plain empty', L.plainSummary({ active: 3, toFix: 0, points: 0, clusters: [], fresh: [] }), 'No active unit could gain a point or more on its Optimize Score right now.')
eq('trend up', L.trendOf(4.6, 4.5), 'up')
eq('trend down', L.trendOf(4.4, 4.5), 'down')
eq('trend flat', L.trendOf(4.52, 4.5), 'flat')
eq('trend none', L.trendOf(4.5, null), null)

console.log(`properties-next: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
