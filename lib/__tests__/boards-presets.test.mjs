// node lib/__tests__/boards-presets.test.mjs
// ROLE AND MARKET PRESETS on My board (Jon, 2026-12-12): roles, markets, who may set them, the market of a unit, and the
// rolled-up market cards each role's board gets.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const P = await import('../boards-presets-rules.ts')
const B = await import('../boards-rules.ts')
const S = await import('../boards-sources-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── Roles ──
eq('four roles', P.PRESET_ROLES.map(r => r.key), ['field', 'ops', 'guest', 'leadership'])
eq('field areas', P.roleDef('field').areas, ['Cleans', 'Inspections', 'Maintenance', 'Supplies'])
eq('ops areas', P.roleDef('ops').areas, ['Cleans', 'Inspections', 'Maintenance', 'Owners', 'Vendors'])
eq('guest areas', P.roleDef('guest').areas, ['Guest issues', 'Reviews', 'Refunds', 'Reservations'])
ok('no role turns money on', P.PRESET_ROLES.every(r => !('money' in r.sources)))
ok('guest gets no field roll-ups', !P.roleDef('guest').feeds.includes('late') && !P.roleDef('guest').feeds.includes('unassigned'))
ok('field gets no guest queues', !P.roleDef('field').feeds.some(f => ['reviews', 'waiting', 'notices', 'guestIssues'].includes(f)))
eq('unknown role', P.roleDef('boss'), null)
eq('role case', P.roleDef(' Field ')?.key, 'field')

// ── Markets ──
eq('North is West Palm Beach', P.marketFrom('West Palm Beach'), 'North')
eq('wpb', P.marketFrom('WPB'), 'North')
eq('broward', P.marketFrom('broward'), 'Broward')
eq('unknown market', P.marketFrom('Tampa'), null)
eq('both = all three', P.cleanMarkets(['both']), ['Miami', 'Broward', 'North'])
eq('all = all three', P.cleanMarkets('all'), ['Miami', 'Broward', 'North'])
eq('app order, deduped, unknown dropped', P.cleanMarkets(['North', 'Tampa', 'broward', 'Broward']), ['Broward', 'North'])
eq('string list', P.cleanMarkets('Miami, West Palm'), ['Miami', 'North'])
eq('not a list', P.cleanMarkets(null), [])
eq('label two', P.marketsLabel(['Broward', 'North']), 'Broward and West Palm Beach')
eq('label all', P.marketsLabel(['Miami', 'Broward', 'North']), 'all markets')
eq('label one', P.marketsLabel(['Miami']), 'Miami')

// ── The stored preset ──
const good = { role: 'field', markets: ['North', 'Broward'], setBy: 'Jon@Stay-Hospitality.com', setByName: 'Jon', setAt: '2026-12-12T15:00:00.000Z' }
eq('clean preset', P.cleanPreset(good), { role: 'field', markets: ['Broward', 'North'], setBy: 'jon@stay-hospitality.com', setByName: 'Jon', setAt: '2026-12-12T15:00:00.000Z' })
eq('no markets is no preset', P.cleanPreset({ role: 'field', markets: [] }), null)
eq('bad role is no preset', P.cleanPreset({ role: 'king', markets: ['Miami'] }), null)
eq('not an object', P.cleanPreset('field'), null)
ok('same preset', P.samePreset({ role: 'ops', markets: ['Miami', 'Broward', 'North'] }, P.cleanPreset({ role: 'ops', markets: ['all'] })))
ok('markets differ', !P.samePreset({ role: 'ops', markets: ['Miami'] }, { role: 'ops', markets: ['Broward'] }))
ok('role differs', !P.samePreset({ role: 'ops', markets: ['Miami'] }, { role: 'field', markets: ['Miami'] }))
eq('preset line', P.presetLine(P.cleanPreset(good)), 'Field coordinator · Broward and West Palm Beach · set by Jon')

// ── Only the admin path writes a preset (lib/boards-rules cleanSettings) ──
const stored = P.cleanPreset(good)
const prev = { ...B.DEFAULT_SETTINGS, setupDone: true, work: true, preset: stored }
const mine = B.cleanSettings({ work: false, preset: { role: 'leadership', markets: ['all'] } }, prev)
eq('a person cannot change their preset', mine.preset, stored)
eq('a person can still change sources', mine.work, false)
eq('a person cannot add a preset', B.cleanSettings({ preset: { role: 'ops', markets: ['Miami'] } }, B.DEFAULT_SETTINGS).preset, undefined)
eq('a person cannot clear it', B.cleanSettings({ preset: null }, prev).preset, stored)
eq('read back from the row keeps it', B.cleanSettings(prev, prev).preset, stored)
eq('admin path sets it', B.cleanSettings({ preset: { role: 'guest', markets: ['all'], setBy: 'jon@stay-hospitality.com' } }, prev, { preset: true }).preset.role, 'guest')
eq('admin path clears it', B.cleanSettings({ preset: null }, prev, { preset: true }).preset, undefined)
eq('admin path with a broken preset clears it', B.cleanSettings({ preset: { role: 'x' } }, prev, { preset: true }).preset, undefined)

// ── Areas and sources a preset brings ──
eq('areas merge, theirs first, none removed', P.mergeAreaNames([{ name: 'Personal' }, { name: 'cleans' }], 'field'), ['Personal', 'cleans', 'Inspections', 'Maintenance', 'Supplies'])
eq('new board areas', P.mergeAreaNames([], 'guest'), ['Guest issues', 'Reviews', 'Refunds', 'Reservations'])
eq('at most 12', P.mergeAreaNames(Array.from({ length: 11 }, (_, i) => ({ name: 'A' + i })), 'ops').length, 12)
eq('field sources: no email', P.presetSources('field', true), { work: true, slack: true })
eq('ops sources with Google', P.presetSources('ops', true), { work: true, slack: true, gmail: true })
eq('ops sources without Google: email stays off', P.presetSources('ops', false), { work: true, slack: true })

// ── The market of a unit ──
const ix = P.unitIndex(
  [
    { id: 'L1', nickname: 'Eden 204', building: 'Eden', address_city: 'Fort Lauderdale' },
    { id: 'L2', nickname: 'Arya 1705/2', building: 'Arya', address_city: 'Miami' },
    { id: 'L3', nickname: 'Capri 115', building: 'Capri', address_city: 'Lake Worth Beach' },
    { id: 'L4', nickname: 'Botanica 3', building: 'Botanica', address_city: 'Fort Lauderdale' },
    { id: 'L5', nickname: 'Seaside 9', building: '', address_city: 'Hollywood' },
  ],
  [
    { home_id: 10, reference_property_id: 'L1', name: 'Eden 204 (BW)' },
    { home_id: 11, reference_property_id: null, name: 'Lucerne 2B' },
    { home_id: 12, reference_property_id: null, name: 'Mystery Place 4' },
    { home_id: 13, reference_property_id: 'L4', name: 'Botanica 3' },
  ],
)
eq('listing market (building)', ix.listings.L2.market, 'Miami')
eq('listing market (city fallback)', ix.listings.L5.market, 'Broward')
eq('North listing', ix.listings.L3.market, 'North')
ok('vendor building flagged', ix.listings.L4.vendor && !ix.listings.L1.vendor)
eq('task by listing', P.taskUnit({ reference_property_id: 'L2', home_id: null }, ix).market, 'Miami')
eq('task by home → listing', P.taskUnit({ home_id: 10 }, ix), { market: 'Broward', name: 'Eden 204 (BW)', vendor: false })
eq('task by home name, known building', P.taskUnit({ home_id: 11 }, ix).market, 'North')
eq('task by unknown name: no market, never a Miami guess', P.taskUnit({ home_id: 12 }, ix).market, null)
eq('glitch by listing', P.listingUnit('L3', 'whatever', ix).market, 'North')
eq('glitch by unit name', P.listingUnit(null, 'Arya 1705/2', ix).market, 'Miami')
eq('glitch by building in name', P.listingUnit(null, 'Arya 2201', ix).market, 'Miami')
eq('glitch by a known building not in the listings', P.listingUnit(null, 'Salato 3', ix).market, 'Broward')
eq('glitch nowhere', P.listingUnit(null, 'Somewhere 1', ix).market, null)
eq('known market', P.knownMarketOf('Nomad 409'), 'Miami')
eq('unknown name', P.knownMarketOf('Full house'), null)
ok('unplaced only on an all-markets board', P.wantsMarket(['Miami', 'Broward', 'North'], null) && !P.wantsMarket(['Miami'], null))

// ── The cards ──
const today = '2026-12-12'
const tasks = [
  { id: 't1', name: 'Departure clean', status: 'created', scheduled_date: '2026-12-10', type_department: 'housekeeping', home_id: 10, assignee_id: 77, assignees: [] },
  { id: 't2', name: 'AC repair', status: 'in_progress', scheduled_date: '2026-12-11', type_department: 'maintenance', home_id: null, reference_property_id: 'L3', assignee_id: 5, assignees: [] },
  { id: 't3', name: 'Departure clean', status: 'created', scheduled_date: '2026-12-12', type_department: 'housekeeping', home_id: null, reference_property_id: 'L2', assignee_id: null, assignees: [] },
  { id: 't4', name: 'Inspection', status: 'created', scheduled_date: '2026-12-13', type_department: 'inspection', home_id: 11, assignee_id: null, assignees: [] },
  { id: 't5', name: 'Departure clean', status: 'created', scheduled_date: '2026-12-12', type_department: 'housekeeping', home_id: 10, assignee_id: null, assignees: [{ id: 9 }] },
  { id: 't6', name: 'Departure clean', status: 'created', scheduled_date: '2026-12-09', type_department: 'housekeeping', home_id: 13, assignee_id: null, assignees: [] },
  { id: 't7', name: 'Departure clean', status: 'finished', scheduled_date: '2026-12-10', type_department: 'housekeeping', home_id: 10, assignee_id: null, assignees: [] },
  { id: 't8', name: 'Light bulb', status: 'created', scheduled_date: '2026-12-12', type_department: 'maintenance', home_id: 11, assignee_id: null, assignees: [] },
]
const late = P.lateCards(tasks, ix, ['Broward', 'North'], today, null)
eq('late: one card per market', late.map(c => c.key), ['lh:mkt:broward:late:2026-12-12', 'lh:mkt:north:late:2026-12-12'])
ok('late: market named in the title', late[0].title.endsWith('· Broward') && late[1].title.endsWith('· West Palm Beach'))
ok('late: vendor building left out (Botanica)', !late.some(c => /Botanica/.test(c.notes || '')))
ok('late: finished tasks left out', late[0].title.startsWith('1 late'))
eq('late: own tasks left out', P.lateCards(tasks, ix, ['Broward'], today, '77').length, 0)
eq('late: Miami board sees no Broward', P.lateCards(tasks, ix, ['Miami'], today, null).length, 0)
const open = P.unassignedCards(tasks, ix, ['Miami', 'Broward', 'North'], today)
eq('unassigned: per market per day', open.map(c => c.key), ['lh:mkt:miami:open:2026-12-12', 'lh:mkt:north:open:2026-12-13'])
ok('unassigned: a task with an assignee in the list is not unassigned', !open.some(c => /Eden/.test(c.notes || '')))
ok('unassigned: maintenance is not a clean', !open.some(c => /Light bulb/.test(c.notes || '')))
eq('unassigned: today is high, tomorrow waits', open.map(c => c.bucket), ['high', 'inbox'])
ok('unassigned: tomorrow says so', /tomorrow · West Palm Beach$/.test(open[1].title))

const glitches = [
  { id: 'g1', status: 'open', category: 'AC', glitch_type: null, unit: 'Eden 204', listing_id: 'L1', due_date: null, priority: 'high', assignee: null, assignee_person_id: null, guest_name: 'Maria Lopez', overview: 'door code 4471 broken' },
  { id: 'g2', status: 'in_progress', category: 'Wifi', glitch_type: null, unit: 'Arya 1705/2', listing_id: null, due_date: '2026-12-10', priority: null, assignee: 'Karla', assignee_person_id: null },
  { id: 'g3', status: 'in_progress', category: 'Noise', glitch_type: null, unit: 'Capri 115', listing_id: 'L3', due_date: '2026-12-20', priority: null, assignee: 'Guillermo', assignee_person_id: 77 },
  { id: 'g4', status: 'closed', category: 'Towels', glitch_type: null, unit: 'Eden 204', listing_id: 'L1', due_date: null, priority: null, assignee: null, assignee_person_id: null },
  { id: 'g5', status: 'open', category: 'Lockout', glitch_type: null, unit: 'Somewhere 1', listing_id: null, due_date: null, priority: null, assignee: null, assignee_person_id: null },
]
const gaps = P.glitchGapCards(glitches, ix, ['Miami', 'Broward', 'North'], today, { bwId: null, name: null })
eq('glitch gaps: no owner or late, per market, unplaced last', gaps.map(c => c.key), ['lh:mkt:miami:glitches:2026-12-12', 'lh:mkt:broward:glitches:2026-12-12', 'lh:mkt:other:glitches:2026-12-12'])
ok('glitch gaps: an owned glitch on time is left out', !gaps.some(c => /Noise/.test(c.notes || '')))
ok('glitch gaps: urgent goes high', gaps[1].bucket === 'high')
ok('no guest name or door code on any card', !JSON.stringify(gaps).match(/Maria|Lopez|4471|door code/i))
eq('glitch gaps: own glitches left out', P.glitchGapCards(glitches, ix, ['North'], today, { bwId: '77', name: null }).length, 0)
eq('glitch gaps: unplaced not on a one-market board', P.glitchGapCards(glitches, ix, ['Broward'], today, { bwId: null, name: null }).map(c => c.key), ['lh:mkt:broward:glitches:2026-12-12'])
const gi = P.guestIssueCards(glitches, ix, ['Miami', 'Broward', 'North'], today, { bwId: null, name: null })
eq('guest issues: every open one, per market', gi.map(c => c.title), ['1 open guest issue · Miami', '1 open guest issue · Broward', '1 open guest issue · West Palm Beach', '1 open guest issue · units with no market'])
ok('guest issues: stage shown, no guest name', /in progress/.test(gi[0].notes) && !JSON.stringify(gi).match(/Maria|4471/))

const reviews = [
  { id: 'r1', listing_id: 'L2', rating: 2, has_reply: false, dismissed: false, removed_at: null, created_at: '2026-12-08T10:00:00Z' },
  { id: 'r2', listing_id: 'L2', rating: 3, has_reply: false, dismissed: false, removed_at: null, created_at: '2026-12-09T10:00:00Z' },
  { id: 'r3', listing_id: 'L2', rating: 2, has_reply: true, dismissed: false, removed_at: null, created_at: '2026-12-09T10:00:00Z' },
  { id: 'r4', listing_id: 'L1', rating: 5, has_reply: false, dismissed: false, removed_at: null, created_at: '2026-12-09T10:00:00Z' },
  { id: 'r5', listing_id: 'L1', rating: 1, has_reply: false, dismissed: true, removed_at: null, created_at: '2026-12-09T10:00:00Z' },
  { id: 'r6', listing_id: 'L1', rating: null, has_reply: false, dismissed: false, removed_at: null, created_at: '2026-12-09T10:00:00Z' },
]
const rv = P.reviewCards(reviews, ix, ['Miami', 'Broward'], today)
eq('reviews: low, unanswered, not dismissed, rated', rv.map(c => [c.key, c.title]), [['lh:mkt:miami:reviews:2026-12-12', '2 low reviews need a reply · Miami']])
ok('reviews: worst first, a 2★ is high', /^2★/.test(rv[0].notes) && rv[0].bucket === 'high')

const waiting = [{ conversation_id: 'c1', listing_id: 'L3', overdue: true }, { conversation_id: 'c2', listing_id: 'L3', overdue: false }, { conversation_id: 'c3', listing_id: 'L1', overdue: false }]
const wt = P.waitingCards(waiting, ix, ['North'], today)
eq('waiting: per market', wt.map(c => c.title), ['2 guests are waiting on a reply · West Palm Beach'])
ok('waiting: past reply-by goes high', wt[0].bucket === 'high' && /^1 past the reply-by time/.test(wt[0].notes))

const notices = [
  { id: 'n1', property_id: 'salato', listing_id: null, unit_no: '3', arrival_date: '2026-12-13', sent_at: null, deleted_at: null },
  { id: 'n2', property_id: 'elser', listing_id: null, unit_no: '906', arrival_date: '2026-12-12', sent_at: null, deleted_at: null },
  { id: 'n3', property_id: 'elser', listing_id: null, unit_no: '1001', arrival_date: '2026-12-20', sent_at: null, deleted_at: null },
  { id: 'n4', property_id: 'elser', listing_id: null, unit_no: '1002', arrival_date: '2026-12-12', sent_at: '2026-12-11T10:00:00Z', deleted_at: null },
]
const nt = P.noticeCards(notices, ix, ['Miami', 'Broward', 'North'], today)
eq('notices: unsent, arriving by tomorrow, per market', nt.map(c => c.title), ['1 reservation email to send · Miami', '1 reservation email to send · Broward'])
ok('notices: building, unit and day only', /Elser 906 \(arrives today\)/.test(nt[0].notes))

// presetCards: each role reads only its feeds; keys unique and stable
const input = { today, ix, me: { bwId: null, name: null }, tasks, glitches, reviews, waiting, notices }
const field = P.presetCards(P.cleanPreset({ role: 'field', markets: ['Broward', 'North'] }), input)
ok('field: late, unassigned, glitches only', field.every(c => /:(late|open|glitches):/.test(c.key)) && field.length > 0)
const guest = P.presetCards(P.cleanPreset({ role: 'guest', markets: ['all'] }), input)
ok('guest: guest queues only, no field roll-ups', guest.every(c => /:(guest-issues|reviews|waiting|notices):/.test(c.key)))
const lead = P.presetCards(P.cleanPreset({ role: 'leadership', markets: ['all'] }), input)
ok('leadership: no unassigned or notices', lead.every(c => !/:(open|notices|guest-issues):/.test(c.key)))
for (const [n, cs] of [['field', field], ['guest', guest], ['leadership', lead]]) {
  ok(n + ': keys unique', new Set(cs.map(c => c.key)).size === cs.length)
  ok(n + ': every key under lh:mkt:', cs.every(c => c.key.startsWith('lh:mkt:')))
  ok(n + ': every card names its market', cs.every(c => / · (Miami|Broward|West Palm Beach|units with no market)$/.test(c.title)))
  ok(n + ': no money figure', !JSON.stringify(cs).includes('$'))
  ok(n + ': stays in step and never rolls over', cs.every(c => S.isSyncedKey(c.key) && S.sourceOfKey(c.key) === 'work'))
}
eq('same input, same keys (stable)', P.presetCards(P.cleanPreset({ role: 'field', markets: ['Broward', 'North'] }), input).map(c => c.key), field.map(c => c.key))
eq('no preset, no cards', P.presetCards(null, input), [])
eq('a feed not read adds nothing', P.presetCards(P.cleanPreset({ role: 'guest', markets: ['all'] }), { today, ix, me: { bwId: null, name: null } }), [])
ok('feeds of guest', P.feedsOf(P.cleanPreset({ role: 'guest', markets: ['Miami'] })).has('waiting'))

// Keeping in step (lib/boards-sources-rules reconcile): yesterday's card closes, a person's finished card stays finished
// for the day, a source-closed one reopens.
const y = { id: 'a', thread_id: 'lh:mkt:broward:late:2026-12-11', done: false, done_by: null, title: 'x', notes: null, due_on: '2026-12-11' }
const t0 = { id: 'b', thread_id: 'lh:mkt:north:late:2026-12-12', done: true, done_by: 'guillermo.stayhospitality@gmail.com', title: 'x', notes: null, due_on: '2026-12-12' }
const plan = S.reconcile('lh:', late, [y, t0])
eq('yesterday closes', plan.close, ['a'])
eq('today Broward is new', plan.add.map(c => c.key), ['lh:mkt:broward:late:2026-12-12'])
eq('the person finished North today: not made again', plan.reopen.length + plan.update.length, 0)
const plan2 = S.reconcile('lh:', late, [{ ...t0, done_by: S.SOURCE_CLOSER }])
eq('source-closed reopens', plan2.reopen.map(r => r.id), ['b'])
const plan3 = S.reconcile('lh:', [], [{ ...y, thread_id: 'lh:mkt:miami:late:2026-12-12' }])
eq('markets taken away: their cards close', plan3.close, ['a'])

console.log(`boards-presets: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
