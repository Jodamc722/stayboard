// node --experimental-strip-types lib/__tests__/listing-sync.test.mjs
// THE LISTINGS PULL AGAINST A PRETEND GUESTY (Jon, 2026-12-30): how many requests one pass makes, that it stops at the
// first "slow down" instead of pressing on, and that a failed pass never moves the "Guesty as of" time.
import http from 'node:http'
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) {
  if (s === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
  if (s.endsWith('/supabase-admin')) return { url: 'data:text/javascript,export const supabaseAdmin = () => globalThis.__db', shortCircuit: true }
  if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} }
  return n(s, c)
}`))
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name} (got ${JSON.stringify(got)})`) } }

// Guesty: 336 listings, and whatever this test sets
let calls = [], answer = () => ({})
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), skip = Number(u.searchParams.get('skip') || 0); calls.push(skip)
  const a = answer(calls.length)
  r.writeHead(a.status || 200, { 'content-type': 'application/json', 'x-ratelimit-remaining-minute': String(a.left ?? 100), 'x-ratelimit-remaining-hour': '4900' })
  r.end(JSON.stringify(a.status ? { error: 'no' } : { results: Array.from({ length: Math.max(0, Math.min(100, (a.n ?? 336) - skip)) }, (_, i) => ({ _id: 'L' + (skip + i), nickname: 'Unit ' + (skip + i) })) }))
})
await new Promise(ok => srv.listen(0, '127.0.0.1', ok))
process.env.GUESTY_BASE_URL = 'http://127.0.0.1:' + srv.address().port
process.env.GUESTY_CLIENT_ID = 'x'; process.env.GUESTY_CLIENT_SECRET = 'x'

let saved = [], status = []
globalThis.__db = {
  from: t => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === 'guesty_tokens' ? { access_token: 't', expires_at: new Date(Date.now() + 9e6).toISOString() } : null, error: null }) }) }),
    upsert: async row => { status.push({ t, ...row }); return { error: null } },
  }),
  rpc: async (fn, a) => { saved.push({ fn, n: a.p_rows.length, hold: a.p_hold_minutes }); return { data: a.p_rows.map(r => ({ listing_id: r.id, outcome: r.id === 'L3' ? 'changed' : r.id === 'L4' ? 'held' : 'same', changed_keys: r.id === 'L3' ? ['integrations'] : [] })), error: null } },
}
const G = await import('../guesty.ts')
const run = async (f, a) => { calls = []; saved = []; status = []; answer = a || (() => ({})); try { return await f() } catch (e) { return e.name + ': ' + e.message } }
const stamped = () => status.some(s => s.entity === 'listings' && s.last_sync_at)

const r = await run(() => G.syncListingsDetailed({ gentle: true }))
eq('336 listings in 4 requests', [r.total, calls, r.requests], [336, [0, 100, 200, 300], 4])
eq('written 50 at a time, held 15 minutes', [saved.map(s => s.n), saved.every(s => s.hold === 15)], [[50, 50, 50, 50, 50, 50, 36], true])
eq('what moved', [r.changed, r.held, r.quota], [[{ id: 'L3', keys: ['integrations'] }], ['L4'], { minute: 100, hour: 4900 }])
const owed = () => status.some(s => s.t === 'app_settings' && s.key === 'channels_moved')
eq('the channel check is owed', owed(), true)
eq('stamped once it finished', stamped(), true)

eq('a 429 stops it', (await run(() => G.syncListingsDetailed({ gentle: true }), () => ({ status: 429, left: 0 }))).startsWith('GuestyBusy'), true)
eq('after one request, nothing stamped', [calls.length, stamped()], [1, false])
eq('short on requests: gives way', (await run(() => G.syncListingsDetailed({ gentle: true }), () => ({ left: 12 }))).startsWith('GuestyBusy'), true)
eq('after one page, nothing stamped, but the check is still owed', [calls.length, stamped(), owed()], [1, false, true])

const b = await run(() => G.syncListingsDetailed(), k => (k === 1 ? { status: 429 } : {}))
eq('the button waits and goes on', [b.total, calls.length, saved.every(s => s.hold === 0)], [336, 5, true])
eq('no listings is an error, not a refresh', [await run(() => G.syncListingsDetailed(), () => ({ n: 0 })), stamped()], ['Error: Guesty returned no listings', false])
await run(() => G.noteListingsError('x')); eq('an error leaves the time alone', [status.length, stamped()], [1, false])

srv.close()
console.log(`listing-sync: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
