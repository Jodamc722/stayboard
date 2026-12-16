// node lib/__tests__/owner-weekly-accounting.test.mjs
// THE WEEKLY OWNER NOTE TO ACCOUNTING (Jon, 2026-12-16: "send a weekly email to Bethany with any updates: any new ACH and
// W-9 imported, new owners, management fees, etc., in a simple, beautiful format"). lib/owner-weekly-accounting.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const W = await import('../owner-weekly-accounting.ts')

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x).slice(0, 400)) } }

// settings: off by default, Bethany, Jon copied
{ const d = W.cleanWeekly(null)
  ok('default off', d.on === false)
  ok('default to Bethany', d.to.join() === 'bethany@stay-hospitality.com')
  ok('default cc Jon', d.cc.join() === 'jon@stay-hospitality.com')
  ok('on only when true', W.cleanWeekly({ on: 'yes' }).on === false && W.cleanWeekly({ on: true }).on === true)
  ok('emptied cc stays empty', W.cleanWeekly({ cc: '' }).cc.length === 0)
  ok('bad To falls back to Bethany', W.cleanWeekly({ to: 'not an email' }).to[0] === 'bethany@stay-hospitality.com')
  ok('lists parsed', W.cleanWeekly({ to: 'A@x.com; b@x.com', cc: ['c@x.com'] }).to.join() === 'a@x.com,b@x.com') }

// once per week: the week's Monday (Eastern) is the key; 8am Monday Eastern is the hour
ok('week key Monday', W.weekKey(new Date('2026-12-14T13:05:00Z')) === '2026-12-14')
ok('week key mid-week', W.weekKey(new Date('2026-12-16T19:00:00Z')) === '2026-12-14')
ok('week key Sunday night ET belongs to last week', W.weekKey(new Date('2026-12-21T03:00:00Z')) === '2026-12-14')
ok('week key next Monday', W.weekKey(new Date('2026-12-21T13:00:00Z')) === '2026-12-21')
ok('8am ET Monday in winter (13:03 UTC)', W.sendHour(new Date('2026-12-14T13:03:00Z')) === true)
ok('7am ET Monday in winter (12:03 UTC) is not', W.sendHour(new Date('2026-12-14T12:03:00Z')) === false)
ok('8am ET Monday in summer (12:03 UTC)', W.sendHour(new Date('2026-07-13T12:03:00Z')) === true)
ok('Tuesday never', W.sendHour(new Date('2026-12-15T13:03:00Z')) === false)
{ const vj = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  const c = vj.crons.find(x => x.path === '/api/cron/owner-weekly-accounting')
  ok('cron at both UTC hours on Mondays', c && c.schedule === '3 12,13 * * 1', c)
  const run = readFileSync(new URL('../owner-weekly-accounting-run.ts', import.meta.url), 'utf8')
  ok('run: off unless switched on', /if \(!s\.on && !o\.force\)/.test(run))
  ok('run: one send per week key, claimed before sending', /s\.sentWeek === key/.test(run) && run.indexOf('sentWeek: key, sentAt: now') < run.indexOf('sendOnboardingMail('))
  const route = readFileSync(new URL('../../app/api/cron/owner-weekly-accounting/route.ts', import.meta.url), 'utf8')
  ok('cron: only at the hour unless an admin forces it', /sendHour\(new Date\(\)\)/.test(route) && /force = sp\.get\('force'\) === '1' && !gate\.viaSecret/.test(route)) }

