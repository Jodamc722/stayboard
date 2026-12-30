// node --experimental-strip-types lib/__tests__/onboard-board.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { B_STEPS, readSteps, withMark, channelCell, progress, sortRows, common, taskRow, dueGroup, isMark, homeName, forBrowser, ownerGroup, sortOwners, sortTodos } from '../onboard-board-rules.ts'
let n = 0; const t = (name, f) => { f(); n++ }
const ch = (a, v, b) => [{ key: 'airbnb2', label: 'Airbnb', state: a }, { key: 'homeaway2', label: 'Vrbo', state: v }, { key: 'bookingCom', label: 'Booking.com', state: b }]
const L = { ownerLinked: true, model: 'Standard 15%', portal: null, photos: 40, optimizedAt: '2026-12-20T15:00:00Z', fee: 175, feeLikeUnits: 175, taxOwn: null, taxAccount: 13, city: 'Miami', cityTax: null, channels: ch('live', 'live', 'live') }
const F = { dealFee: 15, agreement: true, w9: true, ach: true, paperworkOnly: false, walkDone: '2026-12-10', suppliesDone: true, photosStep: 'done', callAt: '', callDone: true, now: Date.parse('2026-12-30T15:00:00Z'), listing: L, automationsTicked: false, breezeway: true, pacerSent: '', pricelabs: null }
const read = (p = {}, l = {}) => readSteps({ ...F, ...p, listing: p.listing === null ? null : { ...L, ...l } })

