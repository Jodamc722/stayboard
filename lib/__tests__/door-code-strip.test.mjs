// node lib/__tests__/door-code-strip.test.mjs
// Door codes leave the schedule and day-sheet feeds only for the 'direct' policy (lib/door-code-strip.ts).
const D = await import('../door-code-strip.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const payload = {
  view: 'week',
  days: [{ date: '2026-12-11', markets: { Miami: [{ unit: 'Harbor 101', doorCode: '4821', vendor: null }, { unit: 'Harbor 102', doorCode: null }] } }],
  cleans: [{ unit: 'Harbor 103', door_code: '1234', nested: { deeper: [{ doorCode: '9999' }] } }],
  at: new Date(0),
  note: 'doorCode is a key name, not this text',
}
const s = JSON.stringify(D.codesFor(payload, 'off'))
ok('no code digits remain', !/4821|1234|9999/.test(s))
ok('keys kept as null', s.includes('"doorCode":null') && s.includes('"door_code":null'))
ok('other fields kept', s.includes('Harbor 101') && s.includes('"view":"week"') && s.includes('doorCode is a key name'))
ok('ask also stripped', !/4821/.test(JSON.stringify(D.codesFor(payload, 'ask'))))
ok('direct keeps codes', JSON.stringify(D.codesFor(payload, 'direct')).includes('4821'))
ok('input not mutated', payload.days[0].markets.Miami[0].doorCode === '4821')
ok('Date kept as is', D.stripDoorCodes(payload).at instanceof Date)
ok('null and scalars pass', D.stripDoorCodes(null) === null && D.stripDoorCodes(5) === 5)
console.log(`door-code-strip: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
