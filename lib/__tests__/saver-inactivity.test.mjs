// node lib/__tests__/saver-inactivity.test.mjs — inactivity flags (screensaver v2 PR B2). Fake names only.
const R = await import('../saver-inactivity-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const T = Date.parse('2026-12-14T16:00:00Z')   // 11:00 AM ET
const ago = m => new Date(T - m * 60000).toISOString()
const task = (o = {}) => ({ id: 't' + Math.random(), kind: 'clean', size: '1', unit: 'Alpha 502', name: 'Departure Clean', started_at: null, finished_at: null, ...o })
const med = R.mediansOf(Array.from({ length: 9 }, (_, i) => ({ kind: 'clean', size: '1', minutes: 50 + i * 5 })))
const medO = R.mediansOf(Array.from({ length: 5 }, () => ({ kind: 'other', size: '1', minutes: 25 })))

ok('settings: missing row = live (Jon: live on merge)', R.settingsFrom(null, null, 'U04AAAAAAA').mode === 'live')
ok('settings: calibration', R.settingsFrom({ mode: 'calibration' }, null, 'U04AAAAAAA').mode === 'calibration')
ok('defaults (Hazel 12-12)', R.DEFAULT_THRESHOLDS.idleMin === 90 && R.DEFAULT_THRESHOLDS.idleGraceMin === 45 && R.DEFAULT_THRESHOLDS.longMinClean === 60 && R.DEFAULT_THRESHOLDS.medianMinMin === 20)
ok('settings: explicit off', R.settingsFrom({ mode: 'off' }, null, 'U04AAAAAAA').mode === 'off')
const S = R.settingsFrom({ miami: 'U0MIAMI001' }, { broward: 'U0BROW0001', jon: 'U0JONJON01' }, 'U04AAAAAAA')
ok('settings: recipients fall back to HK KPI', S.miami === 'U0MIAMI001' && S.broward === 'U0BROW0001' && S.jon === 'U0JONJON01')
ok('settings: junk ids refused', R.settingsFrom({ miami: '#channel', jon: 'nope' }, null, 'U04AAAAAAA').miami === null && R.settingsFrom({ jon: 'nope' }, null, 'U04AAAAAAA').jon === 'U04AAAAAAA')
ok('settings: thresholds tuned, junk ignored', R.settingsFrom({ thresholds: { idleMin: 75, longX: 'x', endH: -1 } }, null, 'U04AAAAAAA').thresholds.idleMin === 75 && R.settingsFrom({ thresholds: { longX: 'x' } }, null, 'U04AAAAAAA').thresholds.longX === 2)
ok('recipients: Miami → Jon + Miami sup', R.recipientsFor(S, 'Miami').join() === 'U0JONJON01,U0MIAMI001')
ok('recipients: North rides with Broward', R.recipientsFor(S, 'North').join() === 'U0JONJON01,U0BROW0001')
ok('recipients: calibration → Jon only', R.recipientsFor({ ...S, mode: 'calibration' }, 'Miami').join() === 'U0JONJON01')
ok('recipients: unplaced/Garden → Jon only', R.recipientsFor(S, null).join() === 'U0JONJON01' && R.recipientsFor(S, 'Garden').join() === 'U0JONJON01')
ok('hours 9-6 ET', R.inHours(9 * 60, R.DEFAULT_THRESHOLDS) && !R.inHours(18 * 60, R.DEFAULT_THRESHOLDS) && !R.inHours(8 * 60 + 59, R.DEFAULT_THRESHOLDS))

const idle = R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: true, shiftStart: ago(150), tasks: [task({ started_at: ago(140), finished_at: ago(100) }), task()] }, T, med)
ok('idle after 90 min', idle.length === 1 && idle[0].kind === 'idle' && idle[0].minutes === 100 && idle[0].send && idle[0].person === 'alpha bravo')
ok('idle line: check in on, since, first name, market', idle[0].line === 'Check in on Alpha (Miami): no task activity since 9:20 AM (1h 40m), clocked in at 8:30 AM. Today: 1 of 2 done.', idle[0].line)
ok('idle under 90 min → nothing', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: true, shiftStart: null, tasks: [task({ started_at: ago(140), finished_at: ago(85) }), task()] }, T, med).length === 0)
ok('idle grace after clock-in', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: true, shiftStart: null, tasks: [task()] }, T, med, { ...R.DEFAULT_THRESHOLDS, idleMin: 30, idleGraceMin: 200 }).length === 0)
ok('no blame words', !/late|lazy|slow|idle|inactive|fail|should/i.test(idle[0].line))
ok('old 60-min case → nothing', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: true, shiftStart: null, tasks: [task({ started_at: ago(70), finished_at: ago(50) }), task()] }, T, med).length === 0)
ok('not clocked in → never idle', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: false, shiftStart: null, tasks: [task()] }, T, med).length === 0)
ok('all done → not idle', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(300), open: true, shiftStart: null, tasks: [task({ started_at: ago(250), finished_at: ago(200) })] }, T, med).length === 0)
ok('no tasks today → nothing', R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(300), open: true, shiftStart: null, tasks: [] }, T, med).length === 0)
ok('episode key changes with new activity', idle[0].key !== R.flagsFor({ name: 'Alpha Bravo', market: 'Miami', clockIn: ago(150), open: true, shiftStart: null, tasks: [task({ started_at: ago(140), finished_at: ago(95) }), task()] }, T, med)[0].key)

