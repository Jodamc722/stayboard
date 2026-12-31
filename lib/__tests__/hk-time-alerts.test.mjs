// node --experimental-strip-types lib/__tests__/hk-time-alerts.test.mjs — housekeeping time alerts (Nico's spec). Fake names only.
const R = await import('../hk-time-alerts-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const DAY0 = Date.parse('2026-12-30T05:00:00Z')            // midnight ET
const et = (h, m = 0) => DAY0 + (h * 60 + m) * 60000
const iso = ms => new Date(ms).toISOString()
const task = (o = {}) => ({ id: 't' + Math.random().toString(36).slice(2), kind: 'clean', unit: 'Alpha 402', started_at: null, finished_at: null, ...o })
const person = (o = {}) => ({ name: 'Rita Fakename', market: 'Miami', clockIn: iso(et(8, 30)), open: true, tasks: [], ...o })
const J = 'U0JONJON01', M = 'U0MIAMI001', B = 'U0BROW0001'

// ---- settings and recipients
ok('missing row = off', R.readHta(null, J).mode === 'off')
ok('junk mode = off', R.readHta({ mode: 'on' }, J).mode === 'off')
const cal = R.readHta({ mode: 'calibration', jon: J, miami: M, broward: B }, J)
ok('calibration never resolves to a manager (Miami)', R.recipientFor(cal, 'Miami') === J)
ok('calibration never resolves to a manager (Broward/North/none)', ['Broward', 'North', null, 'Garden'].every(m => R.recipientFor(cal, m) === J))
const live = R.readHta({ mode: 'live', jon: J, miami: M, broward: B }, J)
ok('live: Miami → miami, Broward and North → broward', R.recipientFor(live, 'Miami') === M && R.recipientFor(live, 'Broward') === B && R.recipientFor(live, 'North') === B)
ok('live: unknown market → nobody', R.recipientFor(live, 'Garden') === null)
ok('off → nobody', R.recipientFor(R.readHta({ mode: 'off', jon: J, miami: M }, J), 'Miami') === null)
ok('non-Slack ids refused', R.readHta({ mode: 'live', miami: '#channel' }, J).miami === null)
ok('calibration carries the test line', R.bodyOf(cal, 'Mara', { en: 'a', es: 'b' }).startsWith('Test. Would go to Mara.\n'))
ok('live has no test line', R.bodyOf(live, 'Mara', { en: 'a', es: 'b' }) === 'a\n\nb')
ok('replaces the others only when on', R.replacesOthers(cal) && R.replacesOthers(live) && !R.replacesOthers({ mode: 'off' }))

// ---- rule 1: the worked example (finished 408 at 1:33 PM, 402 not started: fires after 2:33 PM)
const t408 = task({ unit: 'Alpha 408', started_at: iso(et(12, 30)), finished_at: iso(et(13, 33)) })
const t402 = task({ unit: 'Alpha 402' })
const p1 = person({ tasks: [t408, t402] })
const o = { dayStartMs: DAY0, vacancy: {} }
ok('example: silent at 2:30 PM', !R.notStarted(p1, et(14, 30), o).fire)
const x1 = R.notStarted(p1, et(14, 34), o)
ok('example: fires at 2:34 PM', x1.fire, x1.reason)
ok('example: names the next and the last unit', x1.nextUnit === 'Alpha 402' && x1.lastUnit === 'Alpha 408')
const tx = R.notStartedText('Mara', p1.name, x1, p1.clockIn)
ok('text EN', tx.en === "Hi Mara, Rita finished Alpha 408 at 1:33 PM, and Alpha 402 doesn't show as started yet. It may just be the timer. Could you check in?", tx.en)
ok('text ES "a la 1:33 PM"', tx.es.includes('terminó Alpha 408 a la 1:33 PM y Alpha 402 todavía no aparece como empezada'), tx.es)
ok('inputs logged', x1.inputs.clean === 'Alpha 402' && x1.inputs.minutes >= 60 && !!x1.inputs.lastActivity)
// Running task: silent.
ok('a running task: silent', !R.notStarted(person({ tasks: [task({ started_at: iso(et(13, 0)) }), t402] }), et(15, 0), o).fire)
// A non-clean timer left running 5 h: not activity, and not "running".
const stale = task({ kind: 'other', unit: 'Laundry', started_at: iso(et(9, 0)) })
const xs = R.notStarted(person({ tasks: [stale, t402] }), et(14, 30), o)
ok('a timer left running (non-clean over 4 h) is not activity', xs.fire && R.leftRunning(stale, et(14, 30), DAY0), xs.reason)
const carried = task({ kind: 'clean', unit: 'Alpha 300', started_at: iso(DAY0 - 3600000) })
ok('a timer carried from yesterday counts as left running', R.leftRunning(carried, et(12, 0), DAY0))
// Late checkout / guest still in: silent.
ok('guest not out: silent', R.notStarted(p1, et(15, 0), { dayStartMs: DAY0, vacancy: { [t402.id]: 'guest' } }).reason === 'guest not out yet')
// Unknown reservation at 10:30 AM: silent (clock starts at 11 AM).
const p2 = person({ clockIn: iso(et(8, 0)), tasks: [task({ unit: 'Alpha 510' })] })
ok('unknown reservation at 10:30 AM: silent', !R.notStarted(p2, et(10, 30), o).fire)
ok('unknown reservation: fires at 12:00 PM (60 min after 11)', R.notStarted(p2, et(12, 0), o).fire)
// Known vacant: clock from clock-in.
const tv = task({ unit: 'Alpha 511' })
const p3 = person({ clockIn: iso(et(9, 0)), tasks: [tv] })
ok('known vacant: clock from clock-in (fires 10:00 AM)', R.notStarted(p3, et(10, 1), { dayStartMs: DAY0, vacancy: { [tv.id]: 'vacant' } }).fire)
const tc = R.notStartedText('Mara', p3.name, R.notStarted(p3, et(10, 1), { dayStartMs: DAY0, vacancy: { [tv.id]: 'vacant' } }), p3.clockIn)
ok('no clean finished yet: clock-in wording', tc.en.includes('Rita clocked in at 9:00 AM, and Alpha 511') && tc.es.includes('marcó entrada a las 9:00 AM'), tc.en + ' | ' + tc.es)
ok('clocked out: silent', !R.notStarted({ ...p1, open: false }, et(15, 0), o).fire)
ok('works off Breezeway: silent', !R.notStarted({ ...p1, outside: true }, et(15, 0), o).fire)
ok('no clean waiting: silent', !R.notStarted(person({ tasks: [t408] }), et(15, 0), o).fire)
ok('once per person per day: one key', R.notStartedKey('Rita Fakename') === R.notStartedKey('rita  fakename'))
// Window and cap.
ok('nothing before 9 AM or after 4 PM', !R.inWindow(8 * 60 + 59) && R.inWindow(9 * 60) && R.inWindow(16 * 60) && !R.inWindow(16 * 60 + 1))
ok('cap: fourth message suppressed', R.underCap(2) && !R.underCap(3))
ok('hours slot = 1:00-1:14 PM only', R.hoursSlot(13 * 60) && R.hoursSlot(13 * 60 + 14) && !R.hoursSlot(13 * 60 + 15) && !R.hoursSlot(12 * 60 + 59))

// ---- rule 2: hours
const c = (o = {}) => ({ id: 'c' + Math.random().toString(36).slice(2), unit: 'Beta 101', min: 90, share: 1, done: false, ...o })
const cl = [c({ done: true }), c({ id: 'run' }), c(), c()]                  // 4 x 90 = 6 h allotted
const h1 = R.hoursCheck({ name: 'Rita Fakename', clockedMin: 360, cleans: cl, runningMin: { run: 30 }, laundry: true })
ok('hours: over = clocked + left - allotted', h1.fire && Math.round(h1.row.over) === 360 + 60 + 90 + 90 - 360, JSON.stringify(h1.inputs))
ok('hours: counts', h1.row.done === 1 && h1.row.running === 1 && h1.row.left === 2)
ok('hours: under 2 h → silent', !R.hoursCheck({ name: 'x', clockedMin: 200, cleans: cl, runningMin: { run: 30 }, laundry: false }).fire)
ok('hours: basis is Eric\'s minutes as they are, split evenly', R.allottedOf(c({ min: 120, share: 0.5 })) === 60)
ok('hours: a clean with no Eric time → left out', !R.hoursCheck({ name: 'x', clockedMin: 600, cleans: [...cl, c({ min: null })], runningMin: {}, laundry: false }).fire)
ok('hours: an estimated (sides added) time → left out', !R.hoursCheck({ name: 'x', clockedMin: 600, cleans: [...cl, c({ est: true })], runningMin: {}, laundry: false }).fire)
ok('hours: unsplit shared clean → left out', !R.hoursCheck({ name: 'x', clockedMin: 600, cleans: [...cl, c({ share: 0 })], runningMin: {}, laundry: false }).fire)
ok('hours: possible duplicate → left out', !R.hoursCheck({ name: 'x', clockedMin: 600, cleans: cl, runningMin: {}, laundry: false, dupIds: ['d1'] }).fire)
ok('hours: no Homebase hours → left out', !R.hoursCheck({ name: 'x', clockedMin: null, cleans: cl, runningMin: {}, laundry: false }).fire)
const rows = [1, 5, 3, 4].map(k => ({ ...h1.row, name: 'P' + k, over: k * 100 }))
ok('hours: max 3, largest first', R.topRows(rows).map(r => r.name).join() === 'P5,P4,P3')
const ht = R.hoursText('Mara', [h1.row, { ...h1.row, name: 'Dina Fakename', clockedMin: 285, allottedMin: 180, n: 2, done: 0, running: 1, left: 1, laundry: false }])
ok('hours text EN', ht.en.split('\n')[0] === 'Hi Mara, two people may need a hand this afternoon.' && ht.en.includes('Rita: 6 h on the clock, and 6 h is the time for all 4 cleans. 1 done, 1 in progress, 2 to go. Laundry was part of the morning.') && ht.en.includes('Dina: 4 h 45 m on the clock, and 3 h is the time for both cleans. 1 in progress, 1 to go.') && ht.en.endsWith('Timers can be off. Could you check in and see if they need anything?'), ht.en)
ok('hours text ES', ht.es.includes('Hola Mara, dos personas pueden necesitar apoyo esta tarde.') && ht.es.includes('Rita: 6 h en el reloj, y 6 h es el tiempo para sus 4 limpiezas. 1 lista, 1 en curso, 2 pendientes. Parte de la mañana fue lavandería.') && ht.es.includes('Los cronómetros pueden fallar. ¿Puedes preguntarles si necesitan algo?'), ht.es)
// Never: pay, rankings, "move", "isn't working", "over".
const all = [tx.en, tx.es, tc.en, ht.en, ht.es].join(' ')
ok('no blame or pay words', !/\$|pay|rank|move|not working|isn't working|over hours|late\b/i.test(all))

// ---- follow-ups (Nico 12-30, Vic 12-30)
const tLate = task({ unit: 'Alpha 610' })
const pL = person({ clockIn: iso(et(8, 0)), tasks: [tLate] })
ok('late checkout 13:30: silent at 2:00 PM', !R.notStarted(pL, et(14, 0), { dayStartMs: DAY0, vacancy: {}, departMin: { [tLate.id]: R.hhmm('13:30') } }).fire)
ok('late checkout 13:30: fires at 2:31 PM', R.notStarted(pL, et(14, 31), { dayStartMs: DAY0, vacancy: {}, departMin: { [tLate.id]: R.hhmm('13:30') } }).fire)
ok('planned departure 10:00 → still 11 AM', R.notStarted(pL, et(12, 1), { dayStartMs: DAY0, vacancy: {}, departMin: { [tLate.id]: R.hhmm('10:00') } }).fire && !R.notStarted(pL, et(11, 59), { dayStartMs: DAY0, vacancy: {}, departMin: { [tLate.id]: R.hhmm('10:00') } }).fire)
ok('hhmm parses and refuses junk', R.hhmm('13:30') === 810 && R.hhmm('') === null && R.hhmm('late') === null && R.hhmm(null) === null)
ok('held key keeps the reason kind, not the minutes', R.heldKey('not_started', 'ns:a', 'only 5 min') === R.heldKey('not_started', 'ns:a', 'only 42 min') && R.heldKey('not_started', 'ns:a', 'only 5 min') !== R.heldKey('not_started', 'ns:a', 'guest not out yet'))
const dn = R.displayNames(['Ana Fakeone', 'Ana Faketwo', 'Rita Fakename'])
ok('shared first names get a last initial', dn['Ana Fakeone'] === 'Ana F.' && dn['Rita Fakename'] === 'Rita')
ok('display name used in the text', R.notStartedText('Mara', 'Ana Fakeone', x1, null, 'Ana F.').en.includes('Ana F. finished') && R.hoursText('Mara', [{ ...h1.row, display: 'Ana F.' }]).en.includes('Ana F.: 6 h'))
ok('live: head listed and on → allowed', R.headAllowed('Boss@Example.test', { on: true, heads: ['boss@example.test'] }))
ok('live: not listed → held', !R.headAllowed('other@example.test', { on: true, heads: ['boss@example.test'] }))
ok('live: heads off or missing → held', !R.headAllowed('boss@example.test', { on: false, heads: ['boss@example.test'] }) && !R.headAllowed('boss@example.test', null) && !R.headAllowed(null, { on: true, heads: [''] }))

ok('hours: no departure cleans is checked before Homebase (no noise)', R.hoursCheck({ name: 'x', clockedMin: null, cleans: [], runningMin: {}, laundry: false }).reason === 'no departure cleans')

// ---- matched by first name only (Vic, PR 692)
ok('fuzzy: exact match always sends', R.fuzzyAction('live', false) === 'send' && R.fuzzyAction('calibration', false) === 'send')
ok('fuzzy: calibration labels it for Jon', R.fuzzyAction('calibration', true) === 'label')
ok('fuzzy: live holds it', R.fuzzyAction('live', true) === 'hold' && R.FUZZY_REASON === 'matched by first name only')
const fzt = R.withFuzzyNote({ en: 'Hi.', es: 'Hola.' }, ['Rita Fakename'])
ok('fuzzy: label in both languages, first name only', fzt.en.endsWith('Matched by first name: Rita. Check before acting.') && fzt.es.endsWith('Coincidencia solo por nombre: Rita. Verificar antes de actuar.') && !fzt.en.includes('Fakename'), fzt.en)
ok('fuzzy: no names = text unchanged', R.withFuzzyNote({ en: 'Hi.', es: 'Hola.' }, []).en === 'Hi.')

// ---- text fixes (Nico 12-30)
ok('lowercase Breezeway names are capitalized', R.first('yessica fakename') === 'Yessica' && R.displayNames(['yessica fakename'])['yessica fakename'] === 'Yessica' && R.first('ana-maria x') === 'Ana-Maria')
const one = R.hoursText('Mara', [{ ...h1.row, name: 'yessica fakename', n: 1, done: 0, running: 1, left: 0 }])
ok('one clean: "su limpieza", not "sus 1"', one.es.includes('es el tiempo para su limpieza.') && !one.es.includes('sus 1') && one.en.includes('Yessica:'), one.es)

// ---- Hazel 12-31 (1): taps under 2 min don't reset the idle clock; finishing a clean always counts
{
  const tw = task({ kind: 'other', unit: 'Alpha Garage', started_at: iso(et(10, 30)), finished_at: iso(et(10, 30) + 1000) })
  const tc = task({ kind: 'other', unit: 'Alpha Common', started_at: iso(et(10, 30, )), finished_at: iso(et(10, 30) + 1000) })
  const t409 = task({ unit: 'Alpha 409' })
  const pt = person({ tasks: [tw, tc, t409] })
  const xt = R.notStarted(pt, et(13, 4), o)
  ok('taps: fires, clock from 11 AM not 10:30 taps', xt.fire && xt.inputs.lastActivity === null && xt.inputs.minutes === 124, JSON.stringify(xt.inputs))
  ok('taps: isTap true for a 1-second non-clean task', R.isTap(tw) && !R.isTap(t409))
  const real = task({ kind: 'other', unit: 'Alpha Common', started_at: iso(et(12, 0)), finished_at: iso(et(12, 30)) })
  const xr = R.notStarted(person({ tasks: [real, t409] }), et(13, 4), o)
  ok('taps: a 30-minute task still resets the clock', !xr.fire && /only/.test(xr.reason), xr.reason)
  const quickClean = task({ unit: 'Alpha 408', started_at: iso(et(12, 30)), finished_at: iso(et(12, 30) + 30000) })
  ok('taps: a clean finished with a short timer still counts', !R.isTap(quickClean) && !R.notStarted(person({ tasks: [quickClean, t409] }), et(13, 4), o).fire)
}
// ---- Hazel 12-31 (2): no double alert when the 3-hour arrival alert reached the same person for the same clean
{
  const key = 'late_cleans:miami:housekeeping:2026-12-31:0c41acf6:Alpha 409|Beta 2201'
  ok('arrival key: units parsed when the day matches', JSON.stringify(R.arrivalUnits(key, '2026-12-31')) === JSON.stringify(['Alpha 409', 'Beta 2201']))
  ok('arrival key: other day = none', R.arrivalUnits(key, '2026-12-30') === null)
  ok('arrival key: not a late_cleans key = none', R.arrivalUnits('hk_time_alerts:2026-12-31:x', '2026-12-31') === null)
  const posts = [{ units: ['17 West 409', 'Gamma 1705 2'], to: [J] }]
  ok('covered: same clean, same recipient', R.coveredByArrival('17WEST 409', J, posts))
  ok('covered: unit spellings match', R.coveredByArrival('Gamma 1705/2', J, posts))
  ok('not covered: other recipient (manager gets neither otherwise)', !R.coveredByArrival('17WEST 409', M, posts))
  ok('not covered: other clean', !R.coveredByArrival('17WEST 410', J, posts))
  ok('not covered: no posts', !R.coveredByArrival('17WEST 409', J, []))
  ok('arrival match: lists who it reached', JSON.stringify(R.arrivalMatch('17WEST 409', posts)) === JSON.stringify({ tagged: [J] }))
  ok('arrival match: none named it = null', R.arrivalMatch('17WEST 410', posts) === null)
  ok('covered reason text', R.COVERED_REASON === 'covered by arrival alert')
}
console.log(`hk-time-alerts: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
