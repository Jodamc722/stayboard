const { marketsFor, cleanHeads, DEFAULT_MARKET_HEADS, headsOf } = await import('../market-heads-rules.ts')
let pass = 0, fail = 0
const eq = (a, b, m) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)) } }
const H = cleanHeads(null)
eq(marketsFor('rhyosenis575@gmail.com', H, false), { markets: ['Miami'], mine: true }, 'Yoslenis: Miami')
eq(marketsFor('Guillermo.StayHospitality@gmail.com', H, false), { markets: ['Broward', 'North'], mine: true }, 'Guillermo: Broward + North, any case')
eq(marketsFor('oscararciniegasu@gmail.com', H, false).markets, ['Miami', 'Broward', 'North'], 'Oscar floats')
eq(marketsFor('jon@stay-hospitality.com', H, true), { markets: ['Miami', 'Broward', 'North'], mine: false }, 'admin sees all')
eq(marketsFor('someone@x.com', H, false).markets.length, 3, 'not a head: all markets')
eq(cleanHeads({ 'A@B.com': ['Miami', 'Mars'], bad: ['Miami'] }), { 'a@b.com': ['Miami'] }, 'clean drops bad')
eq(cleanHeads({}), DEFAULT_MARKET_HEADS, 'empty falls back')
eq(headsOf('North', H, { 'guillermo.stayhospitality@gmail.com': 'Guillermo', 'oscararciniegasu@gmail.com': 'Oscar' }), ['Guillermo', 'Oscar'], 'heads of North')
console.log('market-heads: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1)