ok('median per kind+size', med['clean|1'] === 70 && med['clean|*'] === 70)
ok('median skips timer junk under 20 min', R.mediansOf([5, 8, 9, 60, 70, 80, 90, 100].map(minutes => ({ kind: 'clean', size: '2', minutes })))['clean|2'] === 80)
ok('thin bucket → no median', R.mediansOf([{ kind: 'clean', size: '3', minutes: 80 }])['clean|3'] === undefined)
ok('usual falls back to kind', R.usualMinutes(med, 'clean', '4') === 70 && R.usualMinutes(med, 'inspection', '1') === null)
const long = R.flagsFor({ name: 'Charlie Delta', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ id: 'x1', started_at: ago(150) })] }, T, med)
ok('long task at 2x usual', long.length === 1 && long[0].kind === 'long' && long[0].usual === 70 && long[0].key.endsWith('|x1'))
ok('long line', long[0].line === 'Check in on Charlie (Broward): on Departure Clean at Alpha 502 since 8:30 AM (2h 30m, usually about 1h 10m). Today: 0 of 1 done.', long[0].line)
ok('clean floor 60 min', R.flagsFor({ name: 'Charlie Delta', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ started_at: ago(55) })] }, T, R.mediansOf(Array.from({ length: 5 }, () => ({ kind: 'clean', size: '1', minutes: 25 })))).length === 0)
ok('other kinds floor 45 min', R.flagsFor({ name: 'Charlie Delta', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ kind: 'other', started_at: ago(50) })] }, T, medO).length === 1)
ok('under 2x → nothing', R.flagsFor({ name: 'Charlie Delta', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ started_at: ago(120) })] }, T, med).length === 0)
ok('no median → no long flag', R.flagsFor({ name: 'Charlie Delta', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ kind: 'inspection', started_at: ago(300) })] }, T, med).length === 0)

const nc = R.flagsFor({ name: 'Echo Foxtrot', market: 'Miami', clockIn: null, open: false, shiftStart: ago(25), tasks: [task(), task()] }, T, med)
ok('no clock-in 20+ min after shift: board only', nc.length === 1 && nc[0].kind === 'noclock' && nc[0].send === false && /2 tasks waiting/.test(nc[0].line))
ok('no clock-in under 20 min → nothing', R.flagsFor({ name: 'Echo Foxtrot', market: 'Miami', clockIn: null, open: false, shiftStart: ago(10), tasks: [task()] }, T, med).length === 0)
ok('toSend skips board-only and logged', R.toSend([...idle, ...nc, ...long], new Set([long[0].key])).map(f => f.kind).join() === 'idle')
ok('claim key = person per day', R.claimKey(idle[0]) === 'person|alpha bravo')
ok('one DM per person per day', R.toSend([...idle, ...idle.map(f => ({ ...f, key: f.key + 'b', minutes: 200 }))], new Set()).length === 1 && R.toSend(idle, new Set(['person|alpha bravo'])).length === 0)

const roll = R.crewRollup([
  { name: 'A', market: 'Miami', tasks: [task({ started_at: ago(10) })] }, { name: 'B', market: 'Miami', tasks: [task({ started_at: ago(200), finished_at: ago(100) })] },
  { name: 'C', market: 'Broward', tasks: [task({ started_at: ago(50), finished_at: ago(20) })] }, { name: 'D', market: null, tasks: [task()] },
], T)
ok('crew roll-up', JSON.stringify(roll) === JSON.stringify([{ market: 'Broward', active: 1, total: 1 }, { market: 'Miami', active: 1, total: 2 }]), JSON.stringify(roll))
ok('dur', R.dur(45) === '45m' && R.dur(60) === '1h' && R.dur(100) === '1h 40m')

