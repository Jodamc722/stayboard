// node --experimental-strip-types lib/__tests__/day-market.test.mjs
import { filterDayByMarket } from '../day-market.ts'
import { railStays } from '../one-page-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const day = {
  ok: true, next: [{ key: 'a', market: 'Miami' }, { key: 'b', market: 'Broward' }, { key: 'c', market: null }],
  tiles: {
    cleans: { total: 3, rows: [{ market: 'Miami', status: 'done' }, { market: 'Miami', status: 'running', behind: 'late' }, { market: 'Broward', status: 'late' }] },
    tasks: { total: 2, rows: [{ market: 'Miami', state: 'open', who: '', prio: 'urgent', late: true, dept: 'maintenance' }, { market: 'Broward', state: 'done', who: 'X', prio: 'normal', late: false, dept: 'housekeeping' }] },
    arrivals: { rows: [{ market: 'Miami', today: true, big: true, inspection: 'none' }, { market: 'North', today: true, big: false, inspection: 'n/a' }] },
    glitches: { rows: [{ id: '1', market: 'Miami', status: 'ops', overdue: true, hasTask: false }, { id: '2', market: 'Broward', status: 'ops', overdue: true, hasTask: true }] },
    claims: { rows: [{ market: 'Miami', stage: 'review', daysLeft: 2 }, { market: 'Miami', stage: 'submitted', daysLeft: 1 }, { market: 'North', stage: 'review', daysLeft: 9 }] },
    guestDesk: { rows: [{ market: 'Miami', kind: 'message' }, { market: null, kind: 'approval' }, { market: 'Broward', kind: 'review' }] },
    overdue: { total: 5, rows: [{ key: 'od:gl:1', kind: 'glitch' }, { key: 'od:gl:2', kind: 'glitch' }, { key: 'bz', kind: 'breezeway' }] },
    team: { rows: [1, 2] },
  },
}
ok('All returns the same object', filterDayByMarket(day, 'All') === day)
const m = filterDayByMarket(day, 'Miami')
ok('next keeps Miami only', m.next.map(x => x.key).join() === 'a')
ok('cleans counted', m.tiles.cleans.total === 2 && m.tiles.cleans.done === 1 && m.tiles.cleans.late === 1 && m.tiles.cleans.running === 1, m.tiles.cleans)
ok('tasks counted', m.tiles.tasks.total === 1 && m.tiles.tasks.unassigned === 1 && m.tiles.tasks.urgent === 1 && m.tiles.tasks.late === 1)
ok('arrivals counted', m.tiles.arrivals.today === 1 && m.tiles.arrivals.missingInspection === 1)
ok('glitches counted', m.tiles.glitches.open === 1 && m.tiles.glitches.overdue === 1 && m.tiles.glitches.noTask === 1)
ok('claims: filed claim is not due soon', m.tiles.claims.open === 2 && m.tiles.claims.review === 1 && m.tiles.claims.dueSoon === 1)
ok('desk: approvals stay out of a market', m.tiles.guestDesk.rows.length === 1 && m.tiles.guestDesk.messages === 1 && m.tiles.guestDesk.approvals === 0)
ok('overdue: other market glitch dropped, breezeway kept', m.tiles.overdue.rows.map(r => r.key).join() === 'od:gl:1,bz')
ok('team untouched', m.tiles.team === day.tiles.team)
ok('original not mutated', day.next.length === 3 && day.tiles.cleans.rows.length === 3)
const rows = [
  { reservation_id: 'r1', unit_name: 'Arya 906', guest_name: 'Pat Smith', check_in: '2026-12-18', reason: 'big arrival', market: 'Miami', status: null },
  { reservation_id: 'r2', unit_name: 'Eden 3', guest_name: 'Lee Fox', check_in: '2026-12-17', reason: 'owner stay', market: 'Broward', status: 'Finished' },
  { reservation_id: 'r3', unit_name: 'Arya 101', guest_name: 'Sam', check_in: '2026-12-17', reason: 'low review 2★', market: 'Miami' },
  { reservation_id: 'r4', unit_name: 'Arya 202', guest_name: 'Kim Ray', check_in: '2026-12-17', reason: 'VIP', market: 'Miami' },
]
const r = railStays(rows, 'Miami')
ok('rail: market + reasons only, soonest first', r.map(x => x.id).join() === 'r4,r1', r)
ok('rail: first name only', r[1].guest === 'Pat' && r[1].kind === 'Big')
ok('rail: All keeps every market', railStays(rows, 'All').length === 3)
ok('rail: inspected read from status', railStays(rows, 'Broward')[0].inspected === true)
console.log(`day-market: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
