// node --experimental-strip-types lib/__tests__/onboard-board.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { B_STEPS, readSteps, withMark, channelCell, progress, sortRows, common, taskRow, dueGroup, isMark, homeName, forBrowser, homeGroup, sortTodos, STAGES, cleanWay, cleanDay, wayLine, stepOfTodo } from '../onboard-board-rules.ts'
import { detectLaunch, realText } from '../onboarding-launch.ts'
let n = 0; const t = (name, f) => { f(); n++ }
const ch = (a, v, b) => [{ key: 'airbnb2', label: 'Airbnb', state: a }, { key: 'homeaway2', label: 'Vrbo', state: v }, { key: 'bookingCom', label: 'Booking.com', state: b }]
const L = { ownerLinked: true, model: 'Standard 15%', portal: null, photos: 40, optimizedAt: '2026-12-20T15:00:00Z', fee: 175, feeLikeUnits: 175, taxOwn: null, taxAccount: 13, city: 'Miami', cityTax: null, channels: ch('live', 'live', 'live') }
const F = { dealFee: 15, agreement: true, w9: true, ach: true, paperworkOnly: false, detailsStep: 'done', suppliesStep: 'done', walkDone: '2026-12-10', photosStep: 'done', callAt: '', callDone: true, now: Date.parse('2026-12-30T15:00:00Z'), listing: L, launch: Object.fromEntries(['checkin', 'parking', 'trash', 'guidebook'].map(k => [k, { done: true, detail: 'In Guesty' }])), breezeway: true, pacerSent: '', pricelabs: null }
const read = (p = {}, l = {}) => readSteps({ ...F, ...p, listing: p.listing === null ? null : { ...L, ...l } })

t('everything Lighthouse can see reads done; the hidden steps wait for a person', () => {
  const c = read()
  assert.deepEqual(B_STEPS.filter(s => c[s.key].state !== 'done').map(s => s.key), ['approval', 'house_rules', 'pricelabs', 'automations'])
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
t('one checklist: 22 steps, each once, all in one of four parts', () => {
  assert.equal(B_STEPS.length, 22); assert.equal(new Set(B_STEPS.map(s => s.key)).size, 22)
  assert.deepEqual([...new Set(B_STEPS.map(s => s.stage))], STAGES.map(s => s.key))
  assert.deepEqual(Object.keys(read()).sort(), B_STEPS.map(s => s.key).sort())
})
t('the owner’s part, and an owner who is not asked for supplies', () => {
  assert.equal(read({ detailsStep: 'todo' }).details.state, 'todo'); assert.equal(read({ detailsStep: 'doing' }).details.state, 'doing')
  assert.equal(read({ suppliesStep: 'na' }).supplies.state, 'na'); assert.equal(read({ suppliesStep: '' }).supplies.state, 'todo')
})
t('guest-facing steps read from Guesty; no listing leaves them to do', () => {
  for (const k of ['checkin', 'parking', 'trash', 'guidebook']) { assert.equal(read()[k].state, 'done'); assert.equal(read({ launch: null })[k].state, 'todo') }
  assert.equal(realText('TBD', 2), false); assert.equal(realText('  coming soon ', 5), false)
  const l = { id: 'x', checkInNotes: 'Pick up the fob at the front desk after 4 PM', parking: 'tbd', trash: 'Chute by the elevator', portal: { state: 'draft' } }
  assert.deepEqual(['checkin', 'parking', 'trash', 'guidebook'].map(k => detectLaunch(k, l).done), [true, false, true, false])
  assert.doesNotMatch(detectLaunch('checkin', l).detail, /fob/)
})
t('what’s in the way: cleaned, and empty means nothing', () => {
  assert.equal(cleanWay({ text: '  ' }, 'a', ''), null); assert.equal(cleanWay(null, 'a', ''), null)
  assert.deepEqual(cleanWay({ text: ' Building \n certificate ', who: 'Ryan', follow: '2027-02-31' }, 'a', 'z'), { text: 'Building certificate', who: 'Ryan', follow: '', by: 'a', at: 'z' })
  assert.equal(cleanDay('2027-01-04'), '2027-01-04'); assert.equal(cleanDay('2027-13-01'), ''); assert.equal(cleanDay({}), '')
})
t('the line under a home: the team’s, else a problem step, else the next step', () => {
  const next = { text: 'Hold the onboarding call', who: 'us' }, way = { text: 'Certificate', who: 'Ryan', follow: '', by: '', at: '' }
  const bad = read({}, { channels: ch('live', 'failed', 'live') })
  assert.equal(wayLine({ way, cells: bad, live: false }, next).text, 'Certificate')
  assert.match(wayLine({ way: null, cells: bad, live: false }, next).text, /^Airbnb, Vrbo and Booking.com: Failed/)
  assert.deepEqual(wayLine({ way: null, cells: read(), live: false }, next), { text: next.text, who: 'Us', follow: '', from: 'next' })
  assert.equal(wayLine({ way: null, cells: bad, live: true }, next), null); assert.equal(wayLine({ way, cells: bad, live: true }, null).who, 'Ryan')
})
t('only a to-do that just repeats a step goes with it', () => {
  assert.equal(stepOfTodo('Schedule photos after the rugs and furniture are in'), 'photos'); assert.equal(stepOfTodo('Walk the unit'), 'walk')
  assert.equal(stepOfTodo("Schedule Bill's onboarding call once the listing is up"), 'call'); assert.equal(stepOfTodo('Create and build the listing with the shared photos'), 'optimized')
  for (const x of ['Order the supplies from the walk-through', 'Retake the photos', 'Send photos of the leak', 'Place the TV credenza in the living room', 'Check the leak above the shower', 'Walk the owner through the portal', 'Schedule a call with the building']) assert.equal(stepOfTodo(x), null, x)
})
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
t('ticking never moves a home or a to-do', () => {
  const T = (id, due_date, status) => ({ id, due_date, status, title: id })
  const before = [T('a', null, 'open'), T('b', '2026-12-31', 'open'), T('c', '2026-12-20', 'open')], ids = xs => sortTodos(xs).map(x => x.id)
  assert.deepEqual(ids(before), ['c', 'b', 'a']); assert.deepEqual(ids(before.map(x => ({ ...x, status: 'done' }))), ids(before))
  const g = (liveDate, live = false) => homeGroup({ live, liveDate }, '2026-12-30')
  assert.deepEqual([g('2026-12-20'), g('2026-12-30'), g('2027-03-01'), g(''), g('2026-12-20', true)], ['late', 'soon', 'soon', 'none', 'live'])
})
t('the owner’s pages never read the internal steps', () => {
  const root = new URL('../../', import.meta.url), files = readdirSync(new URL('components/', root)).filter(f => /^Owner(Join|Overview)/.test(f)).map(f => 'components/' + f)
  for (const dir of ['app/join/', 'app/api/join/', 'app/portal/']) { let xs = []; try { xs = readdirSync(new URL(dir, root), { recursive: true }) } catch { /* not in this app */ } for (const f of xs) if (/\.tsx?$/.test(f)) files.push(dir + f) }
  assert.ok(files.length > 3)
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), /onboard-board|OnboardingHome/, f)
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
