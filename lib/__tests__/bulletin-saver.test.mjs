// node lib/__tests__/bulletin-saver.test.mjs — the Bulletin screensaver rules (2026-12-10).
const R = await import('../bulletin-saver.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const full = { hasToday: true, buildings: 4, wins: 3, named: 1, top: 3, love: 2, hires: 1, birthdays: 0, hasTip: true, hasQuote: true, posts: 2, hasLive: true, arrivalsBeforeClean: 2, staff: 9 }

ok('team scenes', R.scenesFor('team', full).join() === 'morning,buildings,wins,named,love,people,posts')
ok('leader adds live scenes', R.scenesFor('leader', full).join() === 'morning,buildings,wins,named,love,people,posts,phones,messages,arrivals,staff')
ok('team never sees live scenes', !R.scenesFor('team', full).some(k => ['phones', 'messages', 'arrivals', 'staff'].includes(k)))
ok('no needs-a-hand scene ever', !R.scenesFor('leader', full).some(k => /need|hand/.test(k)))
ok('empty scenes skipped', R.scenesFor('team', { ...full, wins: 0, love: 0, posts: 0 }).join() === 'morning,buildings,named,people')
ok('nothing loaded → nothing', R.scenesFor('leader', { ...full, hasToday: false, hasLive: false, posts: 0, hires: 0, hasTip: false, hasQuote: false }).length === 0)
ok('live down → leader gets team scenes only', R.scenesFor('leader', { ...full, hasLive: false }).join() === 'morning,buildings,wins,named,love,people,posts,arrivals')

ok('idle default leader 10', R.idleMinutes(null, true) === 10)
ok('idle default team off', R.idleMinutes(null, false) === 0)
ok('idle stored wins', R.idleMinutes('5', false) === 5 && R.idleMinutes('0', true) === 0)
ok('idle junk falls back', R.idleMinutes('7', true) === 10 && R.idleMinutes('abc', false) === 0)

ok('key dismisses', R.shouldDismiss({ kind: 'key', msSinceStart: 10 }))
ok('click dismisses at once', R.shouldDismiss({ kind: 'click', msSinceStart: 0 }))
ok('early move ignored', !R.shouldDismiss({ kind: 'move', msSinceStart: 1500, dx: 200, dy: 0 }))
ok('jitter ignored', !R.shouldDismiss({ kind: 'move', msSinceStart: 5000, dx: 5, dy: 8 }))
ok('real move dismisses', R.shouldDismiss({ kind: 'move', msSinceStart: 5000, dx: 30, dy: 0 }))
ok('tv ignores moves', !R.shouldDismiss({ kind: 'move', msSinceStart: 9000, dx: 400, dy: 400 }, { tv: true }))
ok('tv ends on key', R.shouldDismiss({ kind: 'key', msSinceStart: 9000 }, { tv: true }))

const d0 = R.driftAt(0), d1 = R.driftAt(1), d9 = R.driftAt(9)
ok('drift starts at 0', d0.x === 0 && d0.y === 0)
ok('drift moves', d1.x === 6 && d1.y === 0)
ok('drift loops', d9.x === 0 && d9.y === 0)
ok('drift stays small', Array.from({ length: 30 }, (_, i) => R.driftAt(i)).every(p => Math.abs(p.x) <= 6 && Math.abs(p.y) <= 6))
const c = R.clockParts(Date.parse('2026-12-10T13:41:00Z'))
ok('clock ET', c.time === '8:41' && c.date === 'Thursday, December 10', JSON.stringify(c))

console.log('bulletin-saver: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
