// node --experimental-strip-types lib/__tests__/day-context.test.mjs
import { unitDay, contextText, draftFromContext, unitWhy, freest, draftReason, candidateUnits, resolvePerson, hoursAfter, dateLock, marketOfBuilding } from '../day-context-rules.ts'
import { judgeFacts, factsOf, guardTypeOf } from '../task-guard-rules.ts'
import { deskOfBoardMarket, boardMarket } from '../one-page-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const D = '2026-12-18'
const stays = [{ listingId: 'a', ci: '2026-12-16', co: '2026-12-20' }, { listingId: 'b', ci: '2026-12-15', co: D }, { listingId: 'c', ci: D, co: '2026-12-21' }]
ok('in house', unitDay('a', D, stays, []).inHouse)
ok('checkout day not in house', !unitDay('b', D, stays, []).inHouse && unitDay('b', D, stays, []).departing)
ok('arrival', unitDay('c', D, stays, []).arriving)
ok('owner block', unitDay('d', D, [], [{ listingId: 'd', from: '2026-12-17', to: '2026-12-19', kind: 'owner' }]).ownerBlock)
ok('hold block is not owner', !unitDay('d', D, [], [{ listingId: 'd', from: '2026-12-17', to: '2026-12-19', kind: 'hold' }]).ownerBlock)
const ctx = { date: D, market: 'Miami', units: [
  { id: 'a', unit: 'Sample 1101', building: 'Sample', arriving: false, departing: false, inHouse: true, ownerBlock: false, tasks: [] },
  { id: 'e', unit: 'Sample 1102', building: 'Sample', arriving: false, departing: false, inHouse: false, ownerBlock: false, tasks: ['Departure Clean'] }],
  people: [{ name: 'Ana Ruiz', onShift: true, loadPct: 50, freeMin: 240, cleans: 2 }, { name: 'Luis Perez', onShift: false, loadPct: 0, freeMin: 0, cleans: 0 }] }
