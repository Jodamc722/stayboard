// Daily staff report rules (lib/staff-day-rules.ts). Fake names only (Vic).
const S = await import('../staff-day-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const same = (a, b) => String(a).trim().toLowerCase().split(/\s+/)[0] === String(b).trim().toLowerCase().split(/\s+/)[0]
const day = '2026-12-13'
const at = (hhmm) => Date.parse(`${day}T${hhmm}:00-05:00`)
const now = at('18:55')
const T = (o) => ({ id: String(Math.random()), unit: 'Alpha 1', title: 'Departure Clean', dept: 'housekeeping', status: 'finished', scheduledDate: day, startedAt: null, finishedAt: null, minutes: null, assignee: 'Ana Ruiz', finishedBy: 'Ana Ruiz', createdBy: 'Office', ...o })

const tasks = [
  T({ unit: 'Alpha 1', finishedAt: at('10:00'), minutes: 90 }),
  T({ unit: 'Alpha 2', finishedAt: at('11:00'), minutes: 1 }),                       // quick close
  T({ unit: 'Alpha 3', finishedAt: at('12:00'), minutes: 60, finishedBy: 'Bea Soto' }), // closed by someone else
  T({ unit: 'Beta 1', finishedAt: at('17:00'), minutes: 5 }), T({ unit: 'Beta 2', finishedAt: at('17:05'), minutes: 5 }), T({ unit: 'Beta 3', finishedAt: at('17:12'), minutes: 5 }), // batch
  T({ unit: 'Gamma 1', title: 'Guest request: towels', dept: 'guest', status: 'open', scheduledDate: '2026-12-11' }), // guest open > 1 day
  T({ unit: 'Gamma 2', title: 'Restock', status: 'in progress', startedAt: at('05:00') }),                           // timer > 12 h
  T({ unit: 'Gamma 3', title: 'Fix lamp', createdBy: 'Ana Ruiz', finishedAt: at('13:00'), minutes: 20 }),            // self-created
  T({ unit: 'Delta 1', assignee: 'Bea Soto', finishedBy: 'Bea Soto', finishedAt: at('09:00'), minutes: 1 }),        // someone else's task
  T({ unit: 'Delta 2', title: 'Guest request', dept: 'guest', status: 'open', scheduledDate: day }),                  // guest, today: not yet a day
  T({ unit: 'Delta 3', title: 'deliver 3 pillows from laundry', finishedAt: at('07:50'), minutes: 1 }),             // a drop-off: not a quick close
]
const f = S.hygiene('Ana Ruiz', tasks, day, now, same)
const k = Object.fromEntries(f.map(x => [x.kind, x]))
ok(k.closedByOthers?.n === 1 && /Alpha 3/.test(k.closedByOthers.en), 'closed by someone else')
ok(k.quickClose?.n === 1 && /Alpha 2/.test(k.quickClose.en), 'quick close (Bea\'s not counted)')
ok(k.batch?.n === 3 && /Beta 1, Beta 2, Beta 3/.test(k.batch.en), 'batch of 3 in 15 min: ' + (k.batch || {}).en)
ok(k.guestOpen?.n === 1 && /Gamma 1/.test(k.guestOpen.en), 'guest open more than a day, not today\'s')
ok(k.timerLeft?.n === 1 && /Gamma 2/.test(k.timerLeft.en) && /timer left running/.test(k.timerLeft.en), 'open timer since 5 AM = timer left running (Hazel 12-14)')
ok(!k.longTimer, 'an open timer is not also "over 12 h"')
ok(S.hygiene('Ana Ruiz', [T({ unit: 'Z 1', status: 'finished', finishedAt: at('18:00'), minutes: 800 })], day, now, same).some(x => x.kind === 'longTimer'), 'a finished 13 h timer is still "over 12 h"')
ok(k.selfCreated?.n === 1 && /Gamma 3/.test(k.selfCreated.en), 'self-created')
ok(S.hygiene('Cora Vega', tasks, day, now, same).length === 0, 'nothing for someone with no tasks')
ok(S.hygiene('Ana Ruiz', [T({ unit: '<b>x', finishedAt: at('11:00'), minutes: 1 })], day, now, same)[0].en.includes('&lt;b&gt;x'), 'units escaped')
ok(!S.hygiene('Ana Ruiz', [T({ finishedAt: at('17:00') }), T({ finishedAt: at('17:20') }), T({ finishedAt: at('17:40') })], day, now, same).some(x => x.kind === 'batch'), 'spread closes are not a batch')

// overtime
const rows = [
  { name: 'Ana Ruiz', weekToDateHours: 30, projectedWeekHours: 41, overtimeRisk: true },
  { name: 'Bea Soto', weekToDateHours: 30, projectedWeekHours: 38.5, overtimeRisk: false },
  { name: 'Cora Vega', weekToDateHours: 20, projectedWeekHours: 32, overtimeRisk: false },
  { name: 'Dina Paz', weekToDateHours: 20, projectedWeekHours: 36, overtimeRisk: true },
]
ok(S.overtimeWatch(rows).map(r => r.name).join() === 'Ana Ruiz,Dina Paz', 'watch = ≥ 40 or risk, highest first')
const oc = S.overtimeClose(day, rows.map(r => ({ ...r, first: r.name.split(' ')[0] })))
ok(oc.length === 2 && oc[0].en.startsWith('🔴 Ana: overtime watch, 30.0 h so far this week, projected 41.0 h (limit 40)') && oc[1].en.startsWith('🟠 Bea'), 'close ≥ 38: ' + oc.map(x => x.en).join(' | '))
ok(oc.every(x => /^pp:ot:[a-z0-9]+:2026-12-13$/.test(x.key) && !/Ana|Bea/.test(x.log + x.key)), 'keys and log carry no name')

// email
const mail = S.staffEmail({ day,
  markets: [{ market: 'Miami', cleaners: ['🔴 Ana: 6.0 h clocked vs 1.8 h KPI (1 clean), +4.2 h. Why: 239 min clocked on no task', '🟢 Cora: 8.4 h clocked vs 8.0 h KPI (5 cleans), +0.4 h', '🟢 Dina: 9.4 h clocked vs 10.0 h KPI (6 cleans), −0.6 h'], staff: ['*Other staff (no KPI)*', 'Hugo (maintenance): 8.0 h clocked · 3 tasks (G 1 · R 1 · planned 1)', '_Breezeway time is under-logged for maintenance_'] },
    { market: 'Broward (with North)', cleaners: [], staff: [] }],
  noTask: [{ first: 'Leo', market: 'Miami', dept: 'housekeeping', minutes: 498, clockedH: 8.3 }, { first: 'Eli', market: 'Broward', dept: 'housekeeping', minutes: 360, clockedH: 6 }],
  overtime: [{ ...rows[0], first: 'Ana' }],
  checks: [{ first: 'Ana', flags: f }, { first: 'Cora', flags: [] }],
  unplaced: [{ first: 'Eva', dept: 'housekeeping', clockedH: 7.5, tasks: 4 }],
  notes: ['Work logged only in Slack is not checked yet.'] })
ok(mail.subject === 'Staff day report · Sun, Dec 13', 'subject: ' + mail.subject)
ok(/🟢 2 on or under KPI: Cora, Dina/.test(mail.text) && !/🟢 Cora: 8\.4/.test(mail.text), 'greens collapsed')
ok(/🔴 Ana: 6\.0 h clocked vs 1\.8 h KPI/.test(mail.text), 'red kept')
ok(/Housekeeping · Broward \(with North\)\n- No housekeeping hours recorded today\./.test(mail.text), 'empty market says so')
ok(/Clocked with no tasks\n- Leo \(housekeeping, Miami\): 8\.3 h clocked, no Breezeway tasks\n- Eli \(housekeeping, Broward\): 6\.0 h clocked, no Breezeway tasks\n\n/.test(mail.text), 'no-task = zero-task people, most hours first')
ok(/Maintenance, supervision and other · Miami\n- Hugo \(maintenance\)/.test(mail.text) && !/Other staff \(no KPI\)/.test(mail.text), 'staff section, no inner header')
ok(/Overtime watch\n- 🔴 Ana: 30\.0 h so far this week, projected 41\.0 h/.test(mail.text), 'overtime')
ok(/Task checks\n- Ana: closed by someone else: 1/.test(mail.text) && !/- Cora:/.test(mail.text.split('Task checks')[1]), 'checks, only flagged people')
ok(mail.html.includes('<i>Breezeway time is under-logged for maintenance</i>'), 'italic note in html')
ok(!/Ruiz|Soto/.test(mail.html + mail.text), 'first names only')
ok(/Market not set\n- Eva \(housekeeping\): 7\.5 h clocked · 4 tasks/.test(mail.text), 'market not set section')
ok(!/Market not set/.test(S.staffEmail({ day, markets: [], noTask: [], overtime: [], checks: [] }).text), 'no section when everyone is placed')
ok(S.inEmailSlot(1135) && S.inEmailSlot(1159) && !S.inEmailSlot(1160) && !S.inEmailSlot(1075), '6:55 PM slot')

// Hazel 12-14: timer left running and early clock-in
{ const D0 = Date.parse(`${day}T00:00:00-05:00`)
  const now2 = at('14:00')
  const two = [T({ id: 'a', unit: 'Omega 1', status: 'in progress', startedAt: at('11:30') }), T({ id: 'b', unit: 'Omega 2', status: 'in progress', startedAt: at('13:00') })]
  const tl = S.hygiene('Ana Ruiz', two, day, now2, same, { dayStartMs: D0 }).find(x => x.kind === 'timerLeft')
  ok(tl && tl.n === 1 && /Omega 1/.test(tl.en), 'older open timer while another started = left running')
  const y = S.hygiene('Ana Ruiz', [T({ unit: 'Omega 3', status: 'in progress', startedAt: at('13:30') - 86400000 })], day, now2, same, { dayStartMs: D0 })
  ok(y.some(x => x.kind === 'timerLeft'), 'from an earlier day = left running')
  ok(!S.hygiene('Ana Ruiz', [T({ unit: 'Omega 4', status: 'in progress', startedAt: at('12:30') })], day, now2, same, { dayStartMs: D0 }).some(x => x.kind === 'timerLeft'), 'a 90-min open timer is fine')
  const cleans = [T({ kind: 'clean', unit: 'P 1', startedAt: at('13:18'), finishedAt: at('14:30') }), T({ kind: 'clean', unit: 'P 2' })]
  const e = S.hygiene('Ana Ruiz', cleans, day, now, same, { clockInMs: at('09:00'), dayStartMs: D0 }).find(x => x.kind === 'earlyIn')
  ok(e && e.en === 'clocked in 2.0 h before the first clean could start (11 AM), first task started 1:18 PM', 'early clock-in line: ' + (e || {}).en)
  ok(!S.hygiene('Ana Ruiz', cleans, day, now, same, { clockInMs: at('10:30'), dayStartMs: D0 }).some(x => x.kind === 'earlyIn'), '30 min early is fine')
  ok(!S.hygiene('Ana Ruiz', [...cleans, T({ kind: 'maintenance', unit: 'P 3' })], day, now, same, { clockInMs: at('09:00'), dayStartMs: D0 }).some(x => x.kind === 'earlyIn'), 'a mixed day is not flagged')
  ok(!S.hygiene('Ana Ruiz', cleans, day, now, same).some(x => x.kind === 'earlyIn'), 'no clock-in known → no flag') }

console.log(`staff day: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
