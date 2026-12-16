// node lib/__tests__/report-by-building.test.mjs
// The owner review's split by building (lib/report-by-building.ts) and its owner notes slides
// (lib/report-notes.ts). Every figure here is made up.
const B = await import('../report-by-building.ts')
const N = await import('../report-notes.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- Grouping ----
const row = (id, building, o) => ({ id, building, accomNum: 0, accomGrossNum: 0, cleaningNum: 0, feeNum: 0, occNights: 0, availNights: 31, reservations: 0, ...o })
const rows = [
  row('l1', 'Lucerne', { accomNum: 900, accomGrossNum: 1000, cleaningNum: 100, feeNum: 50, occNights: 31, reservations: 3 }),
  row('c1', 'Capri', { accomNum: 1800, accomGrossNum: 2000, cleaningNum: 200, feeNum: 120, occNights: 20, reservations: 4 }),
  row('c2', 'Capri', { accomNum: 450, accomGrossNum: 500, cleaningNum: 60, feeNum: 30, occNights: 4, reservations: 1 }),
  row('l2', 'Lucerne', { accomNum: 0, accomGrossNum: 0, occNights: 0, reservations: 0 }),
]
const g = B.groupByBuilding(rows)
ok('two buildings is a split', g.multi === true)
eq('buildings in name order', g.groups.map(x => x.building), ['Capri', 'Lucerne'])
eq('rows keep their order inside a building', g.groups[0].rows.map(r => r.id), ['c1', 'c2'])
eq('Capri subtotal sums the raw parts', [g.groups[0].subtotal.accomGrossNum, g.groups[0].subtotal.cleaningNum, g.groups[0].subtotal.feeNum, g.groups[0].subtotal.occNights, g.groups[0].subtotal.availNights, g.groups[0].subtotal.reservations, g.groups[0].subtotal.units], [2500, 260, 150, 24, 62, 5, 2])
// Occupancy from nights: Capri 24 / 62 = 38.7% -> 39. Averaging the units (65% and 13%) would say 39 too
// by luck, so Lucerne is the real check: 31/62 = 50%, while the average of 100% and 0% is also 50 —
// use an uneven building instead.
eq('Capri occupancy is nights over nights', g.groups[0].subtotal.occPct, 39)
const uneven = B.groupByBuilding([
  row('a', 'X', { occNights: 30, availNights: 30 }),
  row('b', 'X', { occNights: 0, availNights: 10 }),
  row('c', 'Y', { occNights: 5, availNights: 10 }),
])
eq('occupancy is NOT the average of unit percentages (30/40 = 75, not 50)', uneven.groups[0].subtotal.occPct, 75)
// Subtotals add up to the overall.
const sum = k => g.groups.reduce((s, x) => s + (x.subtotal[k] || 0), 0)
for (const k of ['accomNum', 'accomGrossNum', 'cleaningNum', 'feeNum', 'occNights', 'availNights', 'reservations', 'units']) {
  eq('buildings sum to the overall: ' + k, g.overall[k], sum(k))
}
eq('overall equals a direct sum of every row', [g.overall.accomGrossNum, g.overall.occNights, g.overall.availNights], [3500, 55, 124])
eq('overall occupancy from nights (55/124)', g.overall.occPct, 44)

// ---- Single building, empty, missing building ----
const one = B.groupByBuilding([row('c1', 'Capri', {}), row('c2', 'Capri', {})])
ok('one building is not a split', one.multi === false && one.groups.length === 1)
ok('isMultiBuilding agrees', B.isMultiBuilding(rows) && !B.isMultiBuilding([row('c1', 'Capri', {})]))
const empty = B.groupByBuilding([])
ok('no rows: no groups, zero overall, no divide by zero', !empty.multi && empty.groups.length === 0 && empty.overall.occPct === 0 && empty.overall.units === 0)
const odd = B.groupByBuilding([row('x', '', { occNights: 1 }), row('c1', 'Capri', {})])
eq('a row with no building is kept under Other, last', odd.groups.map(x => x.building), ['Capri', 'Other'])
ok('Other still counts toward the overall', odd.overall.occNights === 1 && odd.overall.units === 2)
eq('numeric building names sort as numbers', B.groupByBuilding([row('a', '906', {}), row('b', '17WEST', {}), row('c', '1500', {})]).groups.map(x => x.building), ['17WEST', '906', '1500'])

// ---- Legacy rows ----
const legacy = B.sumFig([{ accomNum: 100, occNights: 2, availNights: 4 }, { accomNum: 50, occNights: 1, availNights: 4 }])
ok('rows saved before fees existed carry no feeNum', legacy.feeNum === undefined)
eq('rows with no accomGrossNum fall back to accomNum', legacy.accomGrossNum, 150)
eq('occupancy 3/8', legacy.occPct, 38)
eq('sumFig honours a units count on the row (combining subtotals)', B.sumFig([{ units: 3, occNights: 1, availNights: 2 }, { units: 2 }]).units, 5)
ok('garbage numbers read as zero', B.sumFig([{ accomNum: 'x', occNights: null, availNights: NaN }]).accomNum === 0)

// ---- Statement net by building ----
const map = B.buildingMap(rows)
eq('building map from the rows', map, { l1: 'Lucerne', c1: 'Capri', c2: 'Capri', l2: 'Lucerne' })
const st = B.statementByBuilding([
  { listingId: 'c1', net: 1000.5 }, { listingId: 'c2', net: 200 }, { listingId: 'l1', net: 700 },
  { listingId: 'zz', net: 40 }, { listingId: 'portfolio', net: -25, portfolio: true },
], map)
eq('statement net per building', st.net, { Capri: 1200.5, Lucerne: 700 })
eq('portfolio line and units not on the report are unattributed, not spread', st.unattributed, 15)
ok('the parts add up to the statement', Math.abs(st.net.Capri + st.net.Lucerne + st.unattributed - 1915.5) < 0.001)
ok('no statement units: nothing to show', B.statementByBuilding(null, map).any === false)

// ---- Notes slides: cleaning ----
const cleaned = N.cleanNoteSlides([
  { id: 'a', title: '  Highlights  ', body: '- Sold out NYE\r\n- 4.9 stars' },
  { title: '', body: '' },
  { id: 'a', title: 'What we fixed', body: 'The AC in 101.' },
  { title: 'x'.repeat(200), body: 'y'.repeat(5000) },
  { title: 'Bad\u0000chars\u0007', body: 'line\u0001one' },
  'not an object', null,
  { body: 'body only' },
])
eq('empty slides dropped, others kept in order', cleaned.map(s => s.title.slice(0, 13)), ['Highlights', 'What we fixed', 'xxxxxxxxxxxxx', 'Badchars', 'Notes'])
eq('CRLF becomes LF', cleaned[0].body, '- Sold out NYE\n- 4.9 stars')
ok('duplicate ids are renumbered', new Set(cleaned.map(s => s.id)).size === cleaned.length && cleaned[0].id === 'a' && cleaned[1].id !== 'a')
ok('title capped at 80, body at 2000', cleaned[2].title.length === 80 && cleaned[2].body.length === 2000)
eq('control characters stripped', [cleaned[3].title, cleaned[3].body], ['Badchars', 'lineone'])
eq('at most eight slides', N.cleanNoteSlides(Array.from({ length: 12 }, (_, i) => ({ title: 'T' + i }))).length, 8)
eq('not an array: none', N.cleanNoteSlides({ title: 'x' }), [])
eq('placement end is kept', N.cleanNoteSlides([{ id: 'a', title: 'Talk', body: 'x', placement: 'end' }])[0].placement, 'end')
eq('any other placement is dropped', N.cleanNoteSlides([{ id: 'a', title: 'Talk', body: 'x', placement: 'top' }])[0].placement, undefined)
ok('an unsafe id is replaced', /^n\d+$/.test(N.cleanNoteSlides([{ id: '"><script>', title: 'x' }])[0].id))
// HTML is text: kept verbatim, so React prints it as characters instead of running it.
eq('HTML is kept as literal text (escaped at render), never interpreted', N.cleanNoteSlides([{ title: '<b>Hi</b>', body: '<script>alert(1)</script>' }])[0], { id: 'n1', title: '<b>Hi</b>', body: '<script>alert(1)</script>' })

// ---- Notes slides: reading the body ----
eq('paragraphs and bullets', N.noteBlocks('We had a strong month.\nRates held.\n\n- Sold out NYE\n* 4.9 stars\n• New linens\n\nMore next month.'), [
  { kind: 'p', text: 'We had a strong month.\nRates held.' },
  { kind: 'ul', items: ['Sold out NYE', '4.9 stars', 'New linens'] },
  { kind: 'p', text: 'More next month.' },
])
eq('a paragraph straight after bullets starts a new block', N.noteBlocks('- one\ntwo'), [{ kind: 'ul', items: ['one'] }, { kind: 'p', text: 'two' }])
eq('a dash inside a word is not a bullet', N.noteBlocks('Check-in moved to 4pm'), [{ kind: 'p', text: 'Check-in moved to 4pm' }])
eq('empty body: no blocks', N.noteBlocks(''), [])
eq('non-string body: no blocks', N.noteBlocks(null), [])
ok('blocks hold strings only', N.noteBlocks('- <img src=x onerror=alert(1)>').every(b => b.kind === 'ul' && b.items.every(i => typeof i === 'string')))
eq('new slide gets a fresh id', N.newNoteSlide([{ id: 'n1' }, { id: 'n3' }], 'Highlights'), { id: 'n4', title: 'Highlights', body: '' })
ok('four presets, each with a title', N.NOTE_PRESETS.length === 4 && N.NOTE_PRESETS.every(p => p.title))

// ---- One source of truth: cover = snapshot = table total ----
const Basis = await import('../basis.ts')
const total = B.sumFig(rows)
const snapM = B.snapshotMetricsOf(total)
const table = B.groupByBuilding(rows).overall
for (const b of ['net', 'netota', 'gross']) {
  const cover = Basis.basisTriple(snapM, b)          // the cover and the snapshot cards read snapshot.metrics
  const tbl = Basis.basisTriple(table, b)            // the per-unit table's pinned total
  const unitsSum = rows.reduce((s, r) => s + Basis.basisTriple(r, b).revenue, 0)
  eq('cover = snapshot = table total (' + b + ')', [cover.revenue, cover.adr, cover.revpar], [tbl.revenue, tbl.adr, tbl.revpar])
  ok('the total equals the sum of the units (' + b + ')', Math.abs(tbl.revenue - unitsSum) <= rows.length, tbl.revenue + ' vs ' + unitsSum)
}
eq('snapshot occupancy = table occupancy = nights over nights', [snapM.occPct, table.occPct], [44, 44])
const ms = B.metricSetFromFig(total, { ownerNights: 3, excludedNights: 2 })
eq('the headline MetricSet quotes the same totals', [ms.accomGrossRevenue, ms.occupiedNights, ms.availableNights, ms.occupancyPct, ms.grossRevenue], [3500, 55, 124, 44, 3860])
eq('ADR / RevPAR from the same totals', [ms.adr, ms.revpar], [Math.round(3150 / 55), Math.round(3150 / 124)])
ok('footnote counts carried over', ms.ownerNights === 3 && ms.excludedNights === 2)
ok('no occupied nights: no divide by zero', B.metricSetFromFig(B.sumFig([])).adr === 0)

// ---- Owner notes are never wiped by an older copy (review 2026-12-16) ----
const panelSaved = { noteSlides: [{ id: 'n1', title: 'Highlights', body: '- Sold out NYE' }], noteSlidesAt: '2026-12-16T15:00:00.000Z' }
const staleDeck = { hero: { title: 'Capri + Lucerne' }, noteSlides: [], noteSlidesAt: '' }
eq('a deck save with older notes keeps the stored notes', N.keepNewerNotes(panelSaved, staleDeck).noteSlides, panelSaved.noteSlides)
eq('…and keeps the rest of the deck\'s content', N.keepNewerNotes(panelSaved, staleDeck).hero, staleDeck.hero)
const newerDeck = { noteSlides: [{ id: 'n1', title: 'Highlights', body: 'edited on the deck' }], noteSlidesAt: '2026-12-16T16:00:00.000Z' }
eq('a deck that edited the notes later wins', N.keepNewerNotes(panelSaved, newerDeck).noteSlides[0].body, 'edited on the deck')
eq('nothing stored: incoming as is', N.keepNewerNotes(null, staleDeck), staleDeck)
const base = JSON.stringify([])
eq('unchanged notes: no stamp', N.stampNotes({ noteSlides: [] }, base, 'T').content.noteSlidesAt, undefined)
const stamped = N.stampNotes({ noteSlides: [{ id: 'n1', title: 'x', body: '' }] }, base, '2026-12-16T17:00:00.000Z')
ok('changed notes: stamped, and the baseline moves', stamped.content.noteSlidesAt === '2026-12-16T17:00:00.000Z' && stamped.baseline !== base)

console.log(`report-by-building: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
