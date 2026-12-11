import * as L from '../parking-next.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.error('FAIL ' + name + '\n  got  ' + a + '\n  want ' + b) } }
const T = '2026-12-10'
eq('stale check', L.lotCheckNext('2026-11-28', T, true), 'Check the lot: the last lot check was Nov 28 (12 days ago)')
eq('yesterday is fine', L.lotCheckNext('2026-12-09', T, true), null)
eq('today is fine', L.lotCheckNext('2026-12-10', T, true), null)
eq('never, cars', L.lotCheckNext(null, T, true), 'Check the lot: it has never been checked from the staff link')
eq('never, empty', L.lotCheckNext(null, T, false), null)
eq('junk long', L.plateWarning('1111 VVV OOOO PPP'), 'This plate has the same character four times in a row. Check it before saving.')
eq('junk long no repeat', L.plateWarning('ABC 123 XYZ 9'), 'This plate is longer than a real plate (10 characters). Check it before saving.')
eq('junk repeat', L.plateWarning('AAAA'), 'This plate is one character repeated. Check it before saving.')
eq('ok plate', L.plateWarning('ABC 1234'), null)
eq('ok FL', L.plateWarning('QWE-R12'), null)
eq('empty', L.plateWarning(''), null)
eq('tonight', L.tonightLine(1, 2, 10), '1 of 10 staying tonight · 2 leaving today')
eq('tonight none leaving', L.tonightLine(3, 0, 10), '3 of 10 staying tonight')
eq('full', L.tonightLine(10, 1, 10), 'Full tonight · 1 leaving today')
console.log('parking-next: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
