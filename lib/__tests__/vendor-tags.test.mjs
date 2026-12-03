// node lib/__tests__/vendor-tags.test.mjs
// VENDOR TAGS (Jon, 2026-12-02): ours or new ("new would mean never used"), favorites, and the markets
// a vendor works in ("you can tag multiple markets"). The Vendors page and Eve read these rules.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { MARKETS, marketLabel, inferMarkets, cleanTags, cleanUse, tagsOf, withTags, tagRank } = await import('../vendor-tags-rules.ts')
const { findVendors } = await import('../vendor-find.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── the markets ──────────────────────────────────────────────────────────────────────────────────
eq('three markets, in reading order', MARKETS.map(m => m.key), ['miami', 'broward', 'palm-beach'])
eq('a label', marketLabel('palm-beach'), 'Palm Beach')
eq('an unknown key reads as itself', marketLabel('orlando'), 'orlando')
eq('Fort Lauderdale is Broward', inferMarkets('Fort Lauderdale'), ['broward'])
eq('two markets on one line', inferMarkets('Fort Lauderdale / Miami'), ['miami', 'broward'])
eq('a neighbourhood', inferMarkets('Miami / Brickell'), ['miami'])
eq('South Beach is Miami, not Palm Beach', inferMarkets('Miami Beach / South Beach'), ['miami'])
eq('West Palm Beach is Palm Beach', inferMarkets('West Palm Beach'), ['palm-beach'])
eq('Boynton Beach', inferMarkets('Boynton Beach'), ['palm-beach'])
eq('a building says the market', inferMarkets('Salato'), ['broward'])
eq('building and city', inferMarkets('17 West, Miami'), ['miami'])
eq('Pompano and Miami', inferMarkets('Miami / Pompano Beach'), ['miami', 'broward'])
eq('all three', inferMarkets('Miami, Broward and Palm Beach'), ['miami', 'broward', 'palm-beach'])
eq('nothing on the line', inferMarkets(''), [])
eq('a place we do not know', inferMarkets('Orlando'), [])
eq('a word inside another word is not a hit', inferMarkets('Garden district'), [])
eq('accents and case', inferMarkets('MIAMI'), ['miami'])

// ── ours or new ──────────────────────────────────────────────────────────────────────────────────
eq('ours', cleanUse('Ours'), 'ours')
eq('new', cleanUse(' new '), 'new')
eq('anything else is not said', cleanUse('maybe'), '')
eq('nothing', cleanUse(undefined), '')

// ── the saved map ────────────────────────────────────────────────────────────────────────────────
eq('junk in the setting is an empty map', cleanTags('x'), {})
eq('a list is not a map', cleanTags([1, 2]), {})
eq('kept: use and markets', cleanTags({ a: { use: 'ours', markets: ['broward', 'miami'] } }), { a: { use: 'ours', markets: ['miami', 'broward'] } })
eq('unknown markets and repeats are dropped', cleanTags({ a: { markets: ['miami', 'mars', 'miami'] } }), { a: { markets: ['miami'] } })
eq('an empty market list is kept: somebody chose none', cleanTags({ a: { markets: [] } }), { a: { markets: [] } })
eq('a row that says nothing is dropped', cleanTags({ a: { use: 'x' }, b: null }), {})
eq('a market written with a space', cleanTags({ a: { markets: ['Palm Beach'] } }), { a: { markets: ['palm-beach'] } })

// ── what one vendor shows ────────────────────────────────────────────────────────────────────────
const map = { saved: { use: 'new', markets: ['palm-beach'] }, none: { use: 'ours', markets: [] }, useonly: { use: 'ours' } }
eq('saved markets win over the area line', tagsOf(map, 'saved', 'Miami'), { use: 'new', markets: ['palm-beach'] })
eq('markets chosen as none stay none', tagsOf(map, 'none', 'Miami'), { use: 'ours', markets: [] })
eq('no markets saved: read off the area', tagsOf(map, 'useonly', 'Fort Lauderdale'), { use: 'ours', markets: ['broward'] })
eq('a vendor nobody tagged', tagsOf(map, 'nobody', 'Boynton Beach'), { use: '', markets: ['palm-beach'] })
eq('nothing at all', tagsOf({}, 'x', ''), { use: '', markets: [] })

// ── changing one vendor ──────────────────────────────────────────────────────────────────────────
eq('tag a vendor ours', withTags({}, 'a', { use: 'ours' }), { a: { use: 'ours' } })
eq('ours becomes new, markets untouched', withTags({ a: { use: 'ours', markets: ['miami'] } }, 'a', { use: 'new' }), { a: { use: 'new', markets: ['miami'] } })
eq('more than one market', withTags({ a: { use: 'ours' } }, 'a', { markets: ['palm-beach', 'miami'] }), { a: { use: 'ours', markets: ['miami', 'palm-beach'] } })
eq('markets only: use untouched', withTags({ a: { use: 'new' } }, 'a', { markets: ['broward'] }), { a: { use: 'new', markets: ['broward'] } })
eq('clearing ours/new', withTags({ a: { use: 'new', markets: ['miami'] } }, 'a', { use: '' }), { a: { markets: ['miami'] } })
eq('clearing the only thing drops the row', withTags({ a: { use: 'new' } }, 'a', { use: '' }), {})
eq('another vendor is not touched', withTags({ a: { use: 'ours' } }, 'b', { use: 'new' }), { a: { use: 'ours' }, b: { use: 'new' } })
{ const m = { a: { use: 'ours', markets: ['miami'] } }
  ok('no change hands back the same map (no write)', withTags(m, 'a', { use: 'ours', markets: ['miami'] }) === m)
  ok('nothing sent: the same map', withTags(m, 'a', {}) === m)
  ok('no key: the same map', withTags(m, '', { use: 'new' }) === m)
  const before = JSON.stringify(m); withTags(m, 'a', { use: 'new' }); ok('the map passed in is never changed', JSON.stringify(m) === before) }
eq('markets that is not a list changes nothing', withTags({ a: { use: 'ours' } }, 'a', { markets: 'miami' }), { a: { use: 'ours' } })

// ── who comes first ──────────────────────────────────────────────────────────────────────────────
ok('favorite before ours', tagRank({ regular: true, use: 'new' }) < tagRank({ use: 'ours' }))
ok('ours before not said', tagRank({ use: 'ours' }) < tagRank({}))
ok('not said before new', tagRank({}) < tagRank({ use: 'new' }))

// ── the search reads the tags (a made-up list; no real names live in the repository) ─────────────
const list = [
  { key: 'zed-locks', label: 'Zed Locks', trade: 'locks', address: 'Brickell', use: 'new', markets: ['miami'] },
  { key: 'able-locks', label: 'Able Locks', trade: 'locks', address: 'Fort Lauderdale', use: 'new', markets: ['broward'] },
  { key: 'our-pipes', label: 'River Pipes', trade: 'plumbing', address: 'Fort Lauderdale', use: 'ours', markets: ['broward', 'palm-beach'] },
  { key: 'star-pipes', label: 'Yard Pipes', trade: 'plumbing', regular: true, use: 'ours', markets: ['miami'] },
  { key: 'plain', label: 'Mid Pipes', trade: 'plumbing' },
  { key: 'new-pipes', label: 'Alpha Pipes', trade: 'plumbing', use: 'new', markets: ['broward'] },
]
const names = (text) => findVendors(list, text).vendors.map(v => v.key)
eq('the whole list: favorite, ours, not said, then new by name', names(''), ['star-pipes', 'our-pipes', 'plain', 'able-locks', 'new-pipes', 'zed-locks'])
eq('plumbers: ours before the never-used, whatever the name', names('plumber'), ['star-pipes', 'our-pipes', 'plain', 'new-pipes'])
eq('a market word finds the market tag, not just the area line', names('broward plumber'), ['our-pipes', 'new-pipes'])
eq('a vendor in two markets is found in each', names('palm beach plumber'), ['our-pipes'])
eq('"new locksmith"', names('new locksmith'), ['able-locks', 'zed-locks'])
eq('"favorite plumber"', names('favorite plumber'), ['star-pipes'])
eq('"miami locksmith"', names('miami locksmith'), ['zed-locks'])
eq('"our plumber" is still every plumber ("our" is not a tag word)', names('our plumber'), ['star-pipes', 'our-pipes', 'plain', 'new-pipes'])

console.log(`vendor tags: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
