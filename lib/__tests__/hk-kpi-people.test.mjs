// Per-cleaner housekeeping KPI rules (lib/hk-kpi-people.ts). Fake names only (Vic); the numbers are one real
// Broward day (12-13) so the lines can be checked against what Hazel saw.
const P = await import('../hk-kpi-people.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const clean = (unit, minutes, kpiMin) => ({ unit, kind: 'clean', minutes, kpiMin })
const day = '2026-12-13'

const ana = { name: 'Ana Ruiz', clockedH: 5.98, kpiH: 1.75, cleans: 1, tasks: [clean('Alpha 101', 120, 105)], travelMin: 0 }
const bea = { name: 'Bea Soto', clockedH: 11.2, kpiH: 8.75, cleans: 5, travelMin: 0,
  tasks: [clean('Alpha 1', 112, 105), clean('Alpha 2', 112, 105), clean('Alpha 3', 112, 105), clean('Alpha 4', 112, 105), clean('Alpha 5', 112, 105), { unit: 'Beta 7', kind: 'inspection', minutes: 60 }, { unit: 'Beta 9', kind: 'inspection', minutes: 36 }] }
const cora = { name: 'Cora Vega', clockedH: 8.42, kpiH: 8, cleans: 5, travelMin: 50, tasks: [1, 2, 3, 4, 5].map(i => clean('Gamma ' + i, 96, 96)) }
const dina = { name: 'Dina Paz', clockedH: 9.37, kpiH: 10, cleans: 6, travelMin: 0, tasks: [] }
const idle = { name: 'Eva Luz', clockedH: 0, kpiH: 0, cleans: 0, travelMin: 0, tasks: [] }

// why
let w = P.whyOf(ana)
ok(w && w.kind === 'idle' && w.minutes === 239 && /239 min clocked on no task/.test(w.en), 'Ana: no-task time wins')
w = P.whyOf(bea)
ok(w && w.kind === 'other' && w.minutes === 96 && /96 min on inspections \(2; most at Beta 7, 60 min\)/.test(w.en), 'Bea: two unit checks, 96 min')
w = P.whyOf(cora)
ok(w && w.kind === 'travel' && /50 min travel between buildings/.test(w.en), 'Cora: travel')
w = P.whyOf({ ...ana, clockedH: 2, tasks: [clean('Alpha 9', 200, 105)] })
ok(w && w.kind === 'long' && /Alpha 9 clean took 200 min vs 105 KPI/.test(w.en), 'long clean')
ok(P.whyOf(dina) && P.whyOf(dina).kind === 'idle', 'no tasks = all idle')
ok(P.whyOf({ ...idle }) === null, 'nothing to say')

// end of day
const eod = P.endOfDay(day, [dina, cora, idle, ana, bea])
ok(eod.length === 4, 'no hours and no cleans = left out')
ok(eod.map(i => i.en.split(':')[0]).join('|') === '🔴 Ana|🔴 Bea|🟢 Cora|🟢 Dina', 'worst first, dots: ' + eod.map(i => i.en.split(':')[0]).join('|'))
ok(eod[0].en === '🔴 Ana: 6.0 h clocked vs 1.8 h KPI (1 clean), +4.2 h. Why: 239 min clocked on no task', 'Ana line: ' + eod[0].en)
ok(/^🔴 Bea: 11\.2 h clocked vs 8\.8 h KPI \(5 cleans\), \+2\.4 h\. Why: 96 min on inspections/.test(eod[1].en), 'Bea line: ' + eod[1].en)
ok(eod[2].en === '🟢 Cora: 8.4 h clocked vs 8.0 h KPI (5 cleans), +0.4 h. Why: 50 min travel between buildings', 'Cora line: ' + eod[2].en)
ok(eod[3].en === '🟢 Dina: 9.4 h clocked vs 10.0 h KPI (6 cleans), −0.6 h', 'Dina line, no why when under: ' + eod[3].en)
ok(eod.every(i => !/Ruiz|Soto|Vega|Paz/.test(i.en)), 'first names only')
ok(eod.every(i => !/Ana|Bea|Cora|Dina/.test(i.log + i.key)), 'log and key carry no name')
ok(eod.every(i => i.key.startsWith('pp:eod:') && i.key.endsWith(':' + day)), 'eod keys')
const amber = P.endOfDay(day, [{ ...dina, clockedH: 10.7 }])
ok(amber[0].en.startsWith('🟠'), 'amber 0.5-1 h: ' + amber[0].en)
ok(P.endOfDay(day, [{ ...dina, clockedH: 11.1, tasks: [clean('Delta 1', 600, 600)] }])[0].en.startsWith('🔴'), 'red over 1 h (timers believable)')
ok(P.endOfDay(day, [{ ...dina, clockedH: 11 }])[0].en.startsWith('🟠'), 'exactly 1 h is amber')
ok(P.endOfDay(day, [{ ...dina, clockedH: 10.4 }])[0].en.startsWith('🟢'), 'under 0.5 h green')
ok(P.endOfDay(day, [{ ...dina, clockedH: 10.7 }], { personAmberH: 1, personRedH: 2 })[0].en.startsWith('🟢'), 'thresholds from settings')
ok(P.endOfDay(day, [{ ...ana, name: 'Ana <b>' }])[0].en.includes('Ana'), 'escaped name')

// names
const dn = P.displayNames(['Maria Lopez', 'Maria Diaz', 'Rosa Gil', 'Solo'])
ok(dn['Maria Lopez'] === 'Maria L.' && dn['Maria Diaz'] === 'Maria D.' && dn['Rosa Gil'] === 'Rosa' && dn['Solo'] === 'Solo', 'last initial only on a clash')
ok(P.nameKey('Ana Ruiz') === P.nameKey(' ana ruiz ') && P.nameKey('Ana Ruiz') !== P.nameKey('Ana Ruiza'), 'name key stable')

// pace (intraday)
const pace = P.paceCheck(day, [
  { name: 'Bea Soto', clockedH: 5, kpiH: 8.75, cleans: 5, cleansDone: 3, kpiLeftH: 4.2, travelMin: 0, tasks: [{ unit: 'Alpha 4', kind: 'clean', minutes: 150, kpiMin: 105, running: true }] },
  { name: 'Cora Vega', clockedH: 4, kpiH: 8, cleans: 5, cleansDone: 3, kpiLeftH: 3.2, travelMin: 20, tasks: [] },
  { name: 'Dina Paz', clockedH: 2, kpiH: 0, cleans: 0, travelMin: 0, tasks: [] },
])
ok(pace.length === 0, 'Bea +0.4 and Cora under: nobody past budget + 0.5 h: ' + pace.length)
const pace2 = P.paceCheck(day, [{ name: 'Bea Soto', clockedH: 5.5, kpiH: 8.75, cleans: 5, cleansDone: 3, kpiLeftH: 4.2, travelMin: 0, tasks: [clean('Alpha 1', 60, 92), clean('Alpha 2', 60, 92), clean('Alpha 3', 60, 92), { unit: 'Alpha 4', kind: 'clean', minutes: 150, kpiMin: 105, running: true }] }])
ok(pace2.length === 1 && pace2[0].en === '🟠 Bea: on pace for 9.7 h vs 8.8 h KPI (3 of 5 cleans done, 5.5 h clocked so far), +0.9 h. Why: Alpha 4 clean running 150 min vs 105 KPI', 'pace line: ' + (pace2[0] || {}).en)
ok(/timers likely not started/.test(P.paceCheck(day, [{ name: 'Bea Soto', clockedH: 5.5, kpiH: 8.75, cleans: 5, cleansDone: 3, kpiLeftH: 4.2, travelMin: 0, tasks: [] }])[0].en), 'pace: done cleans with no timers = timer gap')
ok(pace2[0].key === `pp:pace:${P.nameKey('Bea Soto')}:${day}` && pace2[0].trigger === 'pace', 'pace key once per cleaner per day')
const pace3 = P.paceCheck(day, [{ name: 'Bea Soto', clockedH: 2, kpiH: 3.5, cleans: 2, cleansDone: 0, kpiLeftH: 3.5, travelMin: 0, tasks: [{ unit: 'Alpha 4', kind: 'clean', minutes: 170, kpiMin: 105, running: true }] }])
ok(pace3.length === 1 && /Why: Alpha 4 clean running 170 min vs 105 KPI/.test(pace3[0].en), 'running clean is the why: ' + (pace3[0] || {}).en)
ok(P.inPersonCheck(661) && P.inPersonCheck(781) && P.inPersonCheck(901) && !P.inPersonCheck(700) && !P.inPersonCheck(1021), 'slots 11, 1, 3')
ok(P.inPersonCheck(700, { personChecks: [690] }), 'slots from settings')

// market
ok(P.personMarket('Miami') === 'Miami' && P.personMarket('broward') === 'Broward' && P.personMarket('north') === 'Broward', 'areas')
ok(P.personMarket('unassigned', ['miami', 'miami', 'broward']) === 'Miami' && P.personMarket('', ['vendor']) === null, 'from tasks')

// other staff
const staff = P.otherStaff(day, [
  { name: 'Hugo Mar', dept: 'maintenance', clockedH: 8, travelMin: 40, tasks: [{ unit: 'Alpha 1', kind: 'maintenance', minutes: 3, title: 'Guest request: AC' }, { unit: 'Alpha 2', kind: 'maintenance', minutes: 2, title: 'Repair faucet' }, { unit: 'Alpha 3', kind: 'maintenance', minutes: 8, title: 'Planned: AC filter' }] },
  { name: 'Ines Gil', dept: 'supervision', clockedH: 9, travelMin: 0, tasks: [{ unit: 'Beta 1', kind: 'inspection', minutes: 30 }] },
  { name: 'Juan Paz', dept: 'supervision', clockedH: 9, travelMin: 0, outside: true, tasks: [{ unit: 'Beta 2', kind: 'inspection', minutes: 20 }] },
  { name: 'Kai Rey', dept: 'other runner', clockedH: 6, travelMin: 30, tasks: [] },
  { name: 'Lia Sol', dept: 'ccs', clockedH: 0, travelMin: 0, tasks: [] },
])
const st = staff.map(i => i.en)
ok(st[0] === '*Other staff (no KPI)*', 'section header')
ok(st[1] === 'Hugo (maintenance): 8.0 h clocked · 3 tasks (1 guest glitch · 1 repair · 1 planned)', 'maintenance: types, no standard: ' + st[1])
ok(st[2] === '_Breezeway time is under-logged for maintenance_', 'maintenance note after the group')
ok(st[3] === 'Ines (inspection/supervisors): 9.0 h clocked · 1 task (0.5 h on tasks) · 8.5 h on no task · travel 0 min', 'staff line: ' + st[3])
ok(st[4] === 'Juan (inspection/supervisors): 9.0 h clocked · 1 task (0.3 h on tasks) · works mostly outside Breezeway', 'outside Breezeway: ' + st[4])
ok(st[5] === 'Kai (laundry/runner): 6.0 h clocked · no Breezeway tasks', 'runner: ' + st[5])
ok(st.length === 6, 'no hours and no tasks = left out')
ok(staff.every(i => !/Hugo|Ines|Juan|Kai/.test(i.log + i.key)), 'staff log/key carry no name')
ok(P.otherStaff(day, []).length === 0, 'no section when nobody')
ok(P.maintType('URGENT: water leak') === 'S' && P.maintType('Clean-up after move') === 'C' && P.maintType('Misc') === 'other', 'maint types')

// Hazel's audit 12-13
// (1) timers not started: 91 min timed on 3 cleans vs 7 h KPI → amber at most, the why says so
const fay = { name: 'Fay Ruiz', clockedH: 9.5, kpiH: 7, cleans: 3, travelMin: 0, tasks: [clean('Eta 1', 30, 140), clean('Eta 2', 31, 140), clean('Eta 3', 30, 140)] }
const fl = P.endOfDay(day, [fay])[0]
ok(fl.en === '🟠 Fay: 9.5 h clocked vs 7.0 h KPI (3 cleans), +2.5 h. Why: clean timers show 1.5 h of 7.0 h KPI, so timers likely not started; real over is unknown', 'timer gap: ' + fl.en)
ok(P.timerGap(cora, cora.kpiH * 60) === null && P.timerGap(fay, 420).timedMin === 91, 'timerGap only when under half')
ok(P.endOfDay(day, [{ ...fay, clockedH: 6 }])[0].en.startsWith('🟢 Fay: 6.0 h clocked vs 7.0 h KPI (3 cleans), −1.0 h') , 'under KPI: no timer note')
const fp = P.paceCheck(day, [{ ...fay, cleansDone: 3, kpiLeftH: 0 }])
ok(fp.length === 1 && fp[0].en.startsWith('🟠') && /timers likely not started/.test(fp[0].en), 'pace uses the timer gap too: ' + (fp[0] && fp[0].en))
// (3) hours and no cleans: not ranked, own line
const eb = { name: 'Eber Luz', clockedH: 6, kpiH: 0, cleans: 0, travelMin: 0, tasks: [] }
ok(P.endOfDay(day, [eb, ana]).length === 1, 'no cleans = not in the ranked list')
const nc = P.noCleans(day, [eb, ana, { ...eb, name: 'Gil Soto', clockedH: 3, tasks: [{ unit: 'X', kind: 'other', minutes: 20 }] }])
ok(nc.length === 2 && nc[0].en === '⚪ Eber: 6.0 h clocked, no cleans, no Breezeway tasks' && nc[1].en === '⚪ Gil: 3.0 h clocked, no cleans (1 other task)', 'noCleans: ' + nc.map(x => x.en).join(' | '))
ok(nc.every(x => !/Eber|Gil/.test(x.log + x.key)), 'noCleans log has no name')
// (4) tasks but no Homebase hours
const gh = P.otherStaff(day, [{ name: 'Hal Rey', dept: 'maintenance', clockedH: 0, travelMin: 0, tasks: [{ unit: 'Y', kind: 'maintenance', minutes: 3, title: 'A/C filter change' }] }])
ok(gh[1].en === 'Hal (maintenance): no Homebase hours today · 1 task (1 planned)', 'no hours: ' + gh[1].en)
// (5) spelled-out types
ok(P.maintLabel('G', 1) === '1 guest glitch' && P.maintLabel('G', 2) === '2 guest glitches' && P.maintLabel('R', 3) === '3 repairs' && P.maintLabel('S', 1) === '1 safety', 'maint labels')
// (8) people float: the units worked that day win
ok(P.personMarket('Broward', ['Miami']) === 'Miami', 'Broward cleaner who cleaned in Miami today = Miami')
ok(P.personMarket('Broward', ['Miami', 'Broward']) === 'Broward', 'tie = roster area')
ok(P.personMarket('Miami', []) === 'Miami' && P.personMarket('', ['North']) === 'Broward' && P.personMarket('', []) === null, 'fallbacks')

// Pass 2 (Hazel 12-13): a timer left running is named, never counted as work
const pao = { name: 'Pia Alva', clockedH: 6, kpiH: 4, cleans: 2, travelMin: 0, tasks: [clean('Iota 1', 110, 120), clean('Iota 2', 115, 120), { unit: 'Kappa 5', kind: 'other', minutes: 635 }, { unit: 'Kappa 5', kind: 'other', minutes: 12 }] }
ok(P.isRunaway({ kind: 'other', minutes: 635 }, 6) && !P.isRunaway({ kind: 'other', minutes: 200 }, 6) && P.isRunaway({ kind: 'other', minutes: 200 }, 3) && !P.isRunaway({ kind: 'clean', minutes: 635 }, 6), 'isRunaway: over 4 h or over the clocked day, non-clean only')
ok(P.workedMin(pao.tasks, 6) === 237, 'runaway not counted as work')
const pl = P.endOfDay(day, [pao])[0]
ok(pl.en === '🔴 Pia: 6.0 h clocked vs 4.0 h KPI (2 cleans), +2.0 h. Why: a task timer at Kappa 5 ran 10.6 h, likely left running', 'runaway why: ' + pl.en)
const rs = P.otherStaff(day, [{ name: 'Rob Paz', dept: 'inspection', clockedH: 8, travelMin: 0, tasks: [{ unit: 'Mu 1', kind: 'inspection', minutes: 600 }, { unit: 'Mu 2', kind: 'inspection', minutes: 60 }] }])
ok(rs[1].en === 'Rob (inspection/supervisors): 8.0 h clocked · 2 tasks (1.0 h on tasks) · 7.0 h on no task · travel 0 min · a task timer at Mu 1 ran 10.0 h, likely left running (not counted)', 'staff runaway: ' + rs[1].en)


// Hazel 12-14 day-1 audit (fake names)
{
  // 1a: clean-only, clocked 2.7 h before 11 AM, 0 of 2 done -> early, not idle
  const e = { name: 'Eli Mora', clockedH: 2.7, kpiH: 3.5, cleans: 2, cleansDone: 0, kpiLeftH: 3.5, tasks: [], travelMin: 0, earlyMin: 162 }
  const r = P.paceCheck(day, [e])
  ok(r.length === 1 && /Why: clocked in 2\.7 h before cleans could start \(11 AM\)/.test(r[0].en) && !/no task/.test(r[0].en), 'early why: ' + (r[0] && r[0].en))
  // 1b removed (Jon 12-15: no move-cleans note): a long day reads as pace, with the early reason
  const f = { name: 'Fay Lugo', clockedH: 2.7, kpiH: 15.5, cleans: 6, cleansDone: 0, kpiLeftH: 15.5, tasks: [], travelMin: 0, earlyMin: 162 }
  const r2 = P.paceCheck(day, [f])
  ok(r2.length === 1 && /^🔴 Fay: on pace for 18\.2 h vs 15\.5 h KPI/.test(r2[0].en) && !/move cleans/.test(r2[0].en) && /before cleans could start/.test(r2[0].en), 'no move cleans: ' + (r2[0] && r2[0].en))
  // 2: cleans done, almost no hours -> check Homebase, not green
  const g = { name: 'Gia Paz', clockedH: 0.6, kpiH: 5.3, cleans: 3, tasks: [clean('Mu 1', 100, 105), clean('Mu 2', 90, 105), clean('Mu 3', 95, 105)], travelMin: 0 }
  const r3 = P.endOfDay(day, [g, cora])
  ok(r3[r3.length - 1].en === '⚪ Gia: check Homebase: clocked 0.6 h but 3 cleans done', 'homebase: ' + r3[r3.length - 1].en)
  ok(!r3.some(x => x.en.startsWith('🟢 Gia')), 'not green')
  // a normal under-KPI day stays green
  const h = { name: 'Hal Rey', clockedH: 4, kpiH: 5, cleans: 3, tasks: [clean('Nu 1', 80, 100), clean('Nu 2', 80, 100), clean('Nu 3', 80, 100)], travelMin: 0 }
  ok(P.endOfDay(day, [h])[0].en.startsWith('🟢 Hal'), 'green stays')
  // 3 + 4: maintenance note logs real text; maintenance with no tasks goes to the no-task group, last
  const st = P.otherStaff(day, [
    { name: 'Ivo Sal', dept: 'maintenance', clockedH: 7.4, tasks: [], travelMin: 0 },
    { name: 'Jo Tan', dept: 'maintenance', clockedH: 6, tasks: [{ unit: 'Xi 1', kind: 'maintenance', minutes: 3, title: 'Repair sink' }], travelMin: 0 },
    { name: 'Kim Uz', dept: 'inspection', clockedH: 5, tasks: [{ unit: 'Xi 2', kind: 'inspection', minutes: 200 }], travelMin: 0 },
  ])
  ok(st[st.length - 1].en === 'Ivo (maintenance): 7.4 h clocked · no Breezeway tasks', 'no-task last: ' + st[st.length - 1].en)
  ok(!st.some(x => x.log === 'maintenance note'), 'no placeholder log')
  ok(st.some(x => x.log === 'Breezeway time is under-logged for maintenance'), 'maint note log text')
}

console.log(`hk kpi people: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
