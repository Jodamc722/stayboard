// Cleans on canceled or changed bookings (lib/clean-fix-rules; Jon, 2026-12-23). Units, guests and ids are made up.
const R = await import('../clean-fix-rules.ts')
const { sameGuest } = await import('../same-guest.ts')
let pass = 0, fail = 0
const eq = (a, b, m) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.error('FAIL', m, '\n  got ', JSON.stringify(a), '\n  want', JSON.stringify(b)) } }
const T = '2026-12-23'
const c = (id, date, res, o = {}) => ({ id, listingId: 'u', homeId: 1, date, name: 'Departure Clean Checklist', status: 'created', reservationId: res, auto: true, cleaners: [], started: false, finished: false, hasNote: false, ...o })
const s = (id, checkIn, checkOut, o = {}) => ({ id, listingId: 'u', checkIn, checkOut, live: true, guestId: 'g-' + id, name: 'Guest ' + id + ' Lee', phone: null, canceledDay: null, ...o })
const dead = (id, a, b, day, o = {}) => s(id, a, b, { live: false, canceledDay: day, ...o })
const plan = (cleans, stays, log = [], today = T) => { const p = R.planCleanFixes(cleans, stays, today, log, sameGuest); return { a: p.actions.map(x => [x.kind, x.taskId, x.from, x.to, x.why, x.keepTaskId]), f: p.flags.map(x => [x.why, x.taskId]) } }
const nothing = { a: [], f: [] }

// The day is right.
eq(plan([c('1', '2026-12-27', 'a')], [s('a', '2026-12-20', '2026-12-27')]), nothing, 'the booking leaves that day')
eq(plan([c('1', '2026-12-27', 'x')], [dead('x', '2026-12-22', '2026-12-27', '2026-12-20'), s('a', '2026-12-22', '2026-12-27')]), nothing, 'linked to a canceled booking, but somebody leaves that day: keep it')
// 17 West on Dec 23: a canceled booking's clean on a day the next guest is in the unit.
eq(plan([c('1', T, 'x', { cleaners: ['Ana'] }), c('2', '2026-12-27', 'a')], [dead('x', '2026-12-20', T, '2026-12-18'), s('a', '2026-12-21', '2026-12-27')]).a, [['remove', '1', T, '2026-12-27', 'canceled', '2']], 'guest in the unit, their checkout has a clean: the stray goes')
eq(plan([c('1', T, 'x')], [dead('x', '2026-12-20', T, '2026-12-18'), s('a', '2026-12-21', '2026-12-27')]).a, [['move', '1', T, '2026-12-27', 'canceled', null]], 'guest in the unit, no clean yet: it moves to their checkout')
eq(plan([c('1', '2026-12-26', 'x')], [dead('x', '2026-12-24', '2026-12-26', T), s('a', '2026-12-28', '2027-01-02')]).a, [['move', '1', '2026-12-26', '2027-01-02', 'canceled', null]], 'canceled before arrival, unit empty: next checkout')
eq(plan([c('1', '2026-12-26', 'x')], [dead('x', '2026-12-24', '2026-12-26', T)]).f, [['no_checkout', '1']], 'canceled, nobody coming: ask')
eq(plan([c('1', '2026-12-26', 'x'), c('2', '2026-12-28', 'y')], [dead('x', '2026-12-24', '2026-12-26', T), dead('y', '2026-12-26', '2026-12-28', T), s('a', '2026-12-28', '2027-01-02')]).a,
  [['move', '1', '2026-12-26', '2027-01-02', 'canceled', null], ['remove', '2', '2026-12-28', '2027-01-02', 'canceled', '1']], 'two strays for one checkout: one moves, one goes')
