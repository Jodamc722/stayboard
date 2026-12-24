// node --experimental-strip-types lib/__tests__/garden-port-settle.test.mjs
const R = await import('../garden/port-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const f = R.settleFactor(800, 104)
ok('13% tax gives 1.13', f === 1.13)
// 6103: charged 983.10, payout 906.71 -> the cut is grossed down so the total lands on the payout
const cut = Math.round((983.10 - 906.71) / f * 100) / 100
ok('6103 cut grossed down', cut === 67.6 && Math.abs(983.10 - cut * f - 906.71) < 0.02)
// a total that is short (896.79 vs 906.71) gives a negative cut, which raises the total
const up = Math.round((896.79 - 906.71) / f * 100) / 100
ok('short total gives a negative cut', up < 0 && Math.abs(896.79 - up * f - 906.71) < 0.02)
ok('no sub total: 1', R.settleFactor(NaN, 10) === 1)
ok('zero sub total: 1', R.settleFactor(0, 10) === 1)
ok('negative tax: 1', R.settleFactor(100, -5) === 1)
ok('no tax: 1', R.settleFactor(100, 0) === 1)
ok('absurd tax share: 1', R.settleFactor(100, 80) === 1)
console.log(`garden-port-settle: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
