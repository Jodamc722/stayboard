// node lib/__tests__/saver-wall.test.mjs — screensaver v3: the big-number wall and Ops watch (2026-12-14).
// Fake listings and buildings only.
const R = await import('../saver-wall.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const now = Date.parse('2026-12-14T21:00:00Z') // 4 PM ET, a Monday

const U = (listing, market, building, state, arrival = false, departure = false) => ({ listing, market, building, state, arrival, departure })
const units = [
  U('a1', 'Miami', 'Alpha', 'occupied', true, true),   // same-day turn
  U('a2', 'Miami', 'Alpha', 'occupied', true, false),
  U('a3', 'Miami', 'Alpha', 'vacant', false, true),
  U('b1', 'Broward', 'Bravo', 'occupied', true, true), // same-day turn
  U('b2', 'Broward', 'Bravo', 'vacant'),
  U('b3', 'Broward', 'Bravo', 'occupied'),
  U('c1', 'North', 'Charlie', 'occupied', true, false),
  U('c2', 'North', 'Charlie', 'vacant'),
]
const T = (listing, kind, done, assignees = 1) => ({ listing, kind, status: done ? 'finished' : 'scheduled', finished_at: done ? '2026-12-14T17:00:00Z' : null, assignees })
const tasks = [
  T('a1', 'clean', false, 0), T('a3', 'clean', true), T('b1', 'clean', true), T('a2', 'inspection', false), T('b1', 'inspection', true),
]
const base = {
  nowMs: now, hourET: 16, units, unitsLastWeek: units.map(u => ({ ...u, state: u.listing === 'b3' ? 'vacant' : u.state })),
  tomorrow: [U('a1', 'Miami', 'Alpha', 'vacant', true, true), U('b2', 'Broward', 'Bravo', 'vacant', true)],
  tasks, maint: [{ listing: 'b2', urgent: true }, { listing: 'a3', urgent: false }],
  cleanWeek: [...Array.from({ length: 6 }, (_, i) => ({ listing: 'a' + (i % 3 + 1), week: 'now', ok: i < 5 })), ...Array.from({ length: 6 }, () => ({ listing: 'b1', week: 'prev', ok: true }))],
  reviews: Array.from({ length: 6 }, (_, i) => ({ listing: i < 5 ? 'a1' : 'b1', stars: i < 3 ? 5 : 4 })),
  glitches: [{ market: 'Miami', open: true, openedToday: true, closedToday: false }, { market: 'Broward', open: false, openedToday: false, closedToday: true }],
  replyMin: { now: 6, prev: 8 }, calls: { now: [9, 10], prev: [8, 10] },
  waiting: { count: 2, longestMin: 18 }, missedCalls: { count: 1, oldestMin: 23 },
}
const by = (tiles) => Object.fromEntries(tiles.map(t => [t.key, t]))

// ── the wall ──
{ const w = by(R.wallTiles(base, 'All'))
  ok('occupancy hero', w.occ.value === '63' && w.occ.unit === '%' && w.occ.hero, JSON.stringify(w.occ))
  ok('occupancy arrow vs same weekday', w.occ.delta && /▲ 13 pts vs last Mon/.test(w.occ.delta.text) && w.occ.delta.good === true, JSON.stringify(w.occ.delta))
  ok('check-ins split by market in full', w.in.value === '4' && w.in.side.join() === '2 Miami,1 Broward,1 Palm Beach', JSON.stringify(w.in))
  ok('never "PB" or "North" on the wall', !JSON.stringify(R.wallTiles(base, 'All')).match(/\bPB\b|\bNorth\b/))
  ok('check-outs', w.out.value === '3')
  ok('cleans done with bar', w.cleans.value === '2' && w.cleans.unit === '/3' && w.cleans.bar === 67)
  ok('reviews 30d', w.reviews.value === '4.5' && w.reviews.sub === '6 reviews', JSON.stringify(w.reviews))
  ok('first reply faster is good', w.reply.value === '6' && w.reply.delta.good === true && /▼ 2 min/.test(w.reply.delta.text))
  ok('calls answered', w.calls.value === '90' && w.calls.delta.good === true)
  ok('maintenance open', w.maint.value === '2')
  ok('cleans before check-in', w.before.value === '83' && w.before.delta.good === false, JSON.stringify(w.before))
  ok('guest issues open', w.issues.value === '1')
  ok('homes with guests', w.house.value === '5' && w.house.sub === 'of 8 homes')
  ok('11 tiles fit the 4x3 with the hero', R.wallTiles(base, 'All').reduce((a, t) => a + (t.hero ? 2 : 1), 0) <= 12) }
{ const m = by(R.wallTiles(base, 'Miami'))
  ok('market view: own homes only', m.occ.value === '67' && m.in.value === '2' && !m.in.side)
  ok('market view: phones and messages are team totals, not shown', !m.reply && !m.calls)
  ok('market view: maintenance by market', m.maint.value === '1')
  ok('market view: reviews under 5 are hidden', !by(R.wallTiles(base, 'Broward')).reviews)
  ok('market view: issues by market', m.issues.value === '1' && by(R.wallTiles(base, 'Broward')).issues.value === '0') }
{ const stale = R.wallTiles({ ...base, tasks: null, maint: null, cleanWeek: null, reviews: null, glitches: null, replyMin: null, calls: null }, 'All')
  ok('stale sources drop their tiles, never a dash', stale.map(t => t.key).join() === 'occ,in,out,house', stale.map(t => t.key).join())
  ok('no value is a dash', !stale.some(t => /–|-/.test(t.value)))
  ok('no units → no wall', R.wallTiles({ ...base, units: null, tasks: null, maint: null, cleanWeek: null, reviews: null, glitches: null, replyMin: null, calls: null }, 'All').length === 0)
  ok('wall markets: All then markets with homes', R.wallMarkets(units).join() === 'All,Miami,Broward,North' && R.wallMarkets(units.filter(u => u.market !== 'North')).join() === 'All,Miami,Broward' && R.wallMarkets(null).length === 0)
  ok('market names', R.MARKET_NAME.North === 'Palm Beach' && R.MARKET_SECONDS === 15) }

// ── ops watch ──
{ const o = by(R.opsTiles(base, 'All'))
  ok('same-day turns not clean / total, with buildings', o.turns.value === '1' && o.turns.unit === '/2' && o.turns.sub === 'not clean yet · Alpha' && o.turns.act === true, JSON.stringify(o.turns))
  ok('label is Same-day turns', o.turns.label === 'Same-day turns')
  ok('unassigned cleans act now', o.unassigned.value === '1' && o.unassigned.sub === 'Alpha' && o.unassigned.act)
  ok('cleans left', o.left.value === '1' && o.left.sub === 'of 3 due today' && !o.left.act)
  ok('homes ready for tonight', o.ready.value === '2' && o.ready.unit === '/4', JSON.stringify(o.ready))
  ok('inspections overdue after 3 PM', o.insp.value === '1' && o.insp.sub === '1 overdue past 3 PM' && o.insp.act)
  ok('inspections before 3 PM are not overdue', !by(R.opsTiles({ ...base, hourET: 11 }, 'All')).insp.act)
  ok('guests waiting', o.waiting.value === '2' && o.waiting.sub === 'on a reply · longest 18 min' && o.waiting.act)
  ok('missed calls', o.missed.value === '1' && o.missed.sub === 'missed · oldest 23 min ago' && o.missed.act)
  ok('urgent maintenance by building', o.urgent.value === '1' && o.urgent.sub === 'Bravo' && o.urgent.act)
  ok('issues opened and closed today', o.glitches.value === '1' && o.glitches.sub === '1 closed today' && !o.glitches.act)
  ok('arrivals tomorrow', o.tomorrow.value === '2' && o.tomorrow.sub === '1 same-day turn')
  ok('12 tiles at most', R.opsTiles(base, 'All').length <= 12)
  ok('never a guest name, phone or code field', R.opsTiles(base, 'All').every(t => Object.keys(t).every(k => ['key', 'label', 'value', 'unit', 'sub', 'delta', 'hero', 'act', 'bar', 'side'].includes(k)))) }
{ const ok0 = by(R.opsTiles({ ...base, tasks: [T('a1', 'clean', true), T('b1', 'clean', true), T('a2', 'inspection', true)], waiting: { count: 0, longestMin: null }, missedCalls: { count: 0, oldestMin: null }, maint: [] }, 'All'))
  ok('all done → no Act now anywhere', !Object.values(ok0).some(t => t.act), JSON.stringify(Object.values(ok0).filter(t => t.act)))
  ok('turns all clean reads so', ok0.turns.sub === 'all clean' && ok0.turns.value === '0')
  ok('zero waiting keeps a plain sub', ok0.waiting.value === '0' && ok0.waiting.sub === 'on a reply') }
{ const b = by(R.opsTiles(base, 'Broward'))
  ok('market ops: turns', b.turns.value === '0' && b.turns.unit === '/1')
  ok('market ops: no team-wide phones', !b.waiting && !b.missed)
  ok('market ops: tomorrow', b.tomorrow.value === '1') }
// PI 12-14: one home base with Big dates (Ray's home map)
{ const covers = { a1: ['alpha 1'], a2: ['alpha 2'], a3: ['alpha 3'], b1: ['bravo 1'], b2: ['bravo 2'], b3: ['bravo 3'], c1: ['charlie 1'], c2: ['charlie 2'], full: ['alpha 2', 'alpha 3'] }
  const u2 = [...units, U('full', 'Miami', 'Alpha', 'occupied')]
  const w = by(R.wallTiles({ ...base, units: u2, covers }, 'All'))
  ok('a booked Full listing fills its halves, each home once', w.house.value === '6' && w.house.sub === 'of 8 homes', JSON.stringify(w.house))
  ok('occupancy on homes', w.occ.value === '75')
  ok('homesOcc without a map counts rows', R.homesOcc(units).all === 8 && R.homesOcc(units, covers).all === 8)
  const off = by(R.wallTiles({ ...base, tasks: [...tasks, T('zz', 'clean', false, 0)], maint: [...base.maint, { listing: 'zz', urgent: true }] }, 'All'))
  ok('tasks on listings outside the base are left out', off.cleans.unit === '/3' && off.maint.value === '2')
  ok('urgent outside the base left out', by(R.opsTiles({ ...base, maint: [{ listing: 'zz', urgent: true }] }, 'All')).urgent.value === '0') }
ok('building list caps with +N', R.buildingList(['A', 'B', 'B', 'C', 'D', 'E']) === 'B · A · C +2')
ok('minutes text', R.minText(6).value === '6' && R.minText(80).value === '1 h 20' && R.minText(120).unit === '')
ok('pts delta level', R.ptsDelta(5, 5).good === null && R.ptsDelta(null, 5) === undefined)

console.log('saver-wall: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
