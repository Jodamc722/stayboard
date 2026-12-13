// node lib/__tests__/call-queue.test.mjs
// CALL NOTES QUEUE (2026-12-13): held calls stay in the queue for CATCH_UP_DAYS, never before the boundary.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { queueFrom, CATCH_UP_DAYS } = await import('../transcribe-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name} (got ${JSON.stringify(got)})`) } }
eq('two days', CATCH_UP_DAYS, 2)
eq('no boundary: today minus two, not today', queueFrom({}, '2026-12-13'), '2026-12-11')
eq('old connect date: the floor wins', queueFrom({ connectedAt: '2026-09-21T21:37:07.975Z' }, '2026-12-13'), '2026-12-11')
eq('a recent boundary wins', queueFrom({ fromDate: '2026-12-12' }, '2026-12-13'), '2026-12-12')
eq('fromDate before connectedAt', queueFrom({ fromDate: '2026-12-13', connectedAt: '2026-12-01T00:00:00Z' }, '2026-12-13'), '2026-12-13')
eq('connected today', queueFrom({ connectedAt: '2026-12-13T10:00:00Z' }, '2026-12-13'), '2026-12-13')
eq('junk fromDate falls back', queueFrom({ fromDate: 'soon' }, '2026-03-01'), '2026-02-27')
eq('month edge', queueFrom({}, '2026-01-01'), '2025-12-30')
console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