// Stale tasks (2026-12-13): a task open over 8 h is left out, not flagged as running long
const staleP = { name: 'Charlie Delta', market: 'Broward', clockIn: ago(300), open: true, shiftStart: null, tasks: [task({ kind: 'clean', started_at: ago(24 * 60) })] }
ok('a task open 24 h is not "running long"', R.flagsFor(staleP, T, med).filter(f => f.kind === 'long').length === 0)
ok('a task open 9 h is stale too', R.flagsFor({ ...staleP, tasks: [task({ started_at: ago(9 * 60) })] }, T, med).filter(f => f.kind === 'long').length === 0)
const fresh2 = R.flagsFor({ ...staleP, tasks: [task({ started_at: ago(3 * 60) })] }, T, med).filter(f => f.kind === 'long')
ok('a task open 3 h still flags when it is long', fresh2.length === 1)
ok('a task open 5 h is left running now (Hazel 12-14: 4 h)', R.flagsFor({ ...staleP, tasks: [task({ started_at: ago(5 * 60) })] }, T, med).filter(f => f.kind === 'long').length === 0)
ok('a stale task does not hide an idle stretch', R.flagsFor({ ...staleP, tasks: [task({ started_at: ago(24 * 60) }), task()] }, T, med).some(f => f.kind === 'idle'))

// Hazel's calibration (12-14). T = 11:00 AM ET, day start = ET midnight.
{ const D0 = Date.parse('2026-12-14T05:00:00Z')
  const sup = { name: 'Gina Lopez', market: 'Broward', clockIn: ago(240), open: true, shiftStart: null, outside: true, tasks: [task({ kind: 'other', started_at: ago(200) }), task({ kind: 'other' })] }
  ok('supervisors outside Breezeway are never flagged', R.flagsFor(sup, T + 5 * 3600000, medO, R.DEFAULT_THRESHOLDS, D0).length === 0)
  ok('the same person not outside would be', R.flagsFor({ ...sup, outside: false }, T + 5 * 3600000, medO, R.DEFAULT_THRESHOLDS, D0).length > 0)
  // timer carried over from yesterday: left running, not "long", and it does not hide idle time
  const carried = { name: 'Hana Ito', market: 'Miami', clockIn: ago(150), open: true, shiftStart: null, tasks: [task({ started_at: new Date(D0 - 3600000).toISOString() }), task({})] }
  ok('a timer from an earlier day is left running', R.leftRunning(carried, T, D0).length === 1)
  ok('…and never a "long" check-in', R.flagsFor(carried, T, med, R.DEFAULT_THRESHOLDS, D0).filter(f => f.kind === 'long').length === 0)
  // another task started since: the older open timer is left running
  const two = { name: 'Ivo Mar', market: 'Broward', clockIn: ago(200), open: true, shiftStart: null, tasks: [task({ kind: 'other', id: 'old', started_at: ago(180) }), task({ kind: 'other', id: 'new', started_at: ago(20) })] }
  ok('a timer left open while another task started is left running', R.leftRunning(two, T, D0).map(x => x.id).join() === 'old')
  ok('…no "long" flag for it', R.flagsFor(two, T, medO, R.DEFAULT_THRESHOLDS, D0).filter(f => f.kind === 'long').length === 0)
  // cleans-only day: clocked in at 9:00, nothing yet at 12:00 → idle counts from 11, so 60 min, no flag
  const early = { name: 'Jo Paz', market: 'Miami', clockIn: new Date(D0 + 9 * 3600000).toISOString(), open: true, shiftStart: null, tasks: [task({}), task({})] }
  ok('cleans-only day: idle clock starts at 11 AM', R.flagsFor(early, D0 + 12 * 3600000, med, R.DEFAULT_THRESHOLDS, D0).filter(f => f.kind === 'idle').length === 0)
  ok('…and flags at 1 PM (2 h after 11)', R.flagsFor(early, D0 + 13 * 3600000, med, R.DEFAULT_THRESHOLDS, D0).filter(f => f.kind === 'idle').length === 1)
  ok('…the line says since 11 AM', /since 11:00 AM/.test((R.flagsFor(early, D0 + 13 * 3600000, med, R.DEFAULT_THRESHOLDS, D0)[0] || {}).line || ''))
  ok('a mixed day keeps the clock-in start', R.flagsFor({ ...early, tasks: [task({}), task({ kind: 'maintenance' })] }, D0 + 12 * 3600000, med, R.DEFAULT_THRESHOLDS, D0).filter(f => f.kind === 'idle').length === 1)
  ok('defaults: 4 h stale, 11 AM clean start', R.DEFAULT_THRESHOLDS.staleMin === 240 && R.DEFAULT_THRESHOLDS.cleanStartH === 11) }

console.log('saver-inactivity: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
