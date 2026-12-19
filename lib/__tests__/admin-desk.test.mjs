// node lib/__tests__/admin-desk.test.mjs
// The Admin desk's rules (Jon, 2026-10-26): which listings need a person, which tile each row counts
// under, and that a tile's number is exactly the rows its click shows.
const { daysSince, agoShort, optimizeState, photoFlags, rowInTile, tileCounts, worklist, channelCounts, rowWeight, RULES, performance, coverVerdict, refreshSteps, isCombined, unitToken } = await import('../admin-desk-shared.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

const today = '2026-10-26'
const cell = (verdict, extra = {}) => ({ verdict, status: verdict === 'missing' ? null : 'COMPLETED', approval: null, url: null, lastBookingAt: null, bookings90d: 0, since: null, ...extra })
const live = { airbnb2: cell('live'), bookingCom: cell('live'), homeaway2: cell('live'), expedia: cell('live'), googleVacationRentals: cell('missing') }
const row = (over = {}) => ({
  id: 'l1', name: '17WEST - 511 - 2BR', building: '17WEST', market: 'Miami', active: true, guestyStatus: 'active',
  channels: live, verdict: 'live', score: 82, lastOptimized: '2026-09-01T12:00:00Z',
  photos: { count: 32, noCaption: 0, analyzedAt: '2026-09-01T12:00:00Z', photoScore: 78 },
  reviews: { avg: 4.8, count: 40, owed: 0, owedLow: 0, low30: 0, last: '2026-10-20' },
  blocked: null, ...over,
})

// ── dates ──
eq('days since', daysSince('2026-10-01T05:00:00Z', today), 25)
eq('days since none', daysSince(null, today), null)
eq('ago short days', agoShort('2026-10-23', today), '3d')
eq('ago short months', agoShort('2026-07-01', today), '4mo')
eq('ago short never', agoShort(null, today), 'never')

// ── optimize state ──
eq('fresh and scored is ok', optimizeState({ score: 82, lastOptimized: '2026-09-01' }, today), 'ok')
eq('never written', optimizeState({ score: 70, lastOptimized: null }, today), 'never')
eq('low score beats a recent date', optimizeState({ score: 55, lastOptimized: '2026-10-01' }, today), 'low')
eq('stale after 90 days — every 3 months', optimizeState({ score: 80, lastOptimized: '2026-07-01' }, today), 'stale')
eq('89 days is still fresh', optimizeState({ score: 80, lastOptimized: '2026-07-29' }, today), 'ok')

// ── photo flags ──
eq('healthy photos', photoFlags({ count: 32, noCaption: 1, analyzedAt: '2026-09-01', photoScore: 80 }, today), [])
eq('few photos', photoFlags({ count: 9, noCaption: 0, analyzedAt: '2026-09-01', photoScore: 80 }, today), ['few'])
eq('captions by count', photoFlags({ count: 40, noCaption: 5, analyzedAt: '2026-09-01', photoScore: 80 }, today), ['captions'])
eq('captions by share', photoFlags({ count: 20, noCaption: 6, analyzedAt: '2026-09-01', photoScore: 80 }, today), ['captions'])
eq('few photos AND captions both flagged', photoFlags({ count: 10, noCaption: 3, analyzedAt: '2026-09-01', photoScore: 80 }, today), ['few', 'captions'])
eq('never analyzed', photoFlags({ count: 20, noCaption: 0, analyzedAt: null, photoScore: null }, today), ['unanalyzed'])
eq('stale analysis after 90 days', photoFlags({ count: 20, noCaption: 0, analyzedAt: '2026-07-01', photoScore: 70 }, today), ['stale-analysis'])
eq('no photos: nothing to caption or analyze, just few', photoFlags({ count: 0, noCaption: 0, analyzedAt: null, photoScore: null }, today), ['few'])

// ── tiles ──
const rows = [
  row(),
  row({ id: 'l2', name: 'Eden 2204 - Suite', building: 'Eden', market: 'Broward', channels: { ...live, airbnb2: cell('suspended', { approval: 'suspended', since: '2026-10-12T00:00:00Z' }) }, verdict: 'suspended' }),
  row({ id: 'l3', name: 'Arya 1705/2 - Studio', building: 'Arya', channels: { ...live, bookingCom: cell('missing') }, verdict: 'missing', reviews: { avg: 4.2, count: 12, owed: 2, owedLow: 1, low30: 1, last: '2026-10-24' } }),
  row({ id: 'l4', name: 'Botanica 1106', building: 'Botanica', active: false, guestyStatus: 'inactive' }),
  row({ id: 'l5', name: 'Pelican 3 - Studio', building: 'Pelican', lastOptimized: null, score: 48, photos: { count: 8, noCaption: 6, analyzedAt: null, photoScore: null } }),
  row({ id: 'l6', name: 'Elser 4418 - 3BR', building: 'Elser', blocked: { nights: 12, reason: 'Maintenance', openEnded: false, from: '2026-10-20', linked: false } }),
  row({ id: 'l7', name: 'Capri 115', building: 'Capri', blocked: { nights: 3, reason: 'Blocked by another listing', openEnded: false, from: '2026-10-25', linked: true } }),
]
const t = tileCounts(rows, today)
eq('all', t.all, 7)
eq('live everywhere counts only active rows with no major problem', t.liveAll, 4)
eq('not for sale', t.notForSale, 1)
eq('not connected', t.notConnected, 1)
eq('offline in Guesty', t.offline, 1)
eq('reply owed', t.replyOwed, 1)
eq('low reviews', t.lowReviews, 1)
eq('never optimized', t.neverOptimized, 1)
eq('optimize again (stale or low) excludes never', t.staleOptimized, 0)
eq('captions missing', t.captions, 1)
eq('photos to analyze', t.unanalyzed, 1)
eq('blocked now ignores sibling auto-blocks', t.blocked, 1)
// A tile's count is its filter — the same function both ways.
for (const k of Object.keys(t)) eq('tile ' + k + ' count = filtered rows', rows.filter(r => rowInTile(r, k, today)).length, t[k])

// ── channel strip ──
const cc = channelCounts(rows, ['airbnb2', 'bookingCom'])
eq('airbnb strip', { live: cc[0].live, suspended: cc[0].suspended }, { live: 5, suspended: 1 })
eq('booking strip', { live: cc[1].live, missing: cc[1].missing }, { live: 5, missing: 1 })

// ── do now ──
const w = worklist(rows, today)
eq('worst first', w.slice(0, 2).map(x => x.kind + ':' + x.listingId), ['channel:l2', 'reply:l3'])
eq('suspended line says since and the approval', w[0].why.indexOf('since 2026-10-12') >= 0 && w[0].why.indexOf('suspended') >= 0, true)
eq('suspended goes to the channels page for that listing', w[0].href, '/channels?listing=l2&problems=1')
eq('reply with a low review is high', w.find(x => x.kind === 'reply').severity, 'high')
eq('reply opens the unit reviews tab', w.find(x => x.kind === 'reply').href, '/listings/l3#reviews')
eq('missing channel is medium', w.find(x => x.kind === 'channel' && x.listingId === 'l3').severity, 'medium')
eq('long block is a line; the 3-night sibling block is not', w.filter(x => x.kind === 'blocked').map(x => x.listingId), ['l6'])
eq('never optimized + low score = one optimize line', w.filter(x => x.kind === 'optimize' && x.listingId === 'l5').length, 1)
eq('never optimized title', w.find(x => x.kind === 'optimize' && x.listingId === 'l5').title, 'Never optimized')
eq('photos line names every fault', w.find(x => x.kind === 'photos').title, 'Photos — only 8 photos, 6 without a caption, never analyzed')
eq('inactive listing has no lines', w.filter(x => x.listingId === 'l4').length, 0)
eq('healthy listing has no lines', w.filter(x => x.listingId === 'l1').length, 0)
eq('weight: suspended outranks never-optimized', rowWeight(rows[1], today) > rowWeight(rows[4], today), true)
eq('weight: inactive sinks', rowWeight(rows[3], today), -1)
eq('rules are exported for the hover text', RULES.replyWindowDays, 30)

// ── a channel missing on a quarter of the book is one line, not one per listing ──
const many = []
for (let i = 0; i < 20; i++) many.push(row({ id: 'm' + i, name: 'Unit ' + i, building: 'Big', channels: { ...live, expedia: cell(i < 12 ? 'missing' : 'live') }, verdict: i < 12 ? 'missing' : 'live' }))
many.push(row({ id: 'x1', name: 'Odd one', building: 'Big', channels: { ...live, bookingCom: cell('missing') }, verdict: 'missing' }))
const wm = worklist(many, today)
eq('expedia collapses to one portfolio line', wm.filter(x => x.kind === 'channel' && x.channel === 'expedia').length, 1)
eq('the portfolio line names the count', wm.find(x => x.channel === 'expedia').title, 'Expedia — not connected on 12 of 21 active listings')
eq('the portfolio line opens the channel on /channels', wm.find(x => x.channel === 'expedia').href, '/channels?channel=expedia&problems=1')
eq('a channel missing on one listing still gets its own line', wm.filter(x => x.kind === 'channel' && x.channel === 'bookingCom').map(x => x.listingId), ['x1'])
eq('tiles still count every missing listing', tileCounts(many, today).notConnected, 13)

// ── performing poorly → refresh (Jon, 2026-10-26) ──
const perfRow = (over = {}) => row({ id: 'p1', name: 'Eden 2210 - Suite', building: 'Eden', perf: { bookings90: 4, occ90: 0.31, revparIndex: 0.62, peers: 9 }, cover: { quality: 41, kind: 'property', shotType: 'wide', category: 'bathroom' }, ...over })
eq('38% under peers is poor', performance(perfRow()).state, 'poor')
eq('poor says how far under and the peers', performance(perfRow()).why, 'RevPAR 38% under its building peers over 90 days (9 earning units) · occupancy 31%')
eq('20% under is watch', performance(perfRow({ perf: { bookings90: 6, occ90: 0.5, revparIndex: 0.8, peers: 9 } })).state, 'watch')
eq('over peers is ok', performance(perfRow({ perf: { bookings90: 9, occ90: 0.7, revparIndex: 1.1, peers: 9 } })).state, 'ok')
eq('no peers → unknown, never poor', performance(perfRow({ perf: { bookings90: 1, occ90: 0.1, revparIndex: 0.3, peers: 1 } })).state, 'unknown')
eq('inactive → unknown', performance(perfRow({ active: false })).state, 'unknown')
// Combined listings (the whole apartment sold alongside its halves) are never "poor".
eq('unit token', unitToken('Arya 1705/1 - Studio'), 'Arya 1705/1')
eq('"Full" is combined', isCombined('3316 Full - 4 BR', ['3316/1', '3316/2']), true)
eq('a parent of two halves is combined without saying Full', isCombined('Arya 1705 - 2BR', ['Arya 1705/1', 'Arya 1705/2', 'Arya 1704']), true)
eq('a half is not combined', isCombined('Arya 1705/1 - Studio', ['Arya 1705', 'Arya 1705/2']), false)
eq('a plain unit is not combined', isCombined('Eden 2204 - Suite', ['Eden 2206', 'Eden 2210']), false)
eq('a unit blocked with no end date is not "poor" — it is out of service', performance(perfRow({ blocked: { nights: 14, reason: 'Other', openEnded: true, from: '2025-05-14', linked: false } })).state, 'unknown')
eq('a short block does not hide a poor unit', performance(perfRow({ blocked: { nights: 3, reason: 'Maintenance', openEnded: false, from: '2026-10-24', linked: false } })).state, 'poor')
eq('combined → unknown even at 25% of peers', performance(perfRow({ perf: { bookings90: 2, occ90: 0.04, revparIndex: 0.25, peers: 16, combined: true } })).state, 'unknown')
eq('a bathroom cover at 41 is weak', coverVerdict({ quality: 41, kind: 'property', shotType: 'wide', category: 'bathroom' }), { weak: true, why: 'quality 41, bathroom as the cover' })
eq('a stock cover is weak', coverVerdict({ quality: 90, kind: 'stock', shotType: 'wide', category: 'living' }).weak, true)
eq('a bright wide living cover is fine', coverVerdict({ quality: 84, kind: 'property', shotType: 'wide', category: 'living' }).weak, false)
eq('unanalyzed cover is not called weak', coverVerdict(null).weak, false)
const steps = refreshSteps(perfRow({ lastOptimized: '2026-05-01', photos: { count: 22, noCaption: 7, analyzedAt: '2026-05-01', photoScore: 70 }, reviews: { avg: 4.1, count: 10, owed: 0, owedLow: 0, low30: 2, last: '2026-10-20' } }), today)
eq('refresh steps in paying order: cover, re-order, captions, copy, reviews, rate', steps.map(x => x.split(' ').slice(0, 3).join(' ')), ['New cover photo', 'Re-run the photo', 'Caption the 7', 'Re-optimize the title', 'Read the 2', 'Check the rate'])
eq('a decent cover on a poor unit is still worth trying to beat', refreshSteps(perfRow({ cover: { quality: 72, kind: 'property', shotType: 'wide', category: 'living' } }), today)[0].startsWith('Try a new cover'), true)
eq('no analysis → run it and pick the cover', refreshSteps(perfRow({ cover: null, photos: { count: 20, noCaption: 0, analyzedAt: null, photoScore: null } }), today)[0].startsWith('Run the photo analysis'), true)
const wp = worklist([perfRow()], today)
eq('a poor unit gets a Refresh line', wp.filter(x => x.kind === 'refresh').length, 1)
eq('refresh is high when the cover is weak', wp.find(x => x.kind === 'refresh').severity, 'high')
eq('refresh line title', wp.find(x => x.kind === 'refresh').title, 'Underperforming — RevPAR 38% under its building peers · refresh')
eq('refresh carries its steps', wp.find(x => x.kind === 'refresh').steps.length >= 2, true)
eq('refresh opens the photos tab (the cover lives there)', wp.find(x => x.kind === 'refresh').href, '/listings/p1#photos')
eq('refresh outranks the optimize line on the same unit', wp.map(x => x.kind).indexOf('refresh') < wp.map(x => x.kind).indexOf('optimize') || wp.map(x => x.kind).indexOf('optimize') < 0, true)
eq('refresh tile counts the poor units', tileCounts([perfRow(), row()], today).refresh, 1)
eq('a watch unit is not a refresh', worklist([perfRow({ perf: { bookings90: 6, occ90: 0.5, revparIndex: 0.8, peers: 9 } })], today).filter(x => x.kind === 'refresh').length, 0)
eq('weight: poor performer outranks a stale optimization', rowWeight(perfRow(), today) > rowWeight(row({ lastOptimized: '2026-06-01' }), today), true)

// ── the three priorities (Jon, 2026-12-18) ──
{
  const { offAirbnbRows, topBuildingGaps, newBuildings, setupSteps, isNewListing } = await import('../admin-desk-shared.ts')
  const T = '2026-12-18'
  const ch = (over = {}) => ({ ...live, ...over })
  const off1 = row({ id: 'a1', name: 'Gale 301', building: 'Gale', tier: 'high', channels: ch({ airbnb2: cell('suspended', { bookings90d: 2 }) }) })
  const off2 = row({ id: 'a2', name: 'Eden 101', building: 'Eden', tier: 'standard', channels: ch({ airbnb2: cell('delisted', { bookings90d: 7 }) }) })
  const offOk = row({ id: 'a3', name: 'Eden 102', building: 'Eden', channels: ch({ airbnb2: cell('disconnected') }), offOnPurpose: ['airbnb2'] })
  const never = row({ id: 'a4', name: 'Eden 103', building: 'Eden', channels: ch({ airbnb2: cell('missing') }) })
  eq('off Airbnb: most bookings lost first, off on purpose and never-connected left out', offAirbnbRows([off1, off2, offOk, never]).map(r => r.id), ['a2', 'a1'])
  eq('off Airbnb tile = the list', tileCounts([off1, off2, offOk, never], T).offAirbnb, 2)
  eq('off on purpose is not "not for sale"', rowInTile(offOk, 'notForSale', T), false)
  eq('off on purpose is no Do-now line', worklist([offOk], T).filter(w => w.kind === 'channel').length, 0)

  const g1 = row({ id: 'g1', name: 'Gale 401', building: 'Gale', tier: 'high', channels: ch({ expedia: cell('missing'), homeaway2: cell('failed') }) })
  const g2 = row({ id: 'g2', name: 'Gale 402', building: 'Gale', tier: 'high', channels: ch({ expedia: cell('missing') }) })
  const g3 = row({ id: 'g3', name: 'Gale 403', building: 'Gale', tier: 'high', channels: ch({ expedia: cell('missing') }), offOnPurpose: ['expedia'] })
  const s1 = row({ id: 's1', name: 'Eden 201', building: 'Eden', tier: 'standard', channels: ch({ expedia: cell('missing') }) })
  const top = topBuildingGaps([g1, g2, g3, s1, off1])
  eq('top buildings: only High buildings', top.map(b => b.building), ['Gale'])
  eq('top buildings: units counted, Airbnb outage left to priority 1, off on purpose skipped', [top[0].units, top[0].gaps.length], [4, 3])
  eq('top buildings: per channel', top[0].byChannel, [{ channel: 'homeaway2', n: 1 }, { channel: 'expedia', n: 2 }])
  eq('a quiet channel is not a gap', topBuildingGaps([row({ tier: 'high', channels: ch({ expedia: cell('stale') }) })]).length, 0)
  eq('topGap tile', tileCounts([g1, g2, g3, s1, off1], T).topGap, 2)

  const n1 = row({ id: 'n1', name: 'Vela 101', building: 'Vela', createdAt: '2026-11-30T10:00:00Z', channels: ch({ expedia: cell('missing'), bookingCom: cell('missing') }), lastOptimized: null, cleaningFee: null })
  const n2 = row({ id: 'n2', name: 'Vela 102', building: 'Vela', createdAt: '2026-12-01T10:00:00Z', cleaningFee: 150 })
  const n3 = row({ id: 'n3', name: 'Gale 501', building: 'Gale', createdAt: '2026-12-10T10:00:00Z', channels: ch({ expedia: cell('missing') }), offOnPurpose: ['expedia'], cleaningFee: 120 })
  const old = row({ id: 'o1', name: 'Gale 101', building: 'Gale', createdAt: '2025-01-01T10:00:00Z' })
  eq('new = created in the last 90 days', [isNewListing(n1, T), isNewListing(old, T), isNewListing(row({ createdAt: null }), T)], [true, false, false])
  eq('setup steps: channels, fee, optimized, photos', setupSteps(n1, T).filter(x => !x.done).map(x => x.key), ['bookingCom', 'expedia', 'fee', 'optimized'])
  eq('off on purpose is not a setup step', setupSteps(n3, T).some(x => x.key === 'expedia'), false)
  const nb = newBuildings([n1, n2, n3, old], T)
  eq('new buildings: ready ones drop off, a fresh building is flagged new', nb.map(b => [b.building, b.newBuilding, b.ready, b.units.length]), [['Vela', true, 1, 2]])
  eq('new buildings: started on the first unit', nb[0].since, '2026-11-30')
  eq('newSetup tile', tileCounts([n1, n2, n3, old], T).newSetup, 1)
}

// ── one smart to-do list, snooze, the KPIs (Jon, 2026-12-19) ──
{
  const { deskTasks, isSnoozed, addDays, kpiValues, withToday, kpiAgo, WEIGHTS } = await import('../admin-desk-shared.ts')
  const T = '2026-12-19'
  const ch = (over = {}) => ({ ...live, ...over })
  const air = row({ lastOptimized: '2026-12-01', id: 'x1', name: 'Eden 101', building: 'Eden', channels: ch({ airbnb2: cell('suspended') }) })
  const bkg = row({ lastOptimized: '2026-12-01', id: 'x2', name: 'Eden 102', building: 'Eden', channels: ch({ bookingCom: cell('failed') }) })
  const aux = row({ lastOptimized: '2026-12-01', id: 'x3', name: 'Eden 103', building: 'Eden', channels: ch({ hopper: cell('disconnected') }) })
  const reply = row({ lastOptimized: '2026-12-01', id: 'x4', name: 'Eden 104', building: 'Eden', reviews: { avg: 4, count: 5, owed: 1, owedLow: 0, low30: 0, last: '2026-12-15' } })
  const fee = row({ lastOptimized: '2026-12-01', id: 'x5', name: 'Eden 105', building: 'Eden', cleaningFee: null })
  const t = deskTasks([aux, reply, bkg, air, fee], T)
  eq('order: Airbnb, no fee, Booking, reply, small channel', t.map(x => x.key), ['ch:x1:airbnb2', 'fee:x5', 'ch:x2:bookingCom', 'reply:x4', 'ch:x3:hopper'])
  eq('Airbnb and the missing fee are urgent; a small channel is not', t.map(x => x.urgent), [true, true, false, false, false])
  const lost = row({ lastOptimized: '2026-12-01', id: 'x6', name: 'Gale 1', building: 'Gale', tier: 'high', channels: ch({ expedia: cell('suspended', { bookings90d: 6 }) }) })
  eq('bookings at stake and a top building lift an Expedia outage over a plain Airbnb one', deskTasks([air, lost], T)[0].key, 'ch:x6:expedia')
  eq('off on purpose is never a task', deskTasks([row({ lastOptimized: '2026-12-01', channels: ch({ airbnb2: cell('suspended') }), offOnPurpose: ['airbnb2'] })], T).length, 0)
  eq('never on Airbnb is a task, scored under a broken one', deskTasks([row({ lastOptimized: '2026-12-01', id: 'x7', channels: ch({ airbnb2: cell('missing') }) })], T)[0].score, WEIGHTS.airbnbNever)
  const extras = {
    fees: { groups: [{ key: 'rate|Eden|Expedia', kind: 'rate', building: 'Eden', channel: 'Expedia', n: 3, short: 0 }, { key: 'fee|Eden|Vrbo', kind: 'fee', building: 'Eden', channel: 'Vrbo', n: 2, short: 120, verdict: 'false' }] },
    expedia: { promos: [], buildings: [{ building: 'Gale', onPromo: 4, promos: [{ name: 'Member Deal', count: 4 }] }] },
    guidebooks: [{ building: 'Gale', n: 5, listingIds: [] }],
  }
  const tx = deskTasks([row({ lastOptimized: '2026-12-01' })], T, extras)
  eq('low rate, Expedia promotion and guidebooks become tasks; a false alarm does not', tx.map(x => x.label).sort(), ['Expedia promo', 'Guidebook', 'Low rate'])
  eq('Expedia promotion outranks a low rate, guidebooks come last', tx.map(x => x.label), ['Expedia promo', 'Low rate', 'Guidebook'])
  eq('snoozed until tomorrow is hidden today', isSnoozed({ k: { until: addDays(T, 1) } }, 'k', T), true)
  eq('snooze ends on its day', isSnoozed({ k: { until: T } }, 'k', T), false)
  eq('add days', addDays('2026-12-30', 3), '2027-01-02')
  const k = kpiValues([air, bkg, aux, reply, fee], T, extras)
  eq('KPIs', [k.offAirbnb, k.offOta, k.offAux, k.noFee, k.expediaPromo, k.lowRate, k.feeShort, k.replyOwed, k.guidebooks], [1, 1, 1, 1, 4, 3, 0, 1, 5])
  let h = withToday({}, '2026-12-10', { ...k, offAirbnb: 4 })
  h = withToday(h, T, k)
  eq('a week ago reads the closest earlier day', kpiAgo(h, 'offAirbnb', T, 7), 4)
  eq('no history that old → null', kpiAgo(h, 'offAirbnb', T, 30), null)
  eq('history keeps the newest days', Object.keys(withToday(h, '2026-12-20', k, 2)), ['2026-12-19', '2026-12-20'])
}

console.log(`admin-desk: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