const txt = contextText(ctx)
ok('text has state + tasks', txt.includes('Sample 1101 | guest in house') && txt.includes('Sample 1102 | vacant | Departure Clean'), txt)
ok('text has people', txt.includes('Ana Ruiz | on shift | 50% loaded, 4h free'), txt)
const d1 = draftFromContext(ctx, { units: ['Sample 1102', '1101', 'Nowhere 9'], person: 'ana' })
ok('units only from the day', d1.unitIds.join() === 'e,a' && d1.unknownUnits.join() === 'Nowhere 9', d1)
ok('person matched by first name', d1.person === 'Ana Ruiz' && !d1.personNote, d1)
ok('off-shift person noted', draftFromContext(ctx, { person: 'Luis' }).personNote === 'Luis Perez is not on shift that day.')
ok('unknown person refused', draftFromContext(ctx, { person: 'Zed' }).person === null)
ok('junk units safe', draftFromContext(ctx, { units: 'x' }).unitIds.length === 0)
ok('why: in house', unitWhy(ctx.units[0]) === 'guest in house')
ok('why: task on a vacant unit', unitWhy(ctx.units[1]) === 'has departure clean')
const ctx2 = { ...ctx, people: [{ name: 'Ana Ruiz', onShift: true, loadPct: 75, freeMin: 120, cleans: 3 }, { name: 'Luis Perez', onShift: true, loadPct: 50, freeMin: 240, cleans: 2 }, { name: 'Off Guy', onShift: false, loadPct: 0, freeMin: 480, cleans: 0 }] }
ok('freest = on shift with most free (same numbers as the board)', freest(ctx2).name === 'Luis Perez')
ok('reason from data', draftReason(ctx2, ['e'], 'Luis Perez', false) === 'Picked 1 on 12/18; Luis has the most hours free (4h).', draftReason(ctx2, ['e'], 'Luis Perez', false))
// ACCEPTANCE (Jon's words): "today at 17 West can you please have Jorge strip all departure cleans"
{
  const T = '2026-12-17', YD = '2026-12-16'
  const U = (id, unit, b = '17WEST') => ({ id, unit, building: b, arriving: false, departing: false, inHouse: false, ownerBlock: false, tasks: [] })
  const ctxA = { date: T, market: 'Broward', units: [U('w1', '17WEST 301'), U('w2', '17WEST 302'), U('w3', '17WEST 303'), U('w4', '17WEST 304'), U('w5', '17WEST 305'), U('e1', 'Eden 1101', 'Eden')],
    people: [{ name: 'Jorge Test', onShift: true, freeMin: 300, loadPct: 40, cleans: 2 }, { name: 'Ana Ruiz', onShift: true, freeMin: 120, loadPct: 75, cleans: 3 }] }
  const staysA = { w1: [{ checkIn: '2026-12-14', checkOut: T }], w2: [{ checkIn: '2026-12-15', checkOut: T }, { checkIn: T, checkOut: '2026-12-20' }], w3: [{ checkIn: '2026-12-15', checkOut: '2026-12-19' }], w4: [{ checkIn: '2026-12-12', checkOut: YD }], w5: [], e1: [{ checkIn: '2026-12-14', checkOut: T }] }
  const tasksA = { w1: [{ name: 'Departure Clean', date: T, done: false }], w2: [{ name: 'Departure Clean', date: T, done: false }], w4: [] }
  ok('accept: name reads as strip', guardTypeOf('Strip unit') === 'strip')
  const cands = candidateUnits(ctxA, { building: '17 West', units: [] }, true)
  ok('accept: 17 West resolves to the 17WEST units only', cands.map(u => u.id).join() === 'w1,w2,w3,w4,w5', cands.map(u => u.id))
  const v = cands.map(u => judgeFacts('strip', factsOf(T, staysA[u.id], { tasks: tasksA[u.id] || [] })))
  const picked = cands.filter((_, i) => v[i].level !== 'block').map(u => u.id)
  ok('accept: strips = departures today + carry-over; in-house and vacant skipped', picked.join() === 'w1,w2,w4' && v[2].level === 'block' && v[4].level === 'block', v)
  ok('accept: turn day (302) is a check, carry-over (304) says so', v[1].level === 'warn' && /carry-over/.test(v[3].reason))
  const jp = resolvePerson(ctxA, 'Jorge')
  ok('accept: Jorge on today\'s roster', jp.person && jp.person.name === 'Jorge Test' && !jp.note)
  ok('accept: Jorge\'s hours with it added', hoursAfter(jp.person, picked.length, 45) === 'Jorge: 5h free now, 2.8h after 3 tasks (45m each, estimate)', hoursAfter(jp.person, picked.length, 45))
  const two = { ...ctxA, people: ctxA.people.concat([{ name: 'Jorge Other', onShift: true, freeMin: 60, loadPct: 90, cleans: 4 }]) }
  ok('accept: two Jorges -> ask', resolvePerson(two, 'Jorge').person === null && /Which one/.test(resolvePerson(two, 'Jorge').note))
  const off = { ...ctxA, people: [{ name: 'Jorge Test', onShift: false, freeMin: 0, loadPct: 0, cleans: 0 }] }
  ok('accept: Jorge off shift -> ask', resolvePerson(off, 'Jorge').person === null && /not on shift/.test(resolvePerson(off, 'Jorge').note))
  ok('no blanket list for unplanned work', candidateUnits(ctxA, { building: null, units: [] }, false).length === 0)
  ok('date lock: today and tomorrow ok, Monday asks', dateLock(T, T) === null && dateLock(T, '2026-12-18') === null && /Switch the day/.test(dateLock(T, '2026-12-21')))
}
{
  const live = [{ building: '17WEST', unit: '17WEST 301', market: 'Miami' }, { building: 'Eden', unit: 'Eden 1101', market: 'Broward' }, { building: 'Arya', unit: 'Arya 906', market: 'Miami' }]
  const northCtx = { date: '2026-12-17', market: 'Broward', units: [{ id: 'e1', unit: 'Eden 1101', building: 'Eden', arriving: false, departing: true, inHouse: false, ownerBlock: false, tasks: [] }], people: [] }
  ok('17 West from the North desk: no candidates there', candidateUnits(northCtx, { building: '17 West', units: [] }, true).length === 0)
  const mk = marketOfBuilding(live, '17 West')
  ok('17 West from the North desk lands on Miami', mk === 'Miami' && boardMarket(deskOfBoardMarket(mk).m, deskOfBoardMarket(mk).sub) === 'Miami', mk)
  ok('Broward building opens North desk, Broward sub', deskOfBoardMarket('Broward').m === 'North' && deskOfBoardMarket('Broward').sub === 'Broward')
  ok('unknown building -> no switch', marketOfBuilding(live, 'Nowhere') === null)
}
console.log(`day-context: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
