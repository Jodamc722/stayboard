import * as R from '../bulletin-v3-rules.ts'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('ok', m) } else { fail++; console.log('FAIL', m) } }
const now = Date.parse('2026-12-21T12:00:00Z'), H = 3600e3, D = 864e5
const iso = ms => new Date(ms).toISOString()

ok(R.alertsOf({ waiting: 0, missed: 0, claims: 0, glitches: 0 }).length === 0, 'all zero: no tiles')
const al = R.alertsOf({ waiting: 7, missed: 8, claims: 3, glitches: 13 })
ok(al.length === 4 && al[0].urgent && al[1].urgent && !al[2].urgent && !al[3].urgent, 'red only for waiting + missed')
ok(R.alertsOf({ waiting: 0, missed: 2, claims: 0, glitches: 1 }).map(a => a.key).join() === 'missed,glitches', 'zero tiles hide')
ok(R.alertsOf({ waiting: 1, missed: 0, claims: 0, glitches: 0 })[0].label === 'guest waiting over 1h', 'singular label')
ok(R.waitingOverHour([{ awaiting_since: iso(now - 2 * H) }, { awaiting_since: iso(now - 30 * 60e3) }, { awaiting_since: null, last_guest_at: iso(now - 3 * H) }], now) === 2, 'waiting over 1h')
ok(R.claimsDue([{ due_on: '2026-12-23' }, { deadline_on: '2026-12-24' }, { due_on: '2026-12-20' }, { due_on: '2026-12-22', submitted_on: '2026-12-20' }, { due_on: '2026-12-22', stage: 'closed' }, {}], '2026-12-21') === 2, 'claims due within 2 days, not filed')
ok(R.glitchesOld([{ created_at: iso(now - 3 * D) }, { created_at: iso(now - D) }, { created_at: null }], now) === 1, 'glitches open over 2 days')

const r = { from: iso(now - 7 * D), to: iso(now) }
const rv = R.ratingOf([{ stars: 5, at: iso(now - D) }, { stars: 3, at: iso(now - 2 * D) }, { stars: 4, at: iso(now - 10 * D) }, { stars: null, at: iso(now - D) }], r)
ok(rv.avg === 4 && rv.n === 2 && rv.five === 1 && rv.low === 1, 'rating by Guesty date, five and low counts')
ok(R.repliedPct([
  { last_guest_at: iso(now - D), human_first_ms: 10 * 60e3 },
  { last_guest_at: iso(now - D), human_first_ms: 2 * H },
  { last_guest_at: iso(now - D), human_first_ms: null, awaiting: true, awaiting_since: iso(now - 5 * H) },
  { last_guest_at: iso(now - D), human_first_ms: null, awaiting: false },
  { last_guest_at: iso(now - 9 * D), human_first_ms: 60e3 },
], r, now) === 33, 'replied within 1h: waiting over 1h is a miss, unknown left out')
ok(R.occupancyPct({ occupied: 1020, vacant: 729 }) === 58 && R.occupancyPct({ occupied: 0, vacant: 0 }) === null, 'occupancy')

const ks = R.kpisOf({ rating: { now: 4.32, prior: 4.54, n: 50 }, replied: { now: 98, prior: 97 }, answered: { now: 76, prior: 80 }, glitch: { closed: 45, opened: 39, pClosed: 40, pOpened: 41 }, close: { now: 3.3, prior: 3.9 }, occ: { now: 58, prior: 66 } })
ok(ks.length === 6 && ks.map(k => k.key).join() === 'rating,replied,answered,issues,close,occ', 'six tiles in spec order')
const c = k => R.changeLine(ks.find(x => x.key === k), 'last week')
ok(c('rating').bad && c('rating').text === '▼ vs 4.54 last week', 'rating down is bad')
ok(!c('replied').bad && c('close').bad === false && c('close').text === '▼ vs 3.9 last week', 'days to close down is good')
ok(c('occ').bad && c('answered').bad, 'occupancy and answered down are bad')
ok(c('issues').text === '40 / 41 last week' && !c('issues').bad, 'closed/opened pair')
ok(R.changeLine({ key: 'x', label: 'x', value: 5, prior: null, unit: 'pct', up: true }, 'last week').text === 'no last week to compare', 'no prior')
ok(R.watchOf({ lowReviews: 9 }, 'this week')[0].text === '9 reviews at 3★ or under this week · Reviews desk to reply' && R.watchOf({ lowReviews: 9 }, 'this week')[0].href === '/reviews' && R.watchOf({ lowReviews: 0 }, 'this week').length === 0, 'watch line with owner, dropped at 0')
const ng = R.kpisOf({ rating: { now: null, prior: null, n: 0 }, replied: { now: null, prior: null }, answered: { now: 76, prior: 80, n: 284, of: 372 }, glitch: null, close: { now: null, prior: null }, occ: { now: null, prior: null } })
ok(ng[3].pair === undefined && ng[3].value === null && R.changeLine(ng[3], 'last week').text === 'could not be read', 'failed glitch read is a dash, never 0 / 0')
ok(ng[2].sub === '284 of 372 calls' && ks[0].sub === '50 reviews', 'count lines under rating and calls')
console.log(`${pass} passed`); if (fail) process.exit(1)
