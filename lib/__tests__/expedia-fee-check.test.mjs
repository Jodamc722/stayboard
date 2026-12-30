// node --experimental-strip-types --no-warnings lib/__tests__/expedia-fee-check.test.mjs
// The Expedia cleaning-fee check: flags only, never blocks or changes the split.
const R = await import('../expedia-fee-check-rules.ts')
const { SHEET_FEES, cleanExpected, sheetType, unitType, sheetFee, usualFee, feeCheck } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Types
eq('studio', sheetType('Studio'), '0')
eq('2BR', sheetType('2BR'), '2')
eq('2 BR', sheetType('2 BR'), '2')
eq('whole house', sheetType('Whole house'), 'full')
eq('junk type', sheetType('Penthouse'), null)
eq('unit full', unitType(4, '101 Lucerne FULL 4BR'), 'full')
eq('unit studio', unitType(0, 'Elser 1516 - Studio'), '0')
eq('unit unknown', unitType(null, 'X'), null)

// Building names match loosely, as Lighthouse rolls them up
eq('17WEST 2BR', sheetFee(SHEET_FEES, '17WEST', '2'), 225)
eq('Park Towers 1BR', sheetFee(SHEET_FEES, 'Park Towers', '1'), 130)
eq('2023 Miami Rd', sheetFee(SHEET_FEES, '2023 Miami Rd', '2'), 149)
eq('Lucerne whole house', sheetFee(SHEET_FEES, 'Lucerne', 'full'), 450)
eq('type not on sheet', sheetFee(SHEET_FEES, 'Elser', '1'), null)
eq('building not on sheet', sheetFee(SHEET_FEES, 'Waves', '0'), null)

// Stored value
eq('no row = sheet', cleanExpected(null), SHEET_FEES)
eq('array = sheet', cleanExpected([1]), SHEET_FEES)
eq('all junk = sheet', cleanExpected({ Elser: { Studio: -1 } }), SHEET_FEES)
eq('stored row used', cleanExpected({ Elser: { Studio: '160', Penthouse: 9 }, Bad: 3 }), { Elser: { Studio: 160 } })

// Usual fee: most common, a tie goes to the newer one (history is newest first)
eq('usual mode', usualFee([130, 158, 130, 130]).fee, 130)
eq('usual tie newest', usualFee([158, 130]).fee, 158)
eq('usual counts', [usualFee([130, 158, 130]).n, usualFee([130, 158, 130]).of], [2, 3])
eq('usual empty', usualFee([]).fee, null)

// The check
eq('sheet match', feeCheck(158, 158, []).status, 'ok')
eq('older Elser fee matches usual', feeCheck(130, 158, [130, 130, 158]).status, 'ok')
eq('1615 at $150 matches usual', feeCheck(150, 158, [150, 150]).status, 'ok')
eq('Amrit 280 vs 275 flags', feeCheck(280, 275, [275]).status, 'flag')
eq('no history, off sheet flags', feeCheck(150, 130, []).status, 'flag')
eq('no sheet fee', feeCheck(150, null, [150]).status, 'no_sheet')
ok('no sheet text says it matches usual', /matches the unit/.test(feeCheck(150, null, [150]).text))
ok('flag text names both', /\$275/.test(feeCheck(280, 275, [275]).text) && /usual/.test(feeCheck(280, 275, [275]).text))
eq('cents compare', feeCheck(158.001, 158, []).status, 'ok')

console.log(`expedia-fee-check: ${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
