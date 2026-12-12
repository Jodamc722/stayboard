// node lib/__tests__/bulletin-saver.test.mjs — the Bulletin screensaver rules (2026-12-10).
const R = await import('../bulletin-saver.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const full = { hasToday: true, buildings: 4, wins: 3, named: 1, top: 3, love: 2, hires: 1, birthdays: 0, hasTip: true, hasQuote: true, posts: 2, hasLive: true, arrivalsBeforeClean: 2, staff: 9 }

ok('team scenes', R.scenesFor('team', full).join() === 'today,wins,people,posts', R.scenesFor('team', full).join())
ok('leader order = mockup 1-2-3-4, then extras', R.scenesFor('leader', full).join() === 'today,guests,staff,wins,people,posts,arrivals')
ok('team never sees live scenes', !R.scenesFor('team', full).some(k => ['guests', 'staff', 'arrivals'].includes(k)))
ok('no needs-a-hand scene ever', !R.scenesFor('leader', full).some(k => /need|hand/.test(k)))
ok('empty scenes skipped', R.scenesFor('team', { ...full, posts: 0, hires: 0, hasTip: false, hasQuote: false }).join() === 'today,wins')
ok('wins shows with only a quote', R.scenesFor('team', { ...full, wins: 0, named: 0, top: 0 }).includes('wins'))
ok('wins skipped with nothing to say', !R.scenesFor('team', { ...full, wins: 0, named: 0, top: 0, love: 0 }).includes('wins'))
ok('nothing loaded → nothing', R.scenesFor('leader', { ...full, hasToday: false, hasLive: false, posts: 0, hires: 0, hasTip: false, hasQuote: false }).length === 0)
ok('live down → leader loses guests and staff', R.scenesFor('leader', { ...full, hasLive: false }).join() === 'today,wins,people,posts,arrivals')
ok('every scene has a label', R.SCENE_ORDER.every(k => !!R.SCENE_LABEL[k]))

ok('idle off by default for everyone', R.idleMinutes(null) === 0 && R.idleMinutes('') === 0)
ok('idle on only when ticked', R.idleMinutes('1') === 10)
ok('old minute values do not switch it on', R.idleMinutes('10') === 0 && R.idleMinutes('5') === 0)
ok('idle key is the new one', R.IDLE_KEY === 'lh.bulletin.idle.v2')

ok('ring pct', R.ringPct(41, 47) === 87 && R.ringPct(0, 0) === 0 && R.ringPct(9, 9) === 100 && R.ringPct(12, 9) === 100)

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
ok('clock ET', c.time === '8:41' && c.ampm === 'AM' && c.date === 'Thursday, December 10', JSON.stringify(c))

// PR 5: exit, move, interact
ok('Esc exits', R.keyAction('Escape') === 'exit')
ok('right arrow next', R.keyAction('ArrowRight') === 'next')
ok('left arrow back', R.keyAction('ArrowLeft') === 'prev')
ok('space pauses', R.keyAction(' ') === 'pause')
ok('a letter does nothing', R.keyAction('a') === null)
ok('Enter does nothing', R.keyAction('Enter') === null)
ok('swipe left = next', R.swipeAction(-120, 10) === 'next')
ok('swipe right = back', R.swipeAction(120, 5) === 'prev')
ok('short drag ignored', R.swipeAction(-30, 0) === null)
ok('vertical drag ignored', R.swipeAction(-80, 100) === null)
ok('step wraps forward', R.stepIndex(3, 4, 1) === 0)
ok('step wraps back', R.stepIndex(0, 4, -1) === 3)
ok('step with no scenes', R.stepIndex(5, 0, 1) === 0)
const A = { msSinceAdvance: 20000, paused: false, detailOpen: false, holdUntil: 0, now: 1000 }
ok('advances after the scene time', R.shouldAdvance(A))
ok('not before the scene time', !R.shouldAdvance({ ...A, msSinceAdvance: 5000 }))
ok('not while paused', !R.shouldAdvance({ ...A, paused: true }))
ok('not while a panel is open', !R.shouldAdvance({ ...A, detailOpen: true }))
ok('not inside the hold after a manual move', !R.shouldAdvance({ ...A, holdUntil: 1000 + R.HOLD_AFTER_MOVE_MS }))
ok('hold is 30 s', R.HOLD_AFTER_MOVE_MS === 30000 && R.CONTROLS_FADE_MS === 4000)
ok('last4', R.last4('+1 (305) 555-4821') === '4821')
ok('Breezeway link kept', R.safeReportUrl('https://app.breezeway.io/task/report/abc') === 'https://app.breezeway.io/task/report/abc')
ok('other hosts dropped', R.safeReportUrl('https://breezeway.io.evil.com/x') === null && R.safeReportUrl('javascript:alert(1)') === null && R.safeReportUrl('http://app.breezeway.io/x') === null)

// v2 (PR A, 12-11): forecast is Jon only, reviews for everyone
{ const jon = { ...full, hasForecast: true, reviews: 40 }
  ok('Jon (leader + forecast data) sees forecast second', R.scenesFor('leader', jon).join() === 'today,forecast,reviews,guests,staff,wins,people,posts,arrivals', R.scenesFor('leader', jon).join())
  ok('team never sees forecast, even with data', !R.scenesFor('team', jon).includes('forecast'))
  ok('TV never sees forecast, even in leader mode with data', !R.scenesFor('leader', jon, { tv: true }).includes('forecast'))
  ok('leader without the owner read gets no forecast', !R.scenesFor('leader', { ...full, reviews: 40 }).includes('forecast'))
  ok('team sees reviews', R.scenesFor('team', jon).join() === 'today,reviews,wins,people,posts')
  ok('reviews skipped with no board', !R.scenesFor('team', { ...full, reviews: 0 }).includes('reviews'))
  ok('month birthdays alone bring the people scene', R.scenesFor('team', { ...full, hires: 0, hasTip: false, hasQuote: false, monthBirthdays: 2 }).includes('people'))
  ok('forecast is Jon only and leader only', R.JON_ONLY.includes('forecast') && R.LEADER_ONLY.includes('forecast'))
  ok('every v2 scene has a label', !!R.SCENE_LABEL.forecast && !!R.SCENE_LABEL.reviews) }
ok('pct of budget', R.pctOf(740852, 814302) === 91 && R.pctOf(5, 0) === null && R.pctOf(5, -1) === null)
ok('short usd', R.shortUsd(740852) === '$741k' && R.shortUsd(1234567) === '$1.2M' && R.shortUsd(12345678) === '$12M' && R.shortUsd(null) === '–' && R.shortUsd(950) === '$950')
{ const now = Date.parse('2026-12-11T12:00:00Z'), D = 86400000
  const rows = [
    ...Array.from({ length: 9 }, (_, i) => ({ stars: 5, at: now - i * D, building: 'Alpha' })),
    ...Array.from({ length: 8 }, (_, i) => ({ stars: 4, at: now - i * D, building: 'Bravo' })),
    ...Array.from({ length: 3 }, (_, i) => ({ stars: 3, at: now - i * D, building: 'Charlie' })),
    { stars: 1, at: now - 40 * D, building: 'Alpha' },
  ]
  const b = R.reviewBoard(rows, now)
  ok('board avg over 30 days only', b && b.n === 20 && b.avg === 4.3, JSON.stringify(b))
  ok('buildings need 8 reviews', b && b.buildings.map(x => x.name).join() === 'Alpha,Bravo')
  ok('building avg', b && b.buildings[0].avg === 5 && b.buildings[1].avg === 4)
  ok('too few reviews → null', R.reviewBoard(rows.slice(0, 3), now) === null)
  ok('future-dated review ignored', R.reviewBoard([...rows, { stars: 1, at: now + 5 * D, building: 'Alpha' }], now).n === 20)
  ok('building word', R.buildingWord('17WEST Residences') === '17WEST' && R.buildingWord(null) === '') }

console.log('bulletin-saver: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