// the week
const from = '2026-12-09T13:00:00.000Z', to = '2026-12-16T13:00:00.000Z'
const steps = (live) => ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live'].map(k => ({ key: k, status: k === 'live' && live ? 'done' : 'todo', date: k === 'live' && live ? live : '', note: k === 'live' && live ? 'Auto: live since 2026-11-28, 2+ weeks' : '' }))
const payout = (at, tin = '123456789', acct = '000111222333') => ({ w9: { name: 'Maria Lopez', business: 'Lopez Holdings LLC', taxClass: 'llc', tinType: 'ein', tinHint: '•••••' + tin.slice(-4), tinEnc: 'ENC' }, ach: { bank: 'Chase', accountType: 'checking', ownership: 'business', accountHint: '••••' + acct.slice(-4), accountEnc: 'ENC', routingEnc: 'ENC', routingHint: '••••0021' }, sign: { name: 'M', at, ip: '' } })
const base = (code, extra) => ({ code, createdAt: '2026-10-01T00:00:00Z', custom: { ownerName: 'Owner ' + code, ownerEmail: code + '@x.com' }, attach: { property: 'Surfside', unitLabel: '', listingId: '' }, home: null, more: [], steps: steps(''), ...extra })
const records = [
  base('aaaaaaaaaa', { createdAt: '2026-12-10T15:00:00Z', custom: { ownerName: 'Maria Lopez', ownerEmail: 'maria@x.com' }, attach: { property: 'Surfside', unitLabel: 'Surfside 2', listingId: 'L1aaaaaaaaaa' }, deal: { fee: 15, liveDate: '2026-12-20' } }),
  base('bbbbbbbbbb', { payout: payout('2026-12-11T18:00:00Z') }),
  base('cccccccccc', { payout: payout('2026-12-12T18:00:00Z', '987654321', '555566667777'), payoutChanges: [{ at: '2026-12-12T18:00:00Z', entity: '', w9: false, ach: true }] }),
  base('dddddddddd', { steps: steps('2026-12-13'), deal: { fee: 13 } }),
  base('eeeeeeeeee', { payout: payout('2026-12-01T18:00:00Z'), createdAt: '2026-12-02T00:00:00Z' }),   // last week: not in
  base('ffffffffff', { archived: true, createdAt: '2026-12-11T00:00:00Z' }),                             // archived: not in
]
const guestyOwners = [{ id: 'g1', name: 'Maria Lopez', email: 'maria@x.com', listingIds: ['L1aaaaaaaaaa'], createdAt: '2026-12-11T10:00:00Z' }, { id: 'g2', name: 'Old Owner', email: 'old@x.com', listingIds: [], createdAt: '2026-11-01T00:00:00Z' }]
const listings = [{ id: 'L1aaaaaaaaaa', name: 'Surfside 2', businessModel: '10% Commission' }]
const w = W.buildWeekly({ records, guestyOwners, listings, from, to })
ok('new owner in the week', w.newOwners.length === 1 && w.newOwners[0].owner === 'Maria Lopez' && w.newOwners[0].fee === '15%' && w.newOwners[0].guesty === '10% Commission', w.newOwners)
ok('fee mismatch flagged', /Deal says 15%, Guesty says 10% Commission/.test(w.newOwners[0].warn))
ok('one new W-9 and ACH (a resend is a change, not new)', w.w9.length === 1 && w.ach.length === 1 && w.w9[0].code === 'bbbbbbbbbb', { w9: w.w9, ach: w.ach })
ok('W-9 line: last four only', w.w9[0].detail === 'Lopez Holdings LLC · LLC · EIN ending 6789', w.w9[0].detail)
ok('ACH line: last four only', w.ach[0].detail === 'Chase · business checking · account ending 2333', w.ach[0].detail)
ok('change listed', w.changed.length === 1 && w.changed[0].what === 'ACH / bank details updated')
ok('went live in the week, auto noted', w.live.length === 1 && w.live[0].code === 'dddddddddd' && w.live[0].auto && w.live[0].fee === '13%')
ok('new in Guesty, known to Lighthouse', w.guesty.length === 1 && w.guesty[0].inLighthouse && w.guesty[0].models === '10% Commission')
ok('total', w.total === 6, w.total)

const e = W.weeklyEmail(w, 'https://lighthouse.example')
ok('subject says the week and the counts', /^Owner update, week of Dec 9 – Dec 16: 1 new owner, 1 W-9, 1 ACH form, 1 change to payout details, 1 home live$/.test(e.subject), e.subject)
ok('sections present', ['New owners', 'W-9s received', 'ACH / payout details received', 'Changes to payout or W-9 details', 'Went live', 'New owners in Guesty'].every(t => e.html.includes(t)))
ok('NO full tax ID or account number anywhere', !/123456789|000111222333|987654321|555566667777|ENC|0021/.test(e.html))
ok('Lighthouse email shell (navy, no gold)', e.html.includes('#0A175F') && !/#D2B077|#8C6D3A|Georgia/.test(e.html))
ok('links to each owner in Lighthouse', e.html.includes('https://lighthouse.example/owner-onboarding/aaaaaaaaaa'))
// masked sample
const m = W.weeklyEmail(W.buildWeekly({ records, guestyOwners, listings, from, to, mask: true }), 'https://x')
ok('mask hides even the last four', !/6789|2333/.test(m.html) && m.html.includes('ending ••••'))
// empty sections are skipped
{ const only = W.weeklyEmail(W.buildWeekly({ records: [records[1]], guestyOwners: [], listings: [], from, to }), 'https://x')
  ok('empty sections left out', !only.html.includes('New owners in Guesty') && !only.html.includes('Went live') && only.html.includes('W-9s received')) }
// an empty week: one line
{ const z = W.weeklyEmail(W.buildWeekly({ records: [], guestyOwners: [], listings: [], from, to }), 'https://x')
  ok('empty week: one-line email', z.empty && /no changes/.test(z.subject) && z.html.includes('No changes this week')) }
// escaping
{ const evil = [base('gggggggggg', { createdAt: '2026-12-10T00:00:00Z', custom: { ownerName: '<script>x</script>', ownerEmail: '' } })]
  ok('names escaped', !W.weeklyEmail(W.buildWeekly({ records: evil, guestyOwners: [], listings: [], from, to }), 'https://x').html.includes('<script>')) }

console.log(`owner-weekly-accounting: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