t('everything Lighthouse can see reads done; the hidden steps wait for a person', () => {
  const c = read()
  assert.deepEqual(B_STEPS.filter(s => c[s.key].state !== 'done').map(s => s.key), ['approval', 'automations', 'pricelabs'])
})
t('paperwork names what is missing', () => { const c = read({ w9: false, ach: false }).paperwork; assert.equal(c.state, 'doing'); assert.match(c.detail, /W-9 and bank details/) })
t('no payout asked is not missing', () => assert.equal(read({ w9: 'na', ach: 'na' }).paperwork.state, 'done'))
t('no listing leaves the Guesty steps to do', () => { const c = read({ listing: null }); for (const k of ['owner', 'model', 'portal', 'photos', 'fee', 'taxes', 'channels']) assert.equal(c[k].state, 'todo') })
t('copy without photos is not optimized', () => assert.equal(read({}, { photos: 0 }).optimized.state, 'doing'))
t('taxes: account default counts, a different city rate is a problem, none is to do', () => {
  assert.equal(read().taxes.state, 'done')
  assert.equal(read({}, { cityTax: 12.5 }).taxes.state, 'issue')
  assert.equal(read({}, { taxOwn: 14, cityTax: 12.5 }).taxes.state, 'done')
  assert.equal(read({}, { taxAccount: null }).taxes.state, 'todo')
})
t('PriceLabs: sent to Pacer is in progress, the mark is done', () => {
  assert.equal(read({ pacerSent: '2026-12-29' }).pricelabs.state, 'doing')
  assert.equal(read({ pricelabs: { by: 'a', at: '2026-12-29T12:00:00Z' } }).pricelabs.state, 'done')
})
t('automations ticked on the launch checklist count on the board', () => { assert.equal(read({ automationsTicked: true }).automations.state, 'done'); assert.equal(progress({ cells: read() }, B_STEPS.filter(s => s.key !== 'automations')).total, B_STEPS.length - 1) })
t('channels', () => {
  assert.equal(channelCell(ch('live', 'failed', 'live')).state, 'issue')
  assert.equal(channelCell(ch('live', 'off', 'live')).state, 'doing')
  assert.equal(channelCell(ch('off', 'off', 'off')).state, 'todo')
  assert.equal(channelCell([...ch('live', 'live', 'live'), { key: 'googleVacationRentals', label: 'Google', state: 'failed' }]).state, 'done')
})
t('a past call that nobody ticked is not done', () => assert.equal(read({ callDone: false, callAt: '2026-12-20T15:00:00Z' }).call.state, 'doing'))
t('paperwork only owners track the paperwork, the business model and the portal', () => {
  assert.deepEqual(progress({ cells: read({ paperworkOnly: true }) }), { done: 3, total: 3 })
  assert.deepEqual(progress({ cells: read({ paperworkOnly: true, listing: null }) }), { done: 1, total: 1 })
})
t('business model: none is to do, a percent off the agreement is a problem', () => {
  assert.equal(read().model.state, 'done'); assert.equal(read().model.value, '15%')
  assert.equal(read({ dealFee: 12 }).model.state, 'issue')
  assert.equal(read({ dealFee: null }, { model: '3711 N Ocean 10%' }).model.value, '10%')
  const none = read({ dealFee: 12 }, { model: '' }).model; assert.equal(none.state, 'todo'); assert.match(none.detail, /agreement says 12%/)
})
t('portal: the Friday email’s wording says what is left', () => { assert.equal(read({}, { portal: 'Turn on portal access' }).portal.state, 'todo'); assert.equal(read().portal.state, 'done') })
t('ticking never moves an owner or a to-do', () => {
  const T = (id, priority, due_date, status) => ({ id, priority, due_date, status, title: id })
  const before = [T('a', 'normal', null, 'open'), T('b', 'high', '2026-12-31', 'open'), T('c', 'normal', '2026-12-20', 'open')]
  const ids = xs => sortTodos(xs).map(x => x.id)
  assert.deepEqual(ids(before), ['b', 'c', 'a'])
  assert.deepEqual(ids(before.map(x => ({ ...x, status: 'done' }))), ids(before))
  assert.deepEqual(sortOwners([{ live: '', name: 'Z' }, { live: '2027-01-05', name: 'B' }, { live: '2026-12-20', name: 'C' }]).map(x => x.name), ['C', 'B', 'Z'])
  const g = (liveDate, live = false, inOnboarding = true) => ownerGroup({ inOnboarding, live, liveDate }, '2026-12-30')
  assert.deepEqual([g('2026-12-20'), g('2026-12-30'), g('2027-03-01'), g(''), g('2026-12-20', true), g('', false, false)], ['late', 'soon', 'setup', 'setup', 'live', 'other'])
})
t('the owner’s pages never read the internal steps', () => {
  const root = new URL('../../', import.meta.url), files = readdirSync(new URL('components/', root)).filter(f => /^Owner(Join|Overview)/.test(f)).map(f => 'components/' + f)
  for (const dir of ['app/join/', 'app/api/join/', 'app/portal/']) { let xs = []; try { xs = readdirSync(new URL(dir, root), { recursive: true }) } catch { /* not in this app */ } for (const f of xs) if (/\.tsx?$/.test(f)) files.push(dir + f) }
  assert.ok(files.length > 3)
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), /onboard-board/, f)
})
t('a mark wins, but an old "in progress" gives way to a done reading', () => {
  const m = s => ({ s, by: 'x', at: '2026-12-30T00:00:00Z' })
  assert.equal(withMark({ state: 'todo', detail: '' }, m('done')).state, 'done')
  assert.equal(withMark({ state: 'done', detail: '' }, m('issue')).state, 'issue')
  assert.equal(withMark({ state: 'done', detail: '' }, m('doing')).state, 'done')
  assert.equal(isMark('nope'), false)
})
t('order: soonest live date, then no date, then live homes', () => {
  const r = (name, liveDate, live = false) => ({ name, liveDate, live })
  assert.deepEqual(sortRows([r('L', '2026-12-01', true), r('N', ''), r('B', '2027-01-04'), r('A', '2026-12-20')]).map(x => x.name), ['A', 'B', 'N', 'L'])
})
t('common needs a majority', () => { assert.equal(common([175, 175, 200]), 175); assert.equal(common([1, 2]), null); assert.equal(common([]), null) })
t('a task lands on its home, else the owner’s first', () => {
  const rows = [{ key: 'a:u0', code: 'a', name: 'Salato 303' }, { key: 'a:u1', code: 'a', name: 'Salato 603' }]
  assert.equal(taskRow({ oo_code: 'a', property: 'Salato 603' }, rows), 'a:u1')
  assert.equal(taskRow({ oo_code: 'a', property: null }, rows), 'a:u0')
  assert.equal(taskRow({ oo_code: 'z', property: 'Salato 603' }, rows), null)
})
t('home names', () => { assert.equal(homeName('Icon Brickell 2510 - 2BR'), 'Icon Brickell 2510'); assert.equal(homeName('W Residences - 1406'), 'W Residences 1406'); assert.equal(homeName('Bunkhouse 1+2'), 'Bunkhouse 1+2') })
t('the onboarding code never reaches the browser', () => {
  const code = 'deadbeef012345', rows = [{ key: 'h1', ref: 'r1', code, name: 'Salato 603', owner: 'Sample', listingId: 'l1', liveDate: '', live: false, units: 1, cells: read() }]
  const out = forBrowser(rows, [{ id: 't1', owner_name: 'Sample', oo_code: code, property: null, title: 'x', status: 'open', due_date: null, assignee: null }])
  assert.equal(JSON.stringify(out).includes(code), false); assert.equal(out.tasks[0].row, 'h1'); assert.equal(forBrowser(rows, null).tasks, null)
})
t('due groups', () => { assert.equal(dueGroup('2026-12-29', '2026-12-30'), 'late'); assert.equal(dueGroup('2026-12-30', '2026-12-30'), 'today'); assert.equal(dueGroup('2027-01-06', '2026-12-30'), 'week'); assert.equal(dueGroup(null, '2026-12-30'), 'none') })
console.log('onboard-board: ' + n + ' passed')
