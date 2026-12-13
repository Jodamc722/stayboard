// node lib/__tests__/hk-kpi.test.mjs
// LIVE HOUSEKEEPING KPI rules (lib/hk-kpi-rules.ts). Made-up units and names only.
const R = await import('../hk-kpi-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Dec 11 2026, ET = UTC-5. at(h, m) = that ET clock time as ms.
const at = (h, m = 0) => Date.UTC(2026, 11, 11, h + 5, m)
eq('etMinutes', R.etMinutes(at(11, 30)), 690)
eq('clock', [R.clock(930), R.clock(960), R.clock(540)], ['3:30 PM', '4 PM', '9 AM'])
eq('parseClock', [R.parseClock('4:00 PM'), R.parseClock('11 AM'), R.parseClock('x')], [960, 660, null])
eq('dur', [R.dur(70), R.dur(45)], ['1 h 10 m', '45 m'])
ok('slack user ids only', R.isSlackUserId('U04G9B24ECT') && !R.isSlackUserId('C0885N5143B') && !R.isSlackUserId('D123456789') && !R.isSlackUserId('G1234567') && !R.isSlackUserId('U12'))

const c = (id, o = {}) => ({ id, unit: 'Unit ' + id, kpiMin: 90, startedAt: null, done: false, unassigned: false, sameDay: false, ...o })

// 1. long: 1.5x and >= 30 min over
let ev = R.evaluate({ cleans: [c('1', { startedAt: at(9, 0) }), c('2', { startedAt: at(9, 40) })], people: 4, shiftHours: 8, nowMs: at(11, 20) })
eq('long: 140 min on a 90 min clean flags 50 m over', ev.items.map(i => i.en), ['⏱ Unit 1: 50 m over standard'])
ev = R.evaluate({ cleans: [c('1', { startedAt: at(9, 0), kpiMin: 40 })], people: 4, shiftHours: 8, nowMs: at(10, 0) })
ok('long: 1.5x but under 30 min over stays quiet', !ev.items.length)

// 2. same-day turn
ev = R.evaluate({ cleans: [c('3', { sameDay: true, arrival: '4:00 PM' })], people: 4, shiftHours: 8, nowMs: at(12, 0) })
eq('turn: not started by noon', ev.items.map(i => [i.en, i.es, i.urgent]), [['⚡ Unit 3: not started, guest at 4 PM', 'no empezada, llega a las 4 PM', true]])
ev = R.evaluate({ cleans: [c('4', { sameDay: true, arrival: '4:00 PM', startedAt: at(14, 30), kpiMin: 90 })], people: 4, shiftHours: 8, nowMs: at(14, 30) })
eq('turn: projected finish after 3:30', ev.items.map(i => i.en), ['⚡ Unit 4: projected finish 4 PM, guest at 4 PM'])
ev = R.evaluate({ cleans: [c('5', { sameDay: true, startedAt: at(10, 0) })], people: 4, shiftHours: 8, nowMs: at(10, 30) })
ok('turn: on track is quiet', !ev.items.length)

// 3. team: 11 AM slot only
const many = Array.from({ length: 12 }, (_, i) => c('t' + i, { kpiMin: 120 }))
ev = R.evaluate({ cleans: many, people: 3, shiftHours: 8, nowMs: at(11, 0) })
const team = ev.items.find(i => i.trigger === 'team')
ok('team: 24 h left vs 18 h capacity flags at 11', team && team.en.startsWith('Team: 24 h left / 18 h capacity (133%) · consider moving 3 cleans'))
eq('team key per slot', team && team.key, 'team:660')
ev = R.evaluate({ cleans: many, people: 3, shiftHours: 8, nowMs: at(12, 0) })
ok('team: quiet outside the 11 AM / 1 PM runs', !ev.items.some(i => i.trigger === 'team'))
eq('team numbers still reported', [ev.team.leftH, ev.team.capH], [24, 15])

// 4. unassigned at 10
ev = R.evaluate({ cleans: [c('u1', { unassigned: true }), c('u2', { unassigned: true })], people: 4, shiftHours: 8, nowMs: at(9, 30) })
ok('unassigned: quiet before 10', !ev.items.length)
ev = R.evaluate({ cleans: [c('u1', { unassigned: true }), c('u2', { unassigned: true })], people: 4, shiftHours: 8, nowMs: at(10, 0) })
eq('unassigned: one line at 10', ev.items.map(i => i.en), ['📋 2 cleans still unassigned: Unit u1, Unit u2'])

// done cleans and no-standard cleans are ignored
ev = R.evaluate({ cleans: [c('d', { done: true, startedAt: at(8) }), c('z', { kpiMin: 0, startedAt: at(8) })], people: 4, shiftHours: 8, nowMs: at(12) })
ok('done / no standard ignored', !ev.items.length)

// escaping: a unit can never carry Slack markup or a mention
ev = R.evaluate({ cleans: [c('e', { unit: '<!channel> & Co', startedAt: at(8) })], people: 4, shiftHours: 8, nowMs: at(12) })
ok('units escaped', ev.items[0].en.includes('&lt;!channel&gt; &amp; Co') && !ev.items[0].en.includes('<!channel>'))

// de-dupe and worsening
const long = { key: '9', trigger: 'long', level: 1, en: 'x', es: 'y', urgent: false }
const turn = { ...long, trigger: 'turn', level: 2, urgent: true }
eq('said once at a level', R.newItems([long], [{ key: '9', level: 1 }]).length, 0)
eq('worse is said again', R.newItems([turn], [{ key: '9', level: 1 }]).length, 1)
eq('better is not', R.newItems([long], [{ key: '9', level: 2 }]).length, 0)

// hour cap, except urgent
const now = at(12)
ok('first post goes', R.mayPost([long], null, now))
ok('within the hour waits', !R.mayPost([long], now - 20 * 60000, now))
ok('urgent goes anyway', R.mayPost([turn], now - 5 * 60000, now))
ok('nothing new, nothing sent', !R.mayPost([], null, now))

// rollup
const txt = R.rollupText('Broward', at(11), [long, turn])
eq('rollup', txt.split('\n'), ['*Broward · 11 AM · Housekeeping KPI*', 'x · y', 'x · y', '_Breezeway data up to 30 min behind · Standard = P&L labor KPI on rev cleans_'])
eq('rollup counts other tasks', R.rollupText('Miami', at(11), [long], 5).split('\n').pop(), '_Breezeway data up to 30 min behind · Standard = P&L labor KPI on rev cleans · +5 other tasks tracked, not counted_')

// recipients
const S = { mode: 'calibration', jon: 'U04G9B24ECT', miami: 'UAAAAAAA1', broward: 'UBBBBBBB2' }
eq('calibration → Jon only', [R.recipientFor(S, 'Miami'), R.recipientFor(S, 'Broward')], ['U04G9B24ECT', 'U04G9B24ECT'])
eq('live → market supervisor', [R.recipientFor({ ...S, mode: 'live' }, 'Miami'), R.recipientFor({ ...S, mode: 'live' }, 'Broward')], ['UAAAAAAA1', 'UBBBBBBB2'])
eq('off / unknown / bad id → nobody', [R.recipientFor({ ...S, mode: 'off' }, 'Miami'), R.recipientFor({ ...S, mode: 'loud' }, 'Miami'), R.recipientFor({ ...S, jon: 'C0885N5143B' }, 'Miami'), R.recipientFor(null, 'Miami')], [null, null, null, null])

// team source
const m = (a, b) => a.split(' ')[0].toLowerCase() === b.split(' ')[0].toLowerCase()
eq('team from Breezeway when no shifts', R.teamOf({ assignees: [['Pat A'], ['Pat A', 'Lee B'], []], shifts: [], roster: [], matches: m }), { people: 2, source: 'breezeway' })
eq('team from Homebase housekeeping shifts', R.teamOf({ assignees: [['Pat A']], shifts: [{ name: 'Pat A', department: 'Housekeeping', startAt: 'x' }, { name: 'Kim C', department: 'Housekeeping', startAt: 'x' }, { name: 'Gil D', department: 'Maintenance', startAt: 'x' }, { name: 'Ann E', department: 'Housekeeping', startAt: 'x' }], roster: ['Kim C'], matches: m }), { people: 2, source: 'homebase' })

// rev cleans (Jon 12-11: scheduling is based on rev)
const V = await import('../rev-clean.ts')
ok('confirmed paid OTA = rev', V.isRevReservation({ status: 'confirmed', source: 'airbnb2', fare: '101.4' }))
ok('checked out / checked-in count', V.isRevReservation({ status: 'checked_out', source: 'vrbo', fare: 80 }) && V.isRevReservation({ status: 'checked-in', source: 'expedia', fare: 1 }))
ok('owner stays never count', !V.isRevReservation({ status: 'confirmed', source: 'owner', fare: 200 }) && !V.isRevReservation({ status: 'confirmed', source: 'owner-guest', fare: 200 }))
ok('$0 / no fare never counts', !V.isRevReservation({ status: 'confirmed', source: 'manual', fare: '0' }) && !V.isRevReservation({ status: 'confirmed', source: 'manual', fare: null }))
ok('canceled / inquiry / unlinked never count', !V.isRevReservation({ status: 'canceled', source: 'airbnb2', fare: 300 }) && !V.isRevReservation({ status: 'inquiry', source: 'airbnb2', fare: 300 }) && !V.isRevReservation(null))
eq('other line', [V.otherTrackedLine(0), V.otherTrackedLine(1), V.otherTrackedLine(3, 'es')], ['', '+1 other task tracked, not counted', '+3 otras tareas registradas, sin contar'])

// 🕒 team over hours (Jon 12-11: "indicators if team is working over hours, flag me for now"). Made-up figures.
{
  const week = [{ label: 'Miami', hours: 200, kpiHours: 192 }, { label: 'Broward', hours: 168, kpiHours: 150 }, { label: 'North', hours: 46, kpiHours: 32 }]
  const today = [{ label: 'Miami', hours: 40, kpiHours: 34 }, { label: 'Broward', hours: 30, kpiHours: 28 }]
  const o = R.overHours({ day: '2026-12-11', nowMs: at(17, 3), week, today })
  eq('over: only markets past the limit (week > 10%, day > 15%)', o.map(i => i.key), ['over:week:Broward:2026-12-11', 'over:week:North:2026-12-11', 'over:day:Miami:2026-12-11'])
  eq('over: the line is team level, hours and percent', o[0].en, '🕒 Broward week to date: 168 h worked / 150 h KPI (+12%)')
  eq('over: today line', o[2].en, '🕒 Miami today: 40 h worked / 34 h KPI (+18%)')
  ok('over: just under the limit is quiet', R.overHours({ day: 'd', nowMs: at(17, 3), week: [{ label: 'M', hours: 110, kpiHours: 100 }], today: [{ label: 'M', hours: 115, kpiHours: 100 }] }).length === 0)
  ok('over: only at the 5 PM run (once a day)', R.overHours({ day: 'd', nowMs: at(13, 3), week, today }).length === 0 && R.overHours({ day: 'd', nowMs: at(17, 33), week, today }).length === 0)
  { const x = R.overHours({ day: 'd', nowMs: at(17, 3), week: [], today: [{ label: 'Broward', hours: 38, kpiHours: 23, excluded: { unassigned: 3, noCheckout: 1, moved: 0 } }] })
    eq('over: not-counted tail, nonzero parts only', x[0].en, '🕒 Broward today: 38 h worked / 23 h KPI (+65%) (not counted: 3 unassigned, 1 no checkout)')
    eq('over: tail in Spanish too', x[0].es, 'hoy: 38 h trabajadas / 23 h KPI (+65%) (no se cuentan: 3 limpiezas sin asignar, 1 sin salida de huésped)')
    eq('es: Joy wording, counts agree', R.excludedTail({ unassigned: 3, noCheckout: 1, moved: 1 }, 'es'), ' (no se cuentan: 3 limpiezas sin asignar, 1 sin salida de huésped, 1 movida a otro día)')
    eq('es: noun on the first item, singular', R.excludedTail({ unassigned: 0, noCheckout: 0, moved: 2 }, 'es'), ' (no se cuentan: 2 limpiezas movidas a otro día)')
    eq('es: one clean', R.excludedTail({ unassigned: 1, noCheckout: 0, moved: 0 }, 'es'), ' (no se cuentan: 1 limpieza sin asignar)') }
  eq('tail: all zero = none', R.excludedTail({ unassigned: 0, noCheckout: 0, moved: 0 }), '')
  eq('tail: missing = none', R.excludedTail(undefined), '')
  ok('over: no KPI hours → nothing to compare, skipped', R.overHours({ day: 'd', nowMs: at(17, 3), week: [{ label: 'X', hours: 50, kpiHours: 0 }], today: [] }).length === 0)
  ok('over: thresholds come from settings', R.overHours({ day: 'd', nowMs: at(17, 3), week, today, t: { overWeekPct: 50, overDayPct: 50 } }).length === 0)
  ok('over: said once a day (same key at the same level is dropped)', R.newItems(o, o.map(i => ({ key: i.key, level: 1 }))).length === 0)
  ok('over: tomorrow is a new line', R.overHours({ day: '2026-12-12', nowMs: at(17, 3), week, today })[0].key !== o[0].key)
  ok('over: never a person, the rollup lists it last', /🕒 Broward/.test(R.rollupText('Broward', at(17, 3), o.slice(0, 2))) && R.rollupText('Broward', at(17, 3), o.slice(0, 2)).split('\n').length === 4)
  ok('over: a market label is escaped', R.overHours({ day: 'd', nowMs: at(17, 3), week: [{ label: '<b>', hours: 200, kpiHours: 100 }], today: [] })[0].en.includes('&lt;b&gt;'))
  eq('over: each market is its own line; a row note is printed after it (North, Hazel)', R.overHours({ day: 'd', nowMs: at(17, 3), week: [{ label: 'Broward', hours: 100, kpiHours: 100 }, { label: 'North', hours: 144, kpiHours: 100, note: 'North KPI covers revenue cleans only' }], today: [] }).map(i => i.en), ['🕒 North week to date: 144 h worked / 100 h KPI (+44%) (North KPI covers revenue cleans only)'])
}

// Calibration digests (2026-12-13): 1 PM and 5 PM ET only, English only
eq('calibration slots', [R.inCalibrationSlot(779), R.inCalibrationSlot(783), R.inCalibrationSlot(809), R.inCalibrationSlot(813), R.inCalibrationSlot(1023), R.inCalibrationSlot(663)], [false, true, true, false, true, false])
const enOnly = R.rollupText('Broward', at(13, 3), [long, turn], 0, 'en')
ok('english only: no Spanish half', !enOnly.includes(' · ' + long.es) && enOnly.includes(long.en))
ok('both by default', R.rollupText('Broward', at(13, 3), [long], 0).includes(long.en + ' · ' + long.es))

console.log(`hk-kpi: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
