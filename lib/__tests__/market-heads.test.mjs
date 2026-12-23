const { marketsFor, cleanHeads, DEFAULT_MARKET_HEADS, headsOf, headNames, headSeesKpi } = await import('../market-heads-rules.ts')
let pass = 0, fail = 0
const eq = (a, b, m) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)) } }
// Fake heads (the real ones live only in app_settings.market_heads).
const RAW = { 'ana@example.com': { markets: ['Miami'], name: 'Ana' }, 'Beto@Example.com': ['Broward', 'North'], 'cruz@example.com': { markets: ['Miami', 'Broward', 'North'], name: 'Cruz' } }
const H = cleanHeads(RAW)
eq(marketsFor('ana@example.com', H, false), { markets: ['Miami'], mine: true }, 'head: Miami')
eq(marketsFor('BETO@example.com', H, false), { markets: ['Broward', 'North'], mine: true }, 'Broward + North, any case')
eq(marketsFor('cruz@example.com', H, false).markets, ['Miami', 'Broward', 'North'], 'floater')
eq(marketsFor('owner@example.com', H, true), { markets: ['Miami', 'Broward', 'North'], mine: false }, 'admin sees all')
eq(marketsFor('someone@x.com', H, false).markets.length, 3, 'not a head: all markets')
eq(cleanHeads({ 'A@B.com': ['Miami', 'Mars'], bad: ['Miami'] }), { 'a@b.com': ['Miami'] }, 'clean drops bad')
eq(cleanHeads({}), {}, 'empty is empty: no heads in code')
eq(DEFAULT_MARKET_HEADS, {}, 'no staff emails in code')
eq(headNames(RAW), { 'ana@example.com': 'Ana', 'cruz@example.com': 'Cruz' }, 'names from the setting')
eq(headsOf('North', H, headNames(RAW)), ['beto', 'Cruz'], 'heads of North')
eq(headSeesKpi('beto@example.com', H, H['beto@example.com']), true, 'head sees KPI of own markets')
eq(headSeesKpi('beto@example.com', H, ['Miami']), H['beto@example.com'].includes('Miami'), 'only markets they run')
eq(headSeesKpi('beto@example.com', H, null), false, 'All markets stays admin only')
eq(headSeesKpi('nobody@example.com', H, ['Miami']), false, 'not a head')
console.log('market-heads: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1)
