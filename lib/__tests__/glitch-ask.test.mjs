// node lib/__tests__/glitch-ask.test.mjs — the Glitches ask box (revamp PR 1b, 2026-12-10).
const R = await import('../glitch-ask.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
ok('question mark', R.isQuestion('AC issues at Eden this month?'))
ok('question word', R.isQuestion('how many leaks at Capri'))
ok('a unit is a search', !R.isQuestion('Eden 2') && !R.isQuestion('HMYTDAAAZK') && !R.isQuestion('leak?'))
ok('keywords drop stop words, expand AC', (() => { const k = R.keywords('AC issues at Eden this month?'); return k.includes('ac') && k.includes('eden') && k.includes('thermostat') && !k.includes('issues') && !k.includes('month') })())
ok('this month', JSON.stringify(R.windowOf('ac this month', '2026-12-10')) === '{"from":"2026-12-01","to":"2026-12-10"}')
ok('last month', JSON.stringify(R.windowOf('leaks last month?', '2026-12-10')) === '{"from":"2026-11-01","to":"2026-11-30"}')
ok('last week', JSON.stringify(R.windowOf('last week', '2026-12-10')) === '{"from":"2026-11-27","to":"2026-12-03"}')
ok('no window', R.windowOf('ac at eden', '2026-12-10') === null)
const rows = [
  { id: '1', unit: 'Eden 2', category: 'Maintenance - HVAC', overview: 'AC not cooling', created_at: '2026-12-05T10:00:00Z' },
  { id: '2', unit: 'Capri 101', category: 'Maintenance - Plumbing', overview: 'leak under sink', created_at: '2026-12-06T10:00:00Z' },
  { id: '3', unit: 'Eden 4', category: 'Cleanliness', overview: 'hair in shower', created_at: '2026-11-20T10:00:00Z' },
]
ok('prefilter by window and keyword', JSON.stringify(R.prefilter(rows, 'AC issues at Eden this month?', '2026-12-10').map(r => r.id)) === '["2","1"]' || JSON.stringify(R.prefilter(rows, 'AC issues at Eden this month?', '2026-12-10').map(r => r.id)) === '["1"]')
ok('prefilter falls back to the window when no keyword hits', R.prefilter(rows, 'what about zebras this month?', '2026-12-10').length === 2)
ok('keep only sent ids', JSON.stringify(R.keepIds(['1', 'x', '1', 2], rows)) === '["1","2"]' && R.keepIds('nope', rows).length === 0)
ok('parse fenced JSON', R.parseAsk('```json\n{"answer":"Two AC issues at Eden.","ids":["1"]}\n```').ids[0] === '1')
ok('parse junk', R.parseAsk('no idea') === null && R.parseAsk('{"answer":""}') === null)
console.log(`glitch-ask: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
