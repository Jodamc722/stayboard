// Maintenance billed vs clocked (node --experimental-strip-types).
import assert from 'node:assert/strict'
import { maintRows } from '../one-page-maint-rules.ts'
const P = [
  { name: 'George Paz', dept: 'maintenance', market: 'miami', hours: 40, billable: 400, tasks: 12, noCharge: 3 },
  { name: 'Gehron Regis', dept: 'maintenance', market: 'broward', hours: 38, billable: 800, tasks: 20, noCharge: 1 },
  { name: 'Ana Diaz', dept: 'housekeeping', market: 'miami', hours: 30, billable: 0, tasks: 10, noCharge: 0 },
  { name: 'Idle Tech', dept: 'maintenance', market: 'miami', hours: 0, billable: 0, tasks: 0, noCharge: 0 },
]
const m = maintRows(P, ['miami'], 40)
assert.deepEqual(m.rows, [{ name: 'George', clockedH: 40, billedH: 10, pct: 25, tasks: 12, noCharge: 3 }])
assert.equal(m.total.billedH, 10)
const n = maintRows(P, ['broward', 'north'], 40)
assert.equal(n.rows[0].name, 'Gehron'); assert.equal(n.rows[0].pct, 53)
const all = maintRows(P, null, 40)
assert.equal(all.rows.length, 2); assert.deepEqual([all.total.clockedH, all.total.billedH, all.total.pct], [78, 30, 38])
assert.deepEqual(maintRows([], null, 40), { rows: [], total: null })
console.log('one-page-maint: pass')
