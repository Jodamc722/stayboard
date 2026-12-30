// node --experimental-strip-types lib/__tests__/clean-order.test.mjs — clean order per cleaner (Jon 12-30). Fake units only.
const R = await import('../clean-order-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const c = (id, o = {}) => ({ listingId: 'lid' + id + 'xxxx', unit: 'Alpha ' + id, hub: 'Alpha', checkInTime: '16:00', checkOutTime: '11:00', ...o })
const day = [
  c('101', { taskStatus: 'completed' }),
  c('102', { nextArrival: '2027-01-02' }),
  c('103', { sameDayTurn: true, checkInTime: '15:00' }),
  c('104', { movedFrom: '2026-12-30' }),
  c('105', { taskStatus: 'in_progress' }),
  c('106', { sameDayTurn: true }),
  c('107', { checkOutTime: '13:00', sameDayTurn: true }),
  c('108', { movedFrom: '2026-12-30', sameDayTurn: true }),
  c('109', { nextArrival: '2026-12-31' }),
]
const order = R.suggestOrder(day).map(x => x.unit.slice(6)).join(',')
ok('suggested order follows the tiers', order === '105,108,104,103,106,109,102,107,101', order)
ok('reason: vacant with arrival', R.reasonOf(day[7]).en === 'empty now (moved from Wed), guest arrives 4 PM (standard)', R.reasonOf(day[7]).en)
ok('reason: same-day turn at 3 PM', R.reasonOf(day[2]).en === 'same-day turn, guest arrives 3 PM')
ok('reason: late checkout', R.reasonOf(day[6]).en === 'late checkout 1 PM')
ok('reason: next check-in day', R.reasonOf(day[1]).en === 'no arrival today, next check-in Sat')
ok('reason: Spanish too', R.reasonOf(day[7]).es.startsWith('vacía (movida del miércoles)'))
ok('same building kept together inside a tier', R.suggestOrder([c('201', { hub: 'Beta' }), c('202', { hub: 'Alpha' }), c('203', { hub: 'Beta' })]).map(x => x.hub).join() === 'Alpha,Beta,Beta')
// Default: no order.
const none = R.applyOrder(day, null)
ok('no saved order = as given, not by hand', !none.byHand && none.list === day)
const saved = [day[1], day[0], day[2]].map(x => x.listingId)
const ap = R.applyOrder(day, saved)
ok('saved order first, the rest after in suggested order', ap.byHand && ap.list.slice(0, 3).map(x => x.listingId).join() === saved.join() && ap.list.length === day.length)
ok('a saved id no longer on the day is dropped', R.applyOrder([day[0]], ['gone000000', day[0].listingId]).list.length === 1)
ok('move up / down / at the edge', R.moveIn(['a', 'b', 'c'], 'b', -1).join() === 'b,a,c' && R.moveIn(['a', 'b', 'c'], 'b', 1).join() === 'a,c,b' && R.moveIn(['a', 'b'], 'a', -1).join() === 'a,b')
// Store.
const st = R.setEntry({ '2026-12-20': { 'Miami|Old': { ids: ['x1x1x1'], by: 'a', at: 't' } } }, '2026-12-31', R.entryKey('Miami', ' Rita  Fakename '), ['lid1xxxx', 'lid2xxxx'], 'sup@example.test', 'now', '2026-12-29')
ok('set: saved under market|name, old days dropped', !!st['2026-12-31']['Miami|Rita Fakename'] && !st['2026-12-20'])
const off = R.setEntry(st, '2026-12-31', 'Miami|Rita Fakename', null, 'x', 'now', '2026-12-29')
ok('turn off clears it', !off['2026-12-31'])
ok('ids checked', R.okIds(['abcdef12']) && !R.okIds([]) && !R.okIds(['a b']) && !R.okIds(['abcdef12', 'abcdef12']) && !R.okIds(Array.from({ length: 31 }, (_, i) => 'abcdef' + i)))
ok('cleaner names checked', R.okCleaner('Rita Fakename') && !R.okCleaner('<script>') && !R.okCleaner(''))
ok('readStore drops junk', Object.keys(R.readStore({ bad: {}, '2026-12-31': { k: { ids: 'no' } } })).length === 0)
console.log(`clean-order: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
