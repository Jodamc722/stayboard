// node lib/__tests__/glitch-market.test.mjs
// A guest issue shows only in its own market's day sheet and Field Run (lib/glitch-market.ts).
const G = await import('../glitch-market.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const lmap = {
  '1': { name: 'Harbor 101', market: 'Broward' },
  '2': { name: 'Harbor 102', market: 'Broward' },
  '3': { name: 'Bayview 1705/2', market: 'Miami' },
  '4': { name: 'Bayview 1012/1', market: 'Miami' },
  '5': { name: 'Split 1', market: 'Miami' },
  '6': { name: 'Split 2', market: 'Broward' },
}
eq('by listing id', G.glitchMarket({ listing_id: 3, unit: 'whatever' }, lmap), 'Miami')
eq('no id, exact name', G.glitchMarket({ unit: 'Bayview 1705/2' }, lmap), 'Miami')
eq('no id, name case/space', G.glitchMarket({ unit: ' bayview  1705/2 ' }, lmap), 'Miami')
eq('no id, unknown unit in a known building', G.glitchMarket({ unit: 'Harbor 999' }, lmap), 'Broward')
eq('building in two markets → unplaced', G.glitchMarket({ unit: 'Split 9' }, lmap), null)
eq('unknown building', G.glitchMarket({ unit: 'Nowhere 1' }, lmap), null)
eq('empty', G.glitchMarket({}, lmap), null)
eq('unknown id falls back to name', G.glitchMarket({ listing_id: 'zz', unit: 'Harbor 102' }, lmap), 'Broward')
ok('Miami issue not in Broward', !G.glitchInMarket({ unit: 'Bayview 1705/2' }, 'Broward', lmap))
ok('Broward issue in Broward', G.glitchInMarket({ listing_id: 1 }, 'Broward', lmap))
ok('unplaced only on all', !G.glitchInMarket({ unit: 'Nowhere 1' }, 'Miami', lmap) && G.glitchInMarket({ unit: 'Nowhere 1' }, 'all', lmap))
console.log(`glitch-market: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
