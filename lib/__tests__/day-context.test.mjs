// node --experimental-strip-types lib/__tests__/day-context.test.mjs
import { unitDay, contextText, draftFromContext } from '../day-context-rules.ts'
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
console.log(`day-context: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
