// node --experimental-strip-types lib/__tests__/vault-rules.test.mjs — made-up details only
import { cleanBank, readBank, bankTouched, routingOk, looksLikeAccountNumber, pinProblem, accessChangeProblem, logWords, changedWords, BANK_ENTRY } from '../vault-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }

ok('routing check digit', routingOk('021000021') && routingOk('021-000-021') && !routingOk('021000022') && !routingOk('012000021') && !routingOk('000000000') && !routingOk('02100002'))
const good = cleanBank({ holder: ' Test Co ', routing: '021 000 021', account: '900011122233', extra: 'x', bank: 7 })
ok('cleaned', good.ok && good.value.holder === 'Test Co' && good.value.routing === '021000021' && !('extra' in good.value) && !('bank' in good.value), good)
ok('needs an account', !cleanBank({ holder: 'x' }).ok && cleanBank({ swift: 'GB00TEST' }).ok && !cleanBank(null).ok)
const bad = cleanBank({ account: '900011122233', routing: '021000022' })
ok('the error repeats no number', !bad.ok && !/\d{5}/.test(bad.error))
ok('touched', bankTouched({ account: '1' }) && !bankTouched({ account: ' ' }) && !bankTouched(undefined))
ok('round trip', readBank(JSON.stringify(good.value)).account === '900011122233')
ok('not ours shows as text', readBank('hello').notes === 'hello' && readBank('12').notes === '12')
ok('numbers in a name', looksLikeAccountNumber('Chase 9000 1112') && looksLikeAccountNumber('900-011-1222') && !looksLikeAccountNumber('Operating account 2027') && !looksLikeAccountNumber('17 West 3012'))
ok('pins', pinProblem('1234') && pinProblem('111111') && pinProblem('123456') && pinProblem('987654') && pinProblem('739154') && pinProblem('73915482') === null && pinProblem('Blue-Kayak!88') === null && pinProblem('Password1!') && pinProblem('x'.repeat(65)))

const c = (o) => accessChangeProblem({ byOwner: false, self: false, targetOwner: false, targetAdmin: false, closing: false, ...o })
ok('owner opens and closes', c({ byOwner: true }) === null && c({ byOwner: true, targetAdmin: true, closing: true }) === null)
ok('an admin lets nobody in', !!c({}) && !!c({ self: true }) && !!c({ targetAdmin: true }))
ok('an admin may close a member only', c({ closing: true }) === null && !!c({ closing: true, targetAdmin: true }) && !!c({ closing: true, self: true }))
ok('the owner stays in', !!c({ byOwner: true, targetOwner: true, closing: true }) && !!c({ targetOwner: true, closing: true }) && c({ byOwner: true, targetOwner: true }) === null)

// The log reads as a sentence, old lines included, and never needs the stored detail to make sense.
const w = (action, detail, title) => { const x = logWords({ action, detail, title }); return x.kind + ': ' + (x.verb + ' ' + x.thing).trim() }
for (const [got, want] of [
  [w('copy', 'password', 'Airbnb'), 'copy: Copied the password for Airbnb'], [w('open', 'notes', 'FPL'), 'open: Looked at the notes for FPL'],
  [w('reveal', 'in unlock window · copied to clipboard', 'FPL'), 'copy: Copied the password for FPL'], [w('reveal', 'code entered', 'FPL'), 'open: Looked at the password for FPL'],
  [w('unlock', 'PIN entered'), 'in: Opened the Vault'], [w('denied', 'wrong vault code (unlock)'), 'refused: Entered a wrong password'], [w('denied', 'wrong vault code · locked out (unlock)'), 'refused: Was locked out after wrong tries'],
  [w('download', 'salato-verify:x/y.jpg'), 'open: Opened a record Salato verification'], [w('update', 'password', 'FPL'), 'change: Changed password on FPL'], [w('update', '34 notes encrypted'), 'change: Changed 34 notes encrypted'],
  [w('move', '12 item(s) → Managers'), 'change: Changed who can open 12 logins to Managers'],
]) ok('log: ' + want, got === want, got)
ok('changed words name fields, not values', changedWords(['title', 'secret_cipher', 'secret_hint', 'updated_at']) === 'name, password')
ok('bank form is off until Jon says so', BANK_ENTRY === false)

console.log(`vault-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
