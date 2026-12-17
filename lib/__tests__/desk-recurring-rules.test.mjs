// node lib/__tests__/desk-recurring-rules.test.mjs
// RECURRING TO-DOS ON JON'S BOARD (lib/desk-recurring-rules.ts, restart plan 12-17).
const R = await import('../desk-recurring-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const keys = new Set(['eve', 'data'])

const d = R.mergeRecurring(null, keys)
eq('off by default', d.on, false)
eq('default items', d.items.map(i => i.key), ['payroll', 'mileage'])
eq('on', R.mergeRecurring({ on: true }, keys).on, true)
eq('custom item cleaned', R.mergeRecurring({ items: [{ key: 'x!', title: '  Do  it ', days: [9, 2, 2], agent: 'nobody', area: 'nope', priority: 'week' }] }, keys).items,
  [{ key: 'x', title: 'Do it', detail: '', days: [2], agent: 'eve', area: 'other', priority: 'week' }])
eq('markup title dropped', R.mergeRecurring({ items: [{ title: '<b>x</b>' }] }, keys).items.length, 0)
eq('no valid days dropped', R.mergeRecurring({ items: [{ title: 'x', days: [8] }] }, keys).items.length, 0)

// 2026-12-17 is a Thursday; 2026-12-21 a Monday.
eq('dow', [R.dowOf('2026-12-17'), R.dowOf('2026-12-21')], [4, 1])
eq('fill yesterday', R.fill('({yesterday})', '2026-12-17'), '(Dec 16)')
eq('fill last monday from monday', R.fill('{lastMonday}', '2026-12-21'), 'Dec 14')
eq('fill last monday midweek', R.fill('{lastMonday}', '2026-12-17'), 'Dec 7')
eq('fill across year', R.fill('{yesterday}', '2027-01-01'), 'Dec 31')

const thu = R.dueRows(d, '2026-12-17', new Set())
eq('thursday: payroll only', thu.map(r => r.title), ["Check yesterday's W-2 payroll in Paylocity (Dec 16)"])
eq('row shape', thu[0], { title: "Check yesterday's W-2 payroll in Paylocity (Dec 16)", detail: "Ask: Check yesterday's W-2 payroll hours in Paylocity and mark done | Why: Your daily payroll check | Facts: recurring daily | Yes: Checked", agent: 'eve', state: 'needs', area: 'team', priority: 'now', due: '2026-12-17', source: 'eve' })
const mon = R.dueRows(d, '2026-12-21', new Set())
eq('monday: both', mon.map(r => r.title), ["Check yesterday's W-2 payroll in Paylocity (Dec 20)", "Confirm last week's mileage in Ramp (week of Dec 14)"])
eq('existing title skipped', R.dueRows(d, '2026-12-21', new Set(["Check yesterday's W-2 payroll in Paylocity (Dec 20)"])).length, 1)

console.log(`desk-recurring-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
