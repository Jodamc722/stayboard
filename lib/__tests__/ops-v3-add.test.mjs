import assert from 'node:assert/strict'
import { readCreates, addCreates, createsFor, addMinutes } from '../ops-v3-add-rules.ts'
let n = 0; const ok = (f) => { f(); n++ }
const base = { listingId: 'abc123', unit: 'Elser 4506', market: 'Broward', name: 'Strip unit', department: 'housekeeping', priority: 'normal', date: '2026-12-19', time: null, assigneeId: 7, assignee: 'Ana P.', note: '', warn: null, by: 'x@y', at: '2026-12-19T10:00:00Z' }
ok(() => assert.deepEqual(readCreates('nope'), {}))
ok(() => assert.deepEqual(Object.keys(readCreates({ bad: base, cabcdefg: base })), ['cabcdefg']))
ok(() => assert.equal(readCreates({ cabcdefg: { ...base, department: 'x', time: '9am' } }).cabcdefg.department, 'maintenance'))
let i = 0; const mk = () => 'ckey' + String(i++).padStart(4, '0')
ok(() => { const s = addCreates({}, [base, { ...base, at: '2026-12-19T09:00:00Z' }, { ...base, at: '2026-12-19T11:00:00Z' }], mk, 2); assert.equal(Object.keys(s).length, 2); assert.ok(!Object.values(s).some(e => e.at.startsWith('2026-12-19T09'))) })
ok(() => { const s = addCreates({}, [base, { ...base, market: 'Miami' }, { ...base, market: 'North' }], mk); assert.equal(createsFor(s, 'NorthAll').length, 2); assert.equal(createsFor(s, 'Miami').length, 1); assert.equal(createsFor(s, 'All').length, 3) })
ok(() => { assert.equal(addMinutes('housekeeping', 'Strip unit'), 120); assert.equal(addMinutes('inspection', 'HK audit'), 30); assert.equal(addMinutes('maintenance', 'Fix'), 60) })
ok(() => { assert.equal(readCreates({ cabcdefg: { ...base, guardType: "pm_vacant" } }).cabcdefg.guardType, "pm_vacant"); assert.equal(readCreates({ cabcdefg: { ...base, guardType: "<x>" } }).cabcdefg.guardType, null); assert.equal(readCreates({ cabcdefg: base }).cabcdefg.guardType, null) })
console.log(`ops-v3-add: ${n} pass`)
