// node lib/__tests__/hk-kpi-shift.test.mjs — same-day early clock-in / running-long alerts (Jon 12-15). Fake names.
const S = await import('../hk-kpi-people.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const now = Date.parse('2026-12-15T22:45:00Z') // 5:45 PM ET
const P = (o = {}) => ({ name: 'Ana Test', firstIn: '2026-12-15T14:02:00Z', open: false, shiftStart: '2026-12-15T14:30:00Z', shiftEnd: '2026-12-15T22:00:00Z', fromPunch: false, ...o })
const k = xs => xs.map(x => x.kind)
eq('on time: nothing', k(S.shiftAlerts(now, [P({ firstIn: '2026-12-15T14:25:00Z' })])), [])
eq('28 min early', k(S.shiftAlerts(now, [P()])), ['early_in'])
eq('early line', S.shiftAlerts(now, [P()])[0].line, 'clocked in 9:02 AM, 28 min before shift')
eq('14 min early is fine', k(S.shiftAlerts(now, [P({ firstIn: '2026-12-15T14:16:00Z' })])), [])
eq('early + 11 AM rule in one line', S.shiftAlerts(now, [P({ earlyMin: 120 })])[0].line, 'clocked in 9:02 AM, 28 min before shift, 2.0 h before cleans could start (11 AM)')
eq('no shift: early only by the 11 AM rule', S.shiftAlerts(now, [P({ shiftStart: null, shiftEnd: null, earlyMin: 40 })])[0].line, 'clocked in 9:02 AM, 40 min before cleans could start (11 AM)')
eq('no shift, no 11 AM: never early', k(S.shiftAlerts(now, [P({ shiftStart: null, shiftEnd: null })])), [])
eq('shift from punch: never early or long', k(S.shiftAlerts(now, [P({ fromPunch: true, open: true })])), [])
eq('running 45 min long', k(S.shiftAlerts(now, [P({ firstIn: '2026-12-15T14:30:00Z', open: true })])), ['shift_long'])
eq('long line', S.shiftAlerts(now, [P({ firstIn: '2026-12-15T14:30:00Z', open: true })])[0].line, 'still on the clock 45 min past shift end (5:00 PM)')
eq('29 min past is fine', k(S.shiftAlerts(Date.parse('2026-12-15T22:29:00Z'), [P({ firstIn: '2026-12-15T14:30:00Z', open: true })])), [])
eq('clocked out: not long', k(S.shiftAlerts(now, [P({ firstIn: '2026-12-15T14:30:00Z' })])), [])
const it = S.shiftAlerts(now, [P()])[0]
eq('key has no name', /ana/i.test(it.key), false)
eq('log has no name', /Ana/.test(it.log), false)
eq('Slack line has the first name', it.en.startsWith('⏰ Ana: '), true)
eq('no move-cleans wording', /move/i.test(JSON.stringify(S.shiftAlerts(now, [P({ earlyMin: 60, open: true, firstIn: '2026-12-15T13:00:00Z' })]))), false)
eq('escaped', S.shiftAlerts(now, [P({ name: 'Bo <b>' })])[0].en.includes('<b>'), false)
console.log(`hk-kpi-shift: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