// Canceled during the stay.
eq(plan([c('1', '2026-12-27', 'x')], [dead('x', '2026-12-20', '2026-12-27', '2026-12-22'), s('a', '2026-12-28', '2027-01-02')]), { a: [], f: [['maybe_dirty', '1']] }, 'the guest was there and no clean since: ask, never move')
eq(plan([c('1', '2026-12-27', 'x')], [dead('x', '2026-12-20', '2026-12-27', null), s('a', '2026-12-28', '2027-01-02')]).f, [['maybe_dirty', '1']], 'cancel day unknown reads as during the stay')
eq(plan([c('1', '2026-12-27', 'x'), c('0', '2026-12-22', null, { auto: false, finished: true, started: true })], [dead('x', '2026-12-20', '2026-12-27', '2026-12-22'), s('a', '2026-12-28', '2027-01-02')]).a, [['move', '1', '2026-12-27', '2027-01-02', 'canceled', null]], 'cleaned since: it can move')
// Extended, moved, shortened.
eq(plan([c('1', '2026-12-24', 'a')], [s('a', '2026-12-20', '2026-12-28')]).a, [['move', '1', '2026-12-24', '2026-12-28', 'dates_changed', null]], 'extended')
eq(plan([c('1', '2026-12-24', 'a')], [s('a', '2027-01-03', '2027-01-07')]).a, [['move', '1', '2026-12-24', '2027-01-07', 'dates_changed', null]], 'booking moved to later dates')
eq(plan([c('1', '2026-12-28', 'a')], [s('a', '2026-12-20', '2026-12-25'), s('b', '2026-12-26', '2026-12-30')]).a, [['move', '1', '2026-12-28', '2026-12-25', 'dates_changed', null]], 'shortened with a guest coming before the clean: back to the real checkout')
eq(plan([c('1', '2026-12-28', 'a'), c('2', '2026-12-30', 'b')], [s('a', '2026-12-18', '2026-12-21'), s('b', T, '2026-12-30')]).f, [['missed', '1']], 'that checkout is past and a guest arrives today: ask')
// 17 West 502 and 510, as the team found them on Dec 23.
eq(plan([c('0', '2026-12-21', 'p', { finished: true, started: true }), c('1', '2026-12-26', 'x'), c('2', '2026-12-27', 'a')], [s('p', '2026-12-17', '2026-12-21'), dead('x', '2026-12-21', '2026-12-26', null), s('a', '2026-12-22', '2026-12-27')]), { a: [['remove', '1', '2026-12-26', '2026-12-27', 'canceled', '2']], f: [] }, '502: a canceled booking\'s clean during the next guest\'s stay')
eq(plan([c('1', T, 'p'), c('2', '2026-12-27', 'a')], [s('p', '2026-12-06', '2026-12-17'), s('a', '2026-12-18', '2026-12-27')]), { a: [['remove', '1', T, '2026-12-27', 'guest_in_unit', '2']], f: [] }, '510: an ended booking\'s clean during the next guest\'s stay')
eq(plan([c('1', '2026-12-24', 'a')], [s('a', '2026-12-20', T)]), nothing, 'cleaned the day after in an empty unit: planned that way')
// Same guest twice in a row (Eden 2102, Dec 23).
eq(plan([c('1', T, 'a', { cleaners: ['Ana'] }), c('2', '2026-12-30', 'b')], [s('a', '2026-12-09', T, { guestId: 'same' }), s('b', T, '2026-12-30', { guestId: 'same' })]), { a: [], f: [['same_guest', '1']] }, 'same guest booked again: ask, never change')
eq(plan([c('1', '2026-12-26', 'x')], [dead('x', '2026-12-24', '2026-12-26', T), s('a', '2026-12-24', '2026-12-28', { guestId: 'same' }), s('b', '2026-12-28', '2027-01-02', { guestId: 'same' })]).f, [['same_guest', '1']], 'the next checkout may not be one: ask')
// Duplicates (17 West 503, Jan 4).
const long503 = [s('n', '2026-12-01', '2026-12-06', { guestId: 'z' }), s('a', '2026-12-06', '2027-01-04')]
eq(plan([c('10', '2027-01-04', 'old', { cleaners: ['Ana'] }), c('11', '2027-01-04', 'n'), c('12', '2027-01-04', 'a')], long503).a, [['remove', '12', '2027-01-04', '2027-01-04', 'duplicate', '10'], ['remove', '11', '2027-01-04', '2027-01-04', 'duplicate', '10']], 'three on one checkout: the one with a cleaner stays')
eq(plan([c('11', '2027-01-04', 'n'), c('12', '2027-01-04', 'a')], long503).a, [['remove', '11', '2027-01-04', '2027-01-04', 'duplicate', '12']], 'both empty: the leaving booking\'s own clean stays')
eq(plan([c('11', '2027-01-04', 'n', { cleaners: ['Ana'] }), c('12', '2027-01-04', 'a', { cleaners: ['Bea'] })], long503), { a: [], f: [['duplicate_check', '11']] }, 'a cleaner on each: ask')
eq(plan([c('11', '2027-01-04', null, { auto: false }), c('12', '2027-01-04', 'a')], long503), { a: [], f: [['duplicate_check', '12']] }, 'one was made by hand: ask')
eq(plan([c('11', T, 'q', { started: true, status: 'in_progress' }), c('12', T, 'a')], [s('a', '2026-12-20', T)]).a, [['remove', '12', T, T, 'duplicate', '11']], 'one is running: the empty one goes')
const gone3 = ['1', '2', '3'].map(n => ({ taskId: n, kind: 'remove', listingId: 'u', from: '2027-01-04', to: '2027-01-04', ok: true, at: '2026-12-2' + n + 'T15:00:00Z' }))
eq(plan([c('11', '2027-01-04', 'n'), c('12', '2027-01-04', 'a')], long503, gone3).f, [['keeps_coming_back', '11']], 'removed three times and back again: ask')
// Hands off.
const wrong = [dead('x', '2026-12-24', '2026-12-26', T), s('a', '2026-12-24', '2026-12-28')]
eq(plan([c('1', '2026-12-26', 'x', { started: true })], wrong), nothing, 'started')
eq(plan([c('1', '2026-12-26', 'x', { finished: true })], wrong), nothing, 'finished')
eq(plan([c('1', '2026-12-26', 'x', { auto: false })], wrong), nothing, 'made or renamed by a person')
eq(plan([c('1', '2026-12-26', 'x', { hasNote: true })], wrong).f, [['has_note', '1']], 'has a note: ask')
eq(plan([c('1', '2026-12-26', 'zz')], wrong), nothing, 'its booking is not known')
eq(plan([c('1', '2026-12-26', 'k')], [s('k', '2026-12-20', '2026-12-26', { listingId: 'other' }), s('a', '2026-12-24', '2026-12-28')]), nothing, 'the booking is on another (connected) unit')
eq(plan([c('1', '2026-12-20', 'x')], wrong), nothing, 'a past day')
eq(plan([c('1', '2026-12-26', 'x')], wrong, [{ taskId: '1', kind: 'move', listingId: 'u', from: '2026-12-26', to: '2026-12-28', ok: true, at: '2026-12-22T15:00:00Z' }]).f, [['put_back', '1']], 'a person put it back: ask, never move it twice')

