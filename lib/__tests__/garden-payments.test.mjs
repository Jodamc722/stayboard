// node --experimental-strip-types lib/__tests__/garden-payments.test.mjs
const R = await import('../garden/payments-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n) } }
ok('V suffix = void', R.paymentKind({ internalTransactionCode: '9000V' }) === 'void')
ok('refund from the code list', R.paymentKind({ internalTransactionCode: '9100' }, { code: '9100', description: 'Payment refund', group: 'PAYMENT' }) === 'refund')
ok('authorization', R.paymentKind({ internalTransactionCode: '9200' }, { code: '9200', description: 'Card authorization', group: 'PAYMENT' }) === 'authorization')
ok('deposit from description', R.paymentKind({ internalTransactionCode: '9000', description: 'Deposit - Visa' }) === 'deposit')
ok('plain payment = charge', R.paymentKind({ internalTransactionCode: '9000', description: 'Visa' }, { code: '9000', description: 'Payment', group: 'PAYMENT' }) === 'charge')
ok('no code list still works', R.paymentKind({}) === 'charge')
ok('mask: full card cut to last 4', R.maskDigits('Visa 4111 1111 1111 1234') === 'Visa ••••1234')
ok('mask: account number', R.maskDigits('ACH 123456789012') === 'ACH ••••9012')
ok('mask: short numbers kept', R.maskDigits('Visa ending 1234, $250.00') === 'Visa ending 1234, $250.00')
ok('mask: empty → null', R.maskDigits('') === null && R.maskDigits(null) === null)
console.log(`garden-payments: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
