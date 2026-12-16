// node lib/__tests__/occupancy-picker.test.mjs
// The task date picker's day states (lib/occupancy-rules) against the multi-calendar's (lib/multical-rules dayState
// and the calendar's bar geometry in components/ScheduleMultiCal). Jon, 2026-12-16: "This needs to be accurate and exact."
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const O = await import('../occupancy-rules.ts')
const M = await import('../multical-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

// Sample month: a stay, a same-day turn, a long stay, an owner reservation, an owner block, a maintenance hold.
const stays = [
  { id: 'a', guest: 'Maria Lopez', ci: '2026-12-01', co: '2026-12-04', source: 'Airbnb', ciTime: '16:00', coTime: '11:00' },
  { id: 'b', guest: 'John Smith', ci: '2026-12-04', co: '2026-12-08', source: 'Vrbo', ciTime: '16:00', coTime: '11:00' },
  { id: 'c', guest: 'Ana Ruiz', ci: '2026-12-12', co: '2026-12-18', source: 'Booking.com', ciTime: '15:00', coTime: '10:00' },
  { id: 'd', guest: 'Owner', ci: '2026-12-22', co: '2026-12-24', source: 'owner', owner: true, ciTime: null, coTime: null },
]
const blocks = [
  { from: '2026-12-09', to: '2026-12-10', kind: 'hold', label: 'Maintenance' },
  { from: '2026-12-27', to: '2026-12-29', kind: 'owner', label: 'Owner block' },
]
const grid = O.monthGrid('2026-12')
eq('the December grid starts on Sun Nov 29 like Breezeway\'s', [grid[0], grid.length, grid[2]], ['2026-11-29', 42, '2026-12-01'])

// 1. THE STATE IS THE CALENDAR'S, day for day.
const mismatches = grid.filter(d => O.dayInfo(stays, blocks, d).state !== M.dayState(stays, blocks, d))
eq('every day of the grid: picker state === calendar dayState', mismatches, [])
// and through the calendar's own filters
const filt = grid.map(d => M.DAY_FILTERS.filter(f => M.passesDayFilter(f.k, O.dayInfo(stays, blocks, d).state)).map(f => f.k).join('+'))
const filtCal = grid.map(d => M.DAY_FILTERS.filter(f => M.passesDayFilter(f.k, M.dayState(stays, blocks, d))).map(f => f.k).join('+'))
eq('the calendar filter cards would count the same days', filt, filtCal)

// 2. THE BANDS ARE THE CALENDAR'S BARS. ScheduleMultiCal draws a stay from the middle of check-in to the middle of
// checkout, a block from the middle of its first night to the middle of the day after its last night. Rebuild that
// geometry on a number line (day i spans [i, i+1], its middle i+0.5) and ask which halves each bar covers.
const idx = d => (Date.parse(d + 'T12:00:00Z') - Date.parse(grid[0] + 'T12:00:00Z')) / 86400000
const bars = [...stays.map(s => ({ L: idx(s.ci) + 0.5, R: idx(s.co) + 0.5 })), ...blocks.map(b => ({ L: idx(b.from) + 0.5, R: idx(O.plusDay(b.to, 1)) + 0.5 }))]
const covers = (a, b) => bars.some(x => x.L < b && x.R > a)
const halfMismatch = grid.filter((d, i) => { const info = O.dayInfo(stays, blocks, d); return (!!info.am) !== covers(i, i + 0.5) || (!!info.pm) !== covers(i + 0.5, i + 1) })
eq('every half-day band matches a calendar bar', halfMismatch, [])

// 3. What each day says
const at = d => O.dayInfo(stays, blocks, d)
eq('checkout day: best, with the reservation\'s time', [at('2026-12-08').state, at('2026-12-08').fit, at('2026-12-08').why], ['out', 'best', 'checkout Dec 8 11am'])
eq('a 10am checkout says 10am', at('2026-12-18').why, 'checkout Dec 18 10am')
eq('same-day turn: ok with a warning, both cuts', [at('2026-12-04').state, at('2026-12-04').fit, !!at('2026-12-04').warn, at('2026-12-04').am.ref, at('2026-12-04').pm.ref], ['turn', 'ok', true, 'a', 'b'])
eq('arrival day: morning free, warned', [at('2026-12-12').state, at('2026-12-12').fit, at('2026-12-12').am, at('2026-12-12').pm.kind], ['in', 'ok', null, 'guest'])
eq('occupied day warns with who and until when', [at('2026-12-14').fit, at('2026-12-14').warn], ['warn', 'Occupied: Ana is in the unit until Dec 18 10am.'])
eq('vacant: best, no band', [at('2026-12-20').fit, at('2026-12-20').am, at('2026-12-20').pm, O.bandCss(null, null)], ['best', null, null, 'none'])
eq('maintenance hold: ok (no guest), red band', [at('2026-12-09').state, at('2026-12-09').fit, at('2026-12-09').pm.kind], ['blocked', 'ok', 'block'])
eq('owner block: warn', [at('2026-12-28').state, at('2026-12-28').fit], ['blocked', 'warn'])
eq('owner reservation draws red, not green', at('2026-12-22').pm.kind, 'owner')
eq('the day after a block: calendar says vacant, the bar still ends in its first half', [at('2026-12-30').state, at('2026-12-30').am && at('2026-12-30').am.kind, at('2026-12-30').pm], ['vacant', 'block', null])

// 4. Band CSS: Breezeway diagonals
eq('mid-stay: one solid colour', O.bandCss({ kind: 'guest', ref: 'a' }, { kind: 'guest', ref: 'a' }), O.BAND_COLOR.guest)
eq('check-in: cut in the second half', O.bandCss(null, { kind: 'guest', ref: 'a' }).includes('transparent 0 54%'), true)
eq('checkout: cut in the first half', O.bandCss({ kind: 'guest', ref: 'a' }, null).includes('46%, transparent 46%'), true)
eq('turn: both diagonals with a gap', /transparent 44% 56%/.test(O.bandCss({ kind: 'guest', ref: 'a' }, { kind: 'guest', ref: 'b' })), true)
eq('guest green, blocks red', [O.BAND_COLOR.guest, O.BAND_COLOR.block], ['#bfe6c8', '#f3b4b4'])

// 5. Times: Guesty's UTC stamps in Eastern, DST included; a stamp that disagrees with the date gives no time
eq('winter 16:00Z is 11am ET', O.etClock('2026-12-18T16:00:00.000Z', '2026-12-18'), '11:00')
eq('summer 15:00Z is 11am ET', O.etClock('2027-07-25T15:00:00.000Z', '2027-07-25'), '11:00')
eq('check-in 21:00Z is 4pm ET', O.etClock('2026-12-06T21:00:00.000Z', '2026-12-06'), '16:00')
eq('a stamp on another day is not trusted', O.etClock('2026-12-19T03:00:00.000Z', '2026-12-19'), null)
eq('midnight is no time set (direct bookings)', O.etClock('2026-12-20T05:00:00.000Z', '2026-12-20'), null)
eq('junk gives null', O.etClock('', '2026-12-19'), null)
eq('clock12', [O.clock12('11:00'), O.clock12('15:30'), O.clock12('00:00'), O.clock12('12:00'), O.clock12(null)], ['11am', '3:30pm', '12am', '12pm', ''])

// 6. The planner's pick
const win = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']
const c1 = O.chooseDate(stays, blocks, win, '2026-12-13')
eq('first best day in the window: the checkout', [c1.date, c1.info.why], ['2026-12-18', 'checkout Dec 18 10am'])
const c2 = O.chooseDate(stays, blocks, ['2026-12-19', '2026-12-20'], '2026-12-13')
eq('vacant day', [c2.date, c2.info.why], ['2026-12-19', 'vacant'])
const c3 = O.chooseDate(stays, blocks, ['2026-12-12', '2026-12-13'], '2026-12-12')
eq('no best day: the first ok day (arrival morning)', [c3.date, c3.info.state], ['2026-12-12', 'in'])
const c4 = O.chooseDate(stays, blocks, ['2026-12-14', '2026-12-15'], '2026-12-14')
eq('occupied all window: nothing, with the reason', c4, { date: null, reason: 'occupied or owner-blocked every day Dec 14–Dec 15 (next checkout Dec 18 10am)' })
const c5 = O.chooseDate(stays, blocks, ['2026-12-08', '2026-12-20'], '2026-12-10')
eq('never a day before today', c5.date, '2026-12-20')

// 7. NO INSPECTION WITH A GUEST IN THE UNIT (Jon, 2026-12-16) — the one rule the picker, the planner and the create route use
const ib = d => O.inspectionBlocked(at(d))
eq('picker: a stayover day is refused for an inspection', ib('2026-12-14'), 'Guest in unit (Ana until Dec 18 10am) — inspection not allowed')
eq('picker: an owner reservation day is refused', ib('2026-12-23'), 'Owner in unit (owner stay until Dec 24) — inspection not allowed')
eq('picker: an owner block is refused', ib('2026-12-28'), 'Owner block (Owner block) — inspection not allowed')
eq('picker: checkout, turn, arrival morning, maintenance hold and vacant are allowed', ['2026-12-08', '2026-12-04', '2026-12-12', '2026-12-09', '2026-12-20'].map(ib), [null, null, null, null, null])
const holdOverGuest = [{ from: '2026-12-15', to: '2026-12-15', kind: 'hold', label: 'Maintenance' }]
eq('picker: a hold drawn over a live stay still refuses (the guest is in)', [O.dayInfo(stays, holdOverGuest, '2026-12-15').state, O.inspectionBlocked(O.dayInfo(stays, holdOverGuest, '2026-12-15')) !== null], ['blocked', true])
eq('isInspectionTask', [O.isInspectionTask('Unit Check', 'inspection'), O.isInspectionTask('Quality inspection — 504', 'maintenance'), O.isInspectionTask('unit check', ''), O.isInspectionTask('Preventative Pest Control (In-House)', 'maintenance')], [true, true, true, false])
// planner: inspection days with someone in are never candidates
const pw = ['2026-12-15', '2026-12-16']
eq('planner (other task): a hold over a guest is an ok day', O.chooseDate(stays, holdOverGuest, pw, '2026-12-15').date, '2026-12-15')
eq('planner (inspection): never proposed; skipped with the flag', O.chooseDate(stays, holdOverGuest, pw, '2026-12-15', { inspection: true }), { date: null, reason: 'guest or owner in the unit every day Dec 15–Dec 16 — inspection not allowed (next checkout Dec 18 10am)' })
eq('planner (inspection): the checkout after the stay is picked', O.chooseDate(stays, blocks, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'], '2026-12-14', { inspection: true }).date, '2026-12-18')
// create route: the same check the server runs on loadMultiCal's data, whatever the page sent
eq('server: an inspection on an occupied day is refused, per unit', O.inspectionRefusal({ title: 'Unit Check', department: 'inspection', date: '2026-12-14', unit: '17WEST - 403 - 3BR', stays, blocks }), '17WEST - 403 - 3BR on Dec 14: Guest in unit (Ana until Dec 18 10am) — inspection not allowed. Pick a checkout or vacant day.')
eq('server: an inspection-titled task in another department is refused too', O.inspectionRefusal({ title: 'Quality inspection', department: 'maintenance', date: '2026-12-14', stays, blocks }) !== null, true)
eq('server: an inspection on the checkout day is allowed', O.inspectionRefusal({ title: 'Unit Check', department: 'inspection', date: '2026-12-18', stays, blocks }), null)
eq('server: other task types keep warn-but-allow', O.inspectionRefusal({ title: 'Preventative Pest Control (In-House)', department: 'maintenance', date: '2026-12-14', stays, blocks }), null)

// 8. THE SERVER'S WHOLE DECISION (add-task create AND task-action move, Jon 2026-12-16)
const cal = { unit: '17WEST - 403 - 3BR', stays, blocks }
eq('move: an inspection onto an occupied day is refused, saying "moved"', O.guardInspectionDate({ title: 'Unit Check', department: 'inspection', date: '2026-12-14', listingId: 'L403', calendar: cal, verb: 'moved' }), '17WEST - 403 - 3BR on Dec 14: Guest in unit (Ana until Dec 18 10am) — inspection not allowed. Pick a checkout or vacant day.')
eq('move: onto the checkout day is fine', O.guardInspectionDate({ title: 'Unit Check', department: 'inspection', date: '2026-12-18', listingId: 'L403', calendar: cal, verb: 'moved' }), null)
eq('move: calendar unreadable → refused', O.guardInspectionDate({ title: 'Unit Check', department: 'inspection', date: '2026-12-18', listingId: 'L403', calendar: 'error', verb: 'moved' }), 'Could not check whether a guest is in the unit on 2026-12-18 — the inspection was not moved. Try again.')
eq('move: unit unknown → refused', O.guardInspectionDate({ title: 'Unit Check', department: 'inspection', date: '2026-12-18', listingId: null, calendar: null, verb: 'moved' }) !== null, true)
eq('create: no calendar read → refused', O.guardInspectionDate({ title: 'Unit Check', department: 'inspection', date: '2026-12-18', listingId: 'L403', calendar: null }), 'Could not check whether a guest is in the unit on 2026-12-18 — the inspection was not created. Try again.')
eq('not an inspection: never refused, never needs the calendar', O.guardInspectionDate({ title: 'Preventative Maintenance Task', department: 'maintenance', date: '2026-12-14', listingId: null, calendar: 'error' }), null)

console.log(`occupancy-picker: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
