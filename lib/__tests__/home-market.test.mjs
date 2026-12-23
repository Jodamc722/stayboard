// node lib/__tests__/home-market.test.mjs
//
// A person with a home market is never picked AUTOMATICALLY outside it (Jon, 2026-12-23).
const { autoPickOk } = await import('../home-market.ts')

let pass = 0, fail = 0
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name) } }

ok('picked at home', autoPickOk('Gehron Regis', 'Broward'))
ok('not picked in Miami', !autoPickOk('Gehron Regis', 'Miami'))
ok('not picked in West Palm Beach', !autoPickOk('Gehron Regis', 'North'))
ok('Breezeway double space and case', !autoPickOk('  gehron  Regis ', 'North'))
ok('nobody else is limited', autoPickOk('Diana Sample', 'North') && autoPickOk('Diana Sample', 'Miami'))
ok('a name that only contains it is somebody else', autoPickOk('McGehron Sample', 'Miami'))
ok('an unknown market never blocks', autoPickOk('Gehron Regis', null) && autoPickOk('Gehron Regis', undefined) && autoPickOk('Gehron Regis', ''))
ok('no name never throws', autoPickOk(null, 'Miami') && autoPickOk(undefined, 'North'))

console.log(`\nhome-market: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
