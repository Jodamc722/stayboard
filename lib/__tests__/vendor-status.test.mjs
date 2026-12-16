// node lib/__tests__/vendor-status.test.mjs
// VENDOR STATUS AND MARKET (Jon, 2026-12-16: "separated as 'never used / never contacted' vs vendors that
// are approved and used"). The Local vendor list on the Vendors page reads these rules; migration 241's
// backfill uses the same ones.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../vendor-status-rules.ts')
const { cleanStatus, cleanMarket, marketOfText, notesSayContacted, deriveStatus, deriveMarket, useForStatus, groupByMarket, MARKET_WORDS, VENDOR_MARKETS } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── cleaning what is saved ───────────────────────────────────────────────────────────────────────
eq('a saved status', cleanStatus('approved'), 'approved')
eq('a status with a space', cleanStatus('Not contacted'), 'not_contacted')
eq('a status with a dash', cleanStatus('not-contacted'), 'not_contacted')
eq('nonsense is no status', cleanStatus('vetted'), '')
eq('null is no status', cleanStatus(null), '')
eq('a market as saved', cleanMarket('Miami-Dade'), 'Miami-Dade')
eq('the old tag key', cleanMarket('palm-beach'), 'Palm Beach')
eq('miami is Miami-Dade', cleanMarket('miami'), 'Miami-Dade')
eq('Orlando is no market', cleanMarket('Orlando'), '')

// ── the market a line names ──────────────────────────────────────────────────────────────────────
eq('Lake Worth', marketOfText('218 S H St, Lake Worth'), 'Palm Beach')
eq('Lake Worth Beach', marketOfText('914 N B St, Lake Worth Beach'), 'Palm Beach')
eq('West Palm Beach', marketOfText('West Palm Beach'), 'Palm Beach')
eq('Boynton', marketOfText('Boynton Beach'), 'Palm Beach')
eq('Lantana in brackets', marketOfText('South Florida (serves Lake Worth, Lantana)'), 'Palm Beach')
eq('Palm Springs', marketOfText('Palm Springs, FL'), 'Palm Beach')
eq('Greenacres', marketOfText('Greenacres'), 'Palm Beach')
eq('Palm Beach County', marketOfText('Palm Beach County'), 'Palm Beach')
eq('Fort Lauderdale', marketOfText('Fort Lauderdale'), 'Broward')
eq('Ft. Lauderdale', marketOfText('Ft. Lauderdale'), 'Broward')
eq('Hollywood', marketOfText('Hollywood, FL'), 'Broward')
eq('Pompano', marketOfText('Pompano Beach'), 'Broward')
eq('Miami', marketOfText('Miami'), 'Miami-Dade')
eq('North Miami Beach', marketOfText('North Miami Beach'), 'Miami-Dade')
eq('the first one said wins: Miami / Palm Beach', marketOfText('Miami / Palm Beach'), 'Miami-Dade')
eq('the first one said wins: Fort Lauderdale / Palm Beach', marketOfText('Fort Lauderdale / Palm Beach'), 'Broward')
eq('the first one said wins: Miami / West Palm Beach', marketOfText('Miami / West Palm Beach'), 'Miami-Dade')
eq('a building: Salato', marketOfText('Salato'), 'Broward')
eq('a building: Capri', marketOfText('Capri'), 'Palm Beach')
eq('whole words only: "miamigo" is not Miami', marketOfText('Miamigo LLC'), '')
eq('nothing', marketOfText(''), '')
eq('no town', marketOfText('Unit 4'), '')

// ── notes that say we reached out ────────────────────────────────────────────────────────────────
ok('contacted Dec 16', notesSayContacted('Handyman (smart locks, rentals). Contacted Dec 16, 2026 by email; awaiting reply. Never used.'))
ok('contacted on Nov 3', notesSayContacted('Contacted on Nov 3 by phone.'))
ok('not contacted is not contacted', !notesSayContacted('Plumber. Not contacted / never used.'))
ok('never contacted', !notesSayContacted('Never contacted Dec list.'))
ok('Google listing', !notesSayContacted('Found on Google Dec 2, 2026: not used or vetted by us yet.'))
ok('empty', !notesSayContacted(null))