for (const [n, ok] of [['Departure Clean Checklist', true], ['Departure Clean Checklist  ⚠ SAME-DAY TURN', true], ['Departure Clean Checklist/ long stay', false], ['Departure Clean', false], ['Mid-stay clean', false], ['Onboarding clean', false], [null, false]]) eq(R.isStandardCleanName(n), ok, 'name: ' + n)
eq(R.withoutTurnMark('Departure Clean Checklist  ⚠ SAME-DAY TURN'), 'Departure Clean Checklist', 'the same-day mark comes off')

// Two looks before anything changes.
const act = R.planCleanFixes([c('1', '2026-12-26', 'x')], wrong, T, [], sameGuest).actions
const first = R.ripe(act, {}, '2026-12-23T15:04:00Z')
eq(first.ready.length, 0, 'first look: only remember')
eq(R.ripe(act, first.pending, '2026-12-23T15:20:00Z').ready.length, 0, 'too soon')
eq(R.ripe(act, first.pending, '2026-12-23T15:34:00Z').ready.length, 1, 'still wrong half an hour later: act')
eq(R.ripe([], first.pending, '2026-12-23T15:34:00Z').pending, {}, 'fixed by somebody else: forgotten')

const st = R.nextFixState(R.cleanFixState({ said: { old: '2026-09-01T00:00:00Z', k: '2026-12-20T00:00:00Z', bad: 'x' }, log: [{ taskId: '9', at: '2026-09-01T00:00:00Z' }, {}] }), {}, ['n'], [], '2026-12-23T15:00:00Z')
eq([Object.keys(st.said), st.log.length], [['k', 'n'], 0], 'old lines age out')
eq(R.cleanFixState(null), { pending: {}, said: {}, log: [], lastRun: null }, 'empty state')

const m = R.fixMessage({ kind: 'move', from: '2026-12-26', to: '2026-12-28', why: 'canceled', cleaners: ['Ana'], unit: 'Elser 1' })
eq(m, ':arrow_right: *Clean moved* — *Elser 1* from Sat, Dec 26 to Mon, Dec 28: the booking was canceled. Ana was taken off it; assign it again for Mon, Dec 28.', 'slack: moved')
eq(/undefined|null/.test(['same_guest', 'maybe_dirty', 'no_checkout', 'has_note', 'put_back', 'duplicate_check', 'keeps_coming_back', 'missed'].map(why => R.flagMessage({ why, date: T, until: '2026-12-30' }, 'Elser 1')).join()), false, 'slack: questions')

// The warning when a clean is put on an occupied day.
eq(R.guestStaysPast(T, [{ checkIn: '2026-12-20', checkOut: '2026-12-27' }]), '2026-12-27', 'guest staying')
eq(R.guestStaysPast(T, [{ checkIn: '2026-12-20', checkOut: T }, { checkIn: T, checkOut: '2026-12-27' }]), null, 'same-day turn is a checkout')
eq(R.guestStaysPast(T, [{ checkIn: T, checkOut: '2026-12-27' }]), null, 'arriving today: nobody slept there')
console.log('clean-fix: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1)
