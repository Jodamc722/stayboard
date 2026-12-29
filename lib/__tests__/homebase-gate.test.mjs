import assert from 'node:assert/strict'
import { hbSlot, backoffMs, hbActive } from '../homebase-gate.ts'
let peak = 0
const job = (ms) => hbSlot(async () => { peak = Math.max(peak, hbActive()); await new Promise(r => setTimeout(r, ms)); return ms })
const got = await Promise.all([30, 10, 20, 5, 15, 25].map(job))
assert.deepEqual(got, [30, 10, 20, 5, 15, 25])
assert.equal(peak, 2)
assert.equal(hbActive(), 0)
await assert.rejects(hbSlot(async () => { throw new Error('x') }))
assert.equal(hbActive(), 0)
assert.equal(backoffMs(0), 1500); assert.equal(backoffMs(1), 3000)
assert.equal(backoffMs(0, '2'), 2000); assert.equal(backoffMs(0, '60'), 10000); assert.equal(backoffMs(1, 'soon'), 3000)
console.log('homebase-gate: all pass')
