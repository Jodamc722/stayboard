// node lib/__tests__/today-needs.test.mjs — Today's "Needs you now" rules (revamp PR 2, 2026-12-10).
const R = await import('../today-needs.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const base = () => ({ nowMin: 13 * 60, cleans: [], glitches: [], refunds: { n: 0, total: 0 }, claims: [], calls: { welcomeOwed: 0, recoveryOwed: 0, loaded: true }, unpaid: [], inspections: { missingToday: [], missingTomorrow: 0, nobody: 0 }, notices: { late: 0, due: 0 }, reviews: { low: 0, loaded: true }, lostFound: { noStay: 0, contact: 0 }, blocked: { newNoNote: 0 }, channels: { hard: 0 }, maintenance: { urgentNobody: 0 } })
const all = () => true

// clock
ok('clock 16:00', R.clockMin('16:00') === 960)
ok('clock 4:30 PM', R.clockMin('4:30 PM') === 990)
ok('clock 12:15 am', R.clockMin('12:15 am') === 15)
ok('clock junk', R.clockMin('soon') === null)
ok('clock ISO ET', R.clockMin('2026-12-10T21:00:00Z') === 16 * 60)

// empty day → nothing
ok('quiet day', R.buildNeeds(base()).length === 0)

// cleans
{
  const x = base(); x.cleans = [
    { taskId: 'a', unit: 'Eden 2103', who: '', status: 'open', arrivingAt: '16:00', sameDay: true },
    { taskId: 'b', unit: 'Eden 2104', who: 'Maribel', status: 'open', arrivingAt: '16:00', sameDay: true },
    { taskId: 'c', unit: 'Eden 2105', who: 'Rosa', status: 'late', arrivingAt: null, sameDay: false },
    { taskId: 'd', unit: 'Eden 2106', who: '', status: 'done', arrivingAt: null, sameDay: false },
    { taskId: 'e', unit: 'Eden 2107', who: '', status: 'vendor', arrivingAt: null, sameDay: false },
  ]
  const n = R.buildNeeds(x)
  ok('only nobody + late cleans', n.length === 2, n.map(r => r.key).join())
  const a = n.find(r => r.key === 'clean:a')
  ok('nobody clean assigns in place', a && a.assignTaskId === 'a' && a.label === 'Assign')
  ok('nobody clean text', a && a.what === 'Eden 2103: arrives 4 PM, no cleaner assigned yet', a && a.what)
  ok('3h left is TODAY not NOW', R.badgeOf(a) === 'TODAY')
  x.nowMin = 15 * 60
  ok('1h left with arrival is NOW', R.badgeOf(R.buildNeeds(x).find(r => r.key === 'clean:a')) === 'NOW')
  x.nowMin = 17 * 60
  const late = R.buildNeeds(x).find(r => r.key === 'clean:a')
  ok('past deadline counts minutes', late.pastMin === 60 && late.leftMin === null)
}

// ranking: guest first, then past due, then time left
{
  const rows = [
    { key: 'z', desk: 'channels', what: '', next: '', who: '', href: '', label: '', leftMin: 30 },
    { key: 'y', desk: 'claims', what: '', next: '', who: '', href: '', label: '', pastMin: 2880 },
    { key: 'x', desk: 'schedule', what: '', next: '', who: '', href: '', label: '', guest: 'arriving', leftMin: 90 },
    { key: 'w', desk: 'reservations', what: '', next: '', who: '', href: '', label: '', guest: 'in_house', pastMin: 1 },
    { key: 'v', desk: 'lost-found', what: '', next: '', who: '', href: '', label: '', later: true },
    { key: 'u', desk: 'claims', what: '', next: '', who: '', href: '', label: '', pastMin: 60 },
  ]
  const r = R.rankNeeds(rows, all, 8)
  ok('order', r.rows.map(x => x.key).join('') === 'wxyuzv', r.rows.map(x => x.key).join(''))
  ok('badges', r.rows.map(x => x.badge).join(',') === 'NOW,NOW,TODAY,TODAY,TODAY,SOON', r.rows.map(x => x.badge).join(','))
  const cut = R.rankNeeds(rows, all, 4)
  ok('cut at max, rest counted', cut.rows.length === 4 && cut.more.length === 2)
  const scoped = R.rankNeeds(rows, d => d !== 'claims' && d !== 'reservations', 8)
  ok('viewer-scoped: no claims or unpaid rows', scoped.rows.every(x => x.desk !== 'claims' && x.desk !== 'reservations') && scoped.rows.length === 3)
  ok('dedupe by key', R.rankNeeds(rows.concat([rows[0]]), all, 20).rows.length === 6)
}

// glitches use the passed next step and only when overdue
{
  const x = base(); x.glitches = [
    { id: 'g1', unit: 'Rustic 8', issue: 'AC not cooling', overdue: true, dueDays: 2, status: 'ops', next: { text: 'chase the open task', who: 'Ops' } },
    { id: 'g2', unit: 'Rustic 9', issue: 'Wifi', overdue: false, dueDays: null, status: 'ops', next: { text: 'x', who: 'y' } },
  ]
  const n = R.buildNeeds(x)
  ok('one overdue glitch', n.length === 1 && n[0].next === 'chase the open task' && n[0].href === '/glitches?id=g1')
  ok('overdue glitch is TODAY', R.badgeOf(n[0]) === 'TODAY')
}

// claims window, refunds, calls, unpaid
{
  const x = base()
  x.claims = [{ id: 'c1', unit: 'Rustic 8', daysLeft: -2, stageLabel: 'VRBO' }, { id: 'c2', unit: 'Eden 1', daysLeft: 2, stageLabel: 'Airbnb' }, { id: 'c3', unit: 'Eden 2', daysLeft: 9, stageLabel: 'Airbnb' }]
  x.refunds = { n: 3, total: 412 }
  x.calls = { welcomeOwed: 20, recoveryOwed: 4, loaded: true }
  x.unpaid = [{ id: 'u1', unit: 'Capri 2', bucket: 'in_house', open: true, inGrace: false, balance: 300 }, { id: 'u2', unit: 'Capri 3', bucket: 'today', open: true, inGrace: true, balance: 90 }, { id: 'u3', unit: 'Capri 4', bucket: 'week', open: true, inGrace: false, balance: 50 }]
  const n = R.buildNeeds(x), k = n.map(r => r.key)
  ok('claims within 3 days only', k.includes('claim:c1') && k.includes('claim:c2') && !k.includes('claim:c3'))
  ok('passed claim text', n.find(r => r.key === 'claim:c1').what === 'Rustic 8: claim window closed 2 days ago')
  ok('refund total', n.find(r => r.key === 'refunds').what === '3 refunds waiting on approval, $412 total')
  ok('calls merged', n.find(r => r.key === 'calls').what === '24 guest calls due today, 4 of them follow-ups after a problem')
  ok('unpaid in grace skipped', k.includes('unpaid:u1') && !k.includes('unpaid:u2') && k.includes('unpaid:week'))
  const r = R.rankNeeds(n, all, 8)
  ok('unpaid text', n.find(r => r.key === 'unpaid:u1').what === 'Capri 2: $300 still due, guest is in the unit' && n.find(r => r.key === 'unpaid:u1').next === 'send the guest a friendly payment reminder')
  ok('passed claim step', n.find(r => r.key === 'claim:c1').next === 'ask VRBO whether they will still accept it')
  ok('in-house unpaid leads', r.rows[0].key === 'unpaid:u1' && r.rows[0].badge === 'NOW', r.rows[0].key)
  x.calls.loaded = false
  ok('calls not loaded → no row', !R.buildNeeds(x).some(r => r.key === 'calls'))
}

// the nine former tiles appear only when due
{
  const x = base()
  x.notices = { late: 0, due: 2 }; x.reviews = { low: 1, loaded: true }; x.lostFound = { noStay: 1, contact: 0 }; x.blocked = { newNoNote: 2 }; x.channels = { hard: 1 }; x.maintenance = { urgentNobody: 1 }; x.inspections = { missingToday: ['Eden 4'], missingTomorrow: 2, nobody: 0 }
  const k = R.buildNeeds(x).map(r => r.key)
  ok('all due rows present', ['notices:due', 'reviews:low', 'lostfound', 'blocked:new', 'channels', 'maint:urgent', 'insp:today', 'insp:tomorrow'].every(z => k.includes(z)), k.join())
  x.notices = { late: 1, due: 2 }
  const k2 = R.buildNeeds(x).map(r => r.key)
  ok('late notices replace due', k2.includes('notices:late') && !k2.includes('notices:due'))
  ok('one inspection text', R.buildNeeds(x).find(r => r.key === 'insp:today').what === 'Eden 4: big arrival today, no inspection yet')
}

console.log('today-needs: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