// ── status ───────────────────────────────────────────────────────────────────────────────────────
eq('a saved status wins', deriveStatus({ status: 'contacted', worked: true }), 'contacted')
eq('a favorite is approved', deriveStatus({ regular: true }), 'approved')
eq('work on record is approved', deriveStatus({ worked: true, notes: 'Not contacted / never used.' }), 'approved')
eq('tagged Ours is approved', deriveStatus({ use: 'ours' }), 'approved')
eq('contacted in the notes', deriveStatus({ use: 'new', notes: 'Contacted Dec 16, 2026 by email; awaiting reply. Never used.' }), 'contacted')
eq('the Dec 16 list', deriveStatus({ notes: 'Plumbing and A/C, open 24 hours. Not contacted / never used.' }), 'not_contacted')
eq('the Dec 2 Google list', deriveStatus({ use: 'new', notes: 'Locksmith. Found on Google Dec 2, 2026: not used or vetted by us yet.' }), 'not_contacted')
eq('nothing known', deriveStatus({}), 'not_contacted')
eq('a broken saved status falls back', deriveStatus({ status: 'maybe', worked: true }), 'approved')
eq('approved is Ours', useForStatus('approved'), 'ours')
eq('contacted is New', useForStatus('contacted'), 'new')
eq('not contacted is New', useForStatus('not_contacted'), 'new')

// ── market ───────────────────────────────────────────────────────────────────────────────────────
eq('a saved market wins', deriveMarket({ market: 'Broward', address: 'Miami' }), 'Broward')
eq('the area line', deriveMarket({ address: 'Lake Worth' }), 'Palm Beach')
eq('the area line before the buildings', deriveMarket({ address: 'Boynton Beach', buildings: ['Elser'] }), 'Palm Beach')
eq('the buildings when no area', deriveMarket({ address: null, buildings: ['Capri', 'Lucerne'] }), 'Palm Beach')
eq('the notes last', deriveMarket({ notes: 'Pool company at Rustic.' }), 'Broward')
eq('one saved tag market', deriveMarket({ tagMarkets: ['broward'] }), 'Broward')
eq('three tag markets say nothing', deriveMarket({ tagMarkets: ['miami', 'broward', 'palm-beach'] }), null)
eq('unknown', deriveMarket({ address: 'Unit 4' }), null)

// ── the list ─────────────────────────────────────────────────────────────────────────────────────
const list = [
  { key: 'a', label: 'Zed Plumbing', status: 'approved', market: 'Palm Beach' },
  { key: 'b', label: 'Able Plumbing', status: 'not_contacted', market: 'Palm Beach' },
  { key: 'c', label: 'Fixer', status: 'contacted', market: 'Palm Beach' },
  { key: 'd', label: 'Alpha Locks', status: 'approved', market: 'Palm Beach' },
  { key: 'e', label: 'Fav Air', status: 'approved', market: 'Palm Beach', regular: true },
  { key: 'f', label: 'Miami Roof', status: 'not_contacted', market: 'Miami-Dade' },
  { key: 'g', label: 'Nowhere', status: 'approved', market: null },
  { key: 'h', label: 'Broken', status: null, market: 'Orlando' },
]
const g = groupByMarket(list)
eq('markets in order, empty ones left out, unassigned last', g.map(x => x.market), ['Palm Beach', 'Miami-Dade', 'Unassigned'])
eq('three status groups, approved first', g[0].groups.map(x => x.status), ['approved', 'contacted', 'not_contacted'])
eq('favorites first, then by name', g[0].groups[0].vendors.map(v => v.key), ['e', 'd', 'a'])
eq('contacted', g[0].groups[1].vendors.map(v => v.key), ['c'])
eq('not contacted', g[0].groups[2].vendors.map(v => v.key), ['b'])
eq('an empty status group is kept', g[1].groups.map(x => x.vendors.length), [0, 0, 1])
eq('a market nobody knows is unassigned; no status is not contacted', g[2].groups.map(x => x.vendors.map(v => v.key)), [['g'], [], ['h']])
eq('counts', g.map(x => x.n), [5, 1, 2])

// ── the migration carries the same words ─────────────────────────────────────────────────────────
const sql = readFileSync(new URL('../../supabase/migrations/241_vendor_status_market.sql', import.meta.url), 'utf8')
for (const m of VENDOR_MARKETS) for (const w of MARKET_WORDS[m]) ok(`migration 241 has '${w}' → ${m}`, sql.indexOf(`('${w}', '${m}')`) >= 0)
ok('migration 241 adds status', /add column if not exists status text/.test(sql))
ok('migration 241 adds market', /add column if not exists market text/.test(sql))
ok('migration 241 only fills nulls', /where v\.status is null/.test(sql) && /v\.market is null/.test(sql))

console.log(`vendor-status: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
