// node lib/__tests__/bulletin-saver.test.mjs — the Bulletin screensaver rules (2026-12-10).
const R = await import('../bulletin-saver.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const full = { hasToday: true, buildings: 4, wins: 3, named: 1, top: 3, love: 2, hires: 1, birthdays: 0, hasTip: true, hasQuote: true, posts: 2, hasLive: true, arrivalsBeforeClean: 2, staff: 9 }

ok('team scenes (v3)', R.scenesFor('team', full).join() === 'today,people,posts', R.scenesFor('team', full).join())
ok('leader order (v3)', R.scenesFor('leader', full).join() === 'today,people,posts,staff')
ok('team never sees live scenes', !R.scenesFor('team', full).some(k => ['guests', 'staff', 'arrivals'].includes(k)))
ok('no needs-a-hand scene ever', !R.scenesFor('leader', full).some(k => /need|hand/.test(k)))
ok('empty scenes skipped', R.scenesFor('team', { ...full, posts: 0, hires: 0 }).join() === 'today')
ok('v3: no wins, guests, arrivals, kpis or #everybody scene', !R.SCENE_ORDER.some(k => ['wins', 'guests', 'arrivals', 'kpis', 'everybody'].includes(k)))
ok('wins skipped with nothing to say', !R.scenesFor('team', { ...full, wins: 0, named: 0, top: 0, love: 0 }).includes('wins'))
ok('nothing loaded → nothing', R.scenesFor('leader', { ...full, hasToday: false, hasLive: false, posts: 0, hires: 0, hasTip: false, hasQuote: false }).length === 0)
ok('live down → leader loses staff', R.scenesFor('leader', { ...full, hasLive: false }).join() === 'today,people,posts')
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
  ok('Jon (leader + forecast data) sees forecast last', R.scenesFor('leader', jon).join() === 'today,reviews,people,posts,staff,forecast', R.scenesFor('leader', jon).join())
  ok('team never sees forecast, even with data', !R.scenesFor('team', jon).includes('forecast'))
  ok('TV never sees forecast, even in leader mode with data', !R.scenesFor('leader', jon, { tv: true }).includes('forecast'))
  ok('leader without the owner read gets no forecast', !R.scenesFor('leader', { ...full, reviews: 40 }).includes('forecast'))
  ok('team sees reviews', R.scenesFor('team', jon).join() === 'today,reviews,people,posts')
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

// v2 A2 (12-12): big dates, team KPIs, #everybody
{ const sc = R.scenesFor('team', { ...full, bigDates: 3, kpis: 4, everybody: 2 }, { tv: true })
  ok('A2 scenes on the TV in spec order', sc.join() === 'today,bigdates,people,posts', sc.join())
  ok('one KPI tile is not a scene', !R.scenesFor('team', { ...full, kpis: 1 }).includes('kpis'))
  ok('every A2 scene has a label', ['bigdates', 'kpis', 'everybody'].every(k => !!R.SCENE_LABEL[k]))
  ok('forecast still never on TV', !R.scenesFor('leader', { ...full, hasForecast: true }, { tv: true }).includes('forecast'))

  ok('seed has no to-confirm events', !R.DEFAULT_BIG_DATES.some(d => /boat show|ultra|art basel|spring break|miami open|tortuga/i.test(d.label)))
  ok('seed dates are valid ranges', R.DEFAULT_BIG_DATES.every(d => /^\d{4}-\d\d-\d\d$/.test(d.start) && d.end >= d.start))
  ok('setting missing → seed', R.bigDatesFrom(null) === R.DEFAULT_BIG_DATES)
  const set = R.bigDatesFrom({ dates: [{ label: 'Alpha Fest<script>', start: '2027-02-01', end: '2027-02-03' }, { label: 'bad', start: '2027-02-05', end: '2027-02-01' }, { label: 'x', date: 'nope' }] })
  ok('setting rows cleaned, bad rows dropped', set.length === 1 && set[0].label === 'Alpha Festscript' && set[0].end === '2027-02-03', JSON.stringify(set))
  ok('single date row', R.bigDatesFrom([{ label: 'Bravo', date: '2027-03-01' }])[0].end === '2027-03-01')
  ok('nights inclusive', R.nightsOf('2026-12-30', '2027-01-01').join() === '2026-12-30,2026-12-31,2027-01-01')
  const up = R.upcomingBigDates(R.DEFAULT_BIG_DATES, '2026-12-12')
  ok('next big dates within 120 days', up.map(d => d.start).join() === '2026-12-24,2026-12-30,2027-01-15,2027-03-26', up.map(d => d.start).join())
  ok('a date in progress still shows', R.upcomingBigDates(R.DEFAULT_BIG_DATES, '2026-12-25')[0].start === '2026-12-24')
  ok('max 6', R.upcomingBigDates(R.DEFAULT_BIG_DATES, '2027-04-01', { days: 400 }).length === 6)
  const E = (nickname, building = 'Alpha Tower', status = 'active') => R.eligibleListing({ nickname, building, status })
  ok('plain unit eligible', E('Alpha 101 - Studio') && E('Alpha 1418 Full - 2BR'))
  ok('Botanica out', !E('Botanica 2201', 'Botanica Place'))
  ok('"!" unit out', !E('! Test Unit'))
  ok('inactive out', !E('Alpha 101', 'Alpha', 'inactive'))
  ok('30-day minimum out', !E('Alpha 205 - 30day min') && !E('Alpha 206 - 30 days'))
  ok('launch units out by default', !R.eligibleListing({ nickname: 'Capri 101 - 1BR', building: 'Capri', status: 'active' }) && R.eligibleListing({ nickname: 'Capri 1012 - 1BR', building: 'Capri', status: 'active' }))
  ok('exclude list from setting', !R.eligibleListing({ nickname: 'Alpha 7 - 1BR', status: 'active' }, R.baseExcludeFrom({ exclude: ['Alpha 7'] })) && R.baseExcludeFrom({ exclude: [] }).length === 0 && R.baseExcludeFrom(null) === R.LAUNCH_EXCLUDE)
  const hm = R.homeMap([
    { id: 'f1', nickname: 'Alpha 1002 Full - 2BR' }, { id: 's1', nickname: 'Alpha 1002-1 - Studio' }, { id: 's2', nickname: 'Alpha 1002-2 - 1BR' },
    { id: 'f2', nickname: 'Alpha 1418 FULL - 2BR' }, { id: 's3', nickname: 'Alpha 1418/1 - Studio' }, { id: 's4', nickname: 'Alpha 1418/2 - 1BR' },
    { id: 'p1', nickname: 'Alpha 1705 - 2BR' }, { id: 's5', nickname: 'Alpha 1705/1 - Suite' }, { id: 's6', nickname: 'Alpha 1705/2 - Studio' },
    { id: 'u1', nickname: 'Bravo 109 - Studio' }, { id: 'u2', nickname: 'Bravo 110 - Studio' }, { id: 'c1', nickname: 'Bravo 109/110 - 2br/2ba' },
    { id: 'u3', nickname: 'Bravo 115 - 1BR' }, { id: 'c2', nickname: 'Bravo 115/116' },
    { id: 'u4', nickname: 'Charlie 1 - 1BR' }, { id: 'f3', nickname: 'Delta 9 Full - 3BR' },
    { id: 'n1', nickname: '906/2 - 1BR' }, { id: 'n2', nickname: '906/5- 1BR' },
    { id: 'w1', nickname: '3316 Full - 4 BR' }, { id: 'w2', nickname: '3316/1 - 2BR' }, { id: 'w3', nickname: '3316/2 - 2BR' },
    { id: 'l0', nickname: '101 Echo FULL 4BR' }, { id: 'l1', nickname: '101/1 Echo - STU' }, { id: 'l2', nickname: '101/2 Echo - STU' },
    { id: 'x1', nickname: '17WEST - 503 - 3BR' }, { id: 'x2', nickname: '17WEST - 404 - 2BR' }, { id: 'a1', nickname: 'Alpha 1012/1 - Studio' },
  ])
  ok('each physical home once: halves + plain units', hm.base.join() === '101/1 echo,101/2 echo,17west - 404,17west - 503,3316/1,3316/2,906/2,906/5,alpha 1002-1,alpha 1002-2,alpha 1012/1,alpha 1418/1,alpha 1418/2,alpha 1705/1,alpha 1705/2,bravo 109,bravo 110,bravo 115,charlie 1', hm.base.join())
  ok('numbered units without a whole are homes', hm.covers.n1.join() === '906/2' && hm.covers.a1.join() === 'alpha 1012/1')
  ok('3316 Full covers its halves', hm.covers.w1.join() === '3316/1,3316/2')
  ok('name-after-number halves', hm.covers.l0.join() === '101/1 echo,101/2 echo')
  ok('Full covers both halves', hm.covers.f1.join() === 'alpha 1002-1,alpha 1002-2' && hm.covers.f2.length === 2)
  ok('plain parent with halves covers them', hm.covers.p1.join() === 'alpha 1705/1,alpha 1705/2')
  ok('combo covers both units', hm.covers.c1.join() === 'bravo 109,bravo 110')
  ok('combo with one unit listed covers that one', hm.covers.c2.join() === 'bravo 115')
  ok('half covers itself', hm.covers.s3.join() === 'alpha 1418/1')
  ok('Full with nothing under it covers nothing', hm.covers.f3.length === 0)
  ok('booked pct over nights', R.bookedPct({ '2026-12-24': 20, '2026-12-25': 30 }, ['2026-12-24', '2026-12-25'], 100) === 25)
  ok('booked pct capped at base', R.bookedPct({ d: 500 }, ['d'], 100) === 100)
  ok('booked pct no base → null', R.bookedPct({}, ['d'], 0) === null)
  ok('range label same month', R.rangeLabel('2026-12-24', '2026-12-25') === 'Dec 24–25')
  ok('range label across months', R.rangeLabel('2026-12-30', '2027-01-01') === 'Dec 30 – Jan 1')
  ok('range label one day', R.rangeLabel('2027-04-30', '2027-04-30') === 'Apr 30')
  ok('normal night = Tue-Thu 7+ days out, not a big date', R.normalNight('2026-12-12', R.DEFAULT_BIG_DATES) === '2026-12-22', R.normalNight('2026-12-12', R.DEFAULT_BIG_DATES))
  ok('normal night skips big dates', R.normalNight('2026-12-17', R.DEFAULT_BIG_DATES) === '2026-12-29', R.normalNight('2026-12-17', R.DEFAULT_BIG_DATES))
  ok('rate multiple', R.rateMultiple(337, 138) === 2.4 && R.rateMultiple(null, 138) === null && R.rateMultiple(300, 0) === null)

  const tiles = R.kpiTiles({
    cleansBeforeCheckIn: { now: [45, 50], prev: [40, 50] },
    inspectionsPassed: { now: [3, 4], prev: [9, 10] },      // too thin this week → hidden
    repliedWithinHour: { now: [90, 100], prev: [95, 100] },
    medianReplyMin: { now: 7, prev: 9 },
    callsAnswered: null,                                      // stale source → hidden
    maintenanceClosed: { now: 12, prev: 12 },
  })
  ok('KPI tiles: stale and thin hidden, never 0', tiles.map(t => t.key).join() === 'clean,reply,median,maint', tiles.map(t => t.key).join())
  ok('KPI rate text and direction', tiles[0].now === '90%' && tiles[0].prev === '80%' && tiles[0].better === true)
  ok('KPI worse week flagged', tiles[1].better === false)
  ok('median lower is better', tiles[2].now === '7 min' && tiles[2].better === true)
  ok('flat week = no direction', tiles[3].better === null)
  ok('thin last week → no compare', R.kpiTiles({ repliedWithinHour: { now: [9, 10], prev: [1, 2] } })[0].prev === null)
  ok('no HK hours tile ever', !tiles.some(t => /hour/i.test(t.label) && /kpi|hk/i.test(t.label)))
  ok('nothing in → no tiles', R.kpiTiles({}).length === 0)

  ok('wall: email unsafe', R.unsafeForWall('write to alpha@example.com'))
  ok('wall: phone unsafe', R.unsafeForWall('call 305-555-0101') && R.unsafeForWall('(954) 555 0101') && R.unsafeForWall('3055550101'))
  ok('wall: door code unsafe', R.unsafeForWall('door code is 4821') && R.unsafeForWall('use 482193#'))
  ok('wall: normal post fine', !R.unsafeForWall('Happy birthday Alpha! 🎉 Great job on the 12 cleans today'))
  const msgs = [
    { ts: '5', user: 'U1', text: 'Welcome Bravo to the team!', reactions: [{ count: 3 }, { count: 2 }] },
    { ts: '4', user: 'U2', bot_id: 'B1', text: 'Bot post' },
    { ts: '3', user: 'U2', text: 'Gate code 1234 for the party' },
    { ts: '2', user: 'U2', subtype: 'channel_join', text: 'joined' },
    { ts: '1', user: 'U3', text: 'x'.repeat(300) },
    { ts: '0', user: 'U1', text: 'Older one' },
  ]
  const names = { U1: 'Alpha Smith', U2: 'Charlie Jones', U3: 'Delta Brown' }
  const ev = R.everybodyPosts(msgs, u => names[u] || '', t => t)
  ok('#everybody: newest 3 real posts', ev.map(p => p.ts).join() === '5,1,0', ev.map(p => p.ts).join())
  ok('#everybody: first name, reactions summed', ev[0].who === 'Alpha' && ev[0].reactions === 5)
  ok('#everybody: trimmed to 160', ev[1].text.length <= 160)
  ok('#everybody: other channel refused', R.everybodyPosts(msgs, u => names[u], t => t, { channel: 'C0OTHER' }).length === 0)
  ok('#everybody: unknown poster skipped', R.everybodyPosts([{ ts: '9', user: 'U9', text: 'hello all' }], () => '', t => t).length === 0)
  ok('#everybody: scrubber output re-checked', R.everybodyPosts([{ ts: '9', user: 'U1', text: 'hello all' }], u => names[u], () => 'mail alpha@example.com').length === 0) }

// v2 B2: inactivity scene is leaders only and never on the TV
ok('inactivity scene for leaders', R.scenesFor('leader', { ...full, inactivity: 2 }).join() === 'today,people,posts,staff,inactivity', R.scenesFor('leader', { ...full, inactivity: 2 }).join())
ok('inactivity never for the team', !R.scenesFor('team', { ...full, inactivity: 2 }).includes('inactivity'))
ok('inactivity never on the TV, even in leader mode', !R.scenesFor('leader', { ...full, inactivity: 2 }, { tv: true }).includes('inactivity'))
ok('no flags → no scene', !R.scenesFor('leader', { ...full, inactivity: 0 }).includes('inactivity'))


// v3 (12-14): the big-number wall opens the loop, Ops watch after Today; tips and quotes alone bring no people scene
{ const v3 = { ...full, wallMarkets: 4, opsTiles: 9, reviews: 40, bigDates: 3, inactivity: 1, hasForecast: true }
  ok('v3 TV order', R.scenesFor('team', v3, { tv: true }).join() === 'numbers,today,ops,reviews,bigdates,people,posts', R.scenesFor('team', v3, { tv: true }).join())
  ok('v3 Jon order', R.scenesFor('leader', v3).join() === 'numbers,today,ops,reviews,bigdates,people,posts,staff,inactivity,forecast', R.scenesFor('leader', v3).join())
  ok('no wall without markets', !R.scenesFor('team', { ...v3, wallMarkets: 0 }).includes('numbers'))
  ok('no ops without tiles', !R.scenesFor('team', { ...v3, opsTiles: 0 }).includes('ops'))
  ok('tips and quotes alone bring no people scene', !R.scenesFor('team', { ...full, hires: 0, birthdays: 0, monthBirthdays: 0, hasTip: true, hasQuote: true }).includes('people'))
  ok('wall 15 s per market', R.sceneSecondsFor('numbers', 4) === 60 && R.sceneSecondsFor('ops', 2) === 30 && R.sceneSecondsFor('today', 4) === R.SCENE_SECONDS && R.sceneSecondsFor('numbers', 0) === R.SCENE_SECONDS)
  ok('v3 labels', !!R.SCENE_LABEL.numbers && !!R.SCENE_LABEL.ops) }
console.log('bulletin-saver: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
