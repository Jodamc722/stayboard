// node lib/__tests__/portal-rules.test.mjs
//
// PORTAL BUILDINGS (Jon, 2026-12-21, Icon Brickell Tower 3). Two promises are pinned here: nothing is
// ever emailed to a portal building, and a registered guest whose booking moves or cancels comes back
// to the desk. Plain node, no deps.
const R = await import('../portal-rules.ts')
const E = await import('../reservation-emails.ts')

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)
const NOW = '2026-12-28T15:00:00.000Z'

// ── settings ──
const icon = E.mergeProperties(null).find(p => p.id === 'icon')
ok('icon ships as a portal building', E.isPortal(icon) && icon.enabled && icon.autoCreate)
eq('icon has nobody to email', [icon.to, icon.cc], ['', ''])
ok('icon survives a stored blob saved before it existed', E.isPortal(E.mergeProperties({ properties: [{ id: 'elser', to: 'a@b.com' }] }).find(p => p.id === 'icon')))
ok('icon matches both listings', ['Icon Brickell 2806 - 1BR', 'Icon Brickell 2510 - 2BR'].every(nickname => E.matchesProperty(icon, { nickname })))
ok('icon does not catch another Brickell unit', !E.matchesProperty(icon, { nickname: 'Domus Brickell Park 4', building: 'Domus' }))
eq('only icon is a portal by default', [...E.portalIds(E.mergeProperties(null))], ['icon'])
ok('a building saved before this change stays on email', E.mergeProperties([{ id: 'crosby', name: 'The Crosby', to: 'x@y.com' }]).find(p => p.id === 'crosby').tellBy === 'email')
eq('login line: saved text kept and trimmed, blank by default', [E.mergeProperties([{ id: 'icon', portalLogin: ' Ask the desk ' }]).find(x => x.id === 'icon').portalLogin, E.mergeProperties(null).find(x => x.id === 'icon').portalLogin], ['Ask the desk', ''])
eq('no link is said out loud', E.configProblems(icon), ['no portal link yet'])
eq('link: https kept', E.cleanPortalUrl('https://portal.example.com/login'), 'https://portal.example.com/login')
eq('link: bare host gets https', E.cleanPortalUrl('portal.example.com'), 'https://portal.example.com/')
for (const bad of ['javascript:alert(1)', 'http://portal.example.com', 'data:text/html,x', 'https://user:pw@portal.example.com', 'not a link', '']) eq('link refused: ' + bad, E.cleanPortalUrl(bad), '')

// ── names and fields ──
eq('lead guest is the start', R.portalNames({ guest_name: 'Ana Ruiz', guest_names: null }), ['Ana Ruiz'])
eq('one per line, repeats dropped', R.portalNames({ guest_name: 'x', guest_names: 'Ana Ruiz\n\n leo  ruiz \nANA RUIZ' }), ['Ana Ruiz', 'leo ruiz'])
eq('guest total', [R.guestTotal({ adults: 2, children: 1 }), R.guestTotal({ adults: null, children: null })], [3, null])
const base = { unit_no: '2806', listing_id: 'L1', arrival_date: '2027-01-05', departure_date: '2027-01-09', guest_name: 'Ana Ruiz', guest_phone: '', adults: 2, sent_at: null, portal_registered: null, portal_change: null }
eq('fields in portal order, empty phone left out', R.portalFields(base, 'note').map(f => f.key), ['unit', 'names', 'arrival', 'departure', 'notes'])
eq('dates as a US form takes them', R.portalFields(base, '').filter(f => /al|dep/.test(f.key)).map(f => f.value), ['01/05/2027', '01/09/2027'])

// ── the booking changes ──
const book = (o = {}) => ({ status: 'confirmed', listing_id: 'L1', unit: '2806', inBuilding: true, arrival: '2027-01-05', departure: '2027-01-09', phone: null, ...o })
const apply = (n, d) => ({ ...n, ...(d.patch || {}) })
const done = n => ({ ...n, sent_at: NOW, sent_by: 'KV', portal_registered: R.registeredFrom(n, 'KV', NOW), portal_change: null })
const act = (n, b) => R.decidePortal(n, b, NOW)

eq('unregistered, unchanged', act(base, book()).action, 'none')
eq('unregistered, cancelled: retired', act(base, book({ status: 'canceled' })).action, 'retire')
{ const d = act(base, book({ arrival: '2027-01-06', phone: '+1305' })); eq('unregistered, moved dates: corrected in place', [d.patch, d.reopened, d.rekey], [{ arrival_date: '2027-01-06', guest_phone: '+1305' }, false, true]) }
eq('booking not found: untouched', act(done(base), null).action, 'none')
eq('unknown status: untouched', act(done(base), book({ status: 'inquiry' })).action, 'none')

const reg = done(base)
eq('registered, unchanged', act(reg, book()).action, 'none')
{
  const d = act(reg, book({ departure: '2027-01-11' })), n = apply(reg, d)
  eq('registered, extended: back as update', [d.reopened, n.sent_at, R.portalTask(n), n.departure_date], [true, null, 'update', '2027-01-11'])
  eq('asked once', act(n, book({ departure: '2027-01-11' })).action, 'none')
  const back = apply(n, act(n, book()))
  eq('changed back before anyone acted: closed again', [back.sent_at, back.sent_by, back.portal_change, back.departure_date], [NOW, 'KV', null, '2027-01-09'])
  eq('updated in the portal: settled', act(done(n), book({ departure: '2027-01-11' })).action, 'none')
}
{
  const d = act(reg, book({ status: 'canceled' })), n = apply(reg, d)
  eq('registered, cancelled: back as remove, dates freed', [d.reopened, n.sent_at, R.portalTask(n), n.dupe_key], [true, null, 'remove', null])
  eq('cancel asked once', act(n, book({ status: 'canceled' })).action, 'none')
  const gone = done(n)
  ok('removal is recorded as a removal', gone.portal_registered.removed === true)
  eq('removed and still cancelled: settled', act(gone, book({ status: 'canceled' })).action, 'none')
  const again = apply(gone, act(gone, book()))
  eq('booking revived after removal: register afresh', [again.sent_at, again.portal_registered, R.portalTask(again)], [null, null, 'register'])
  const undo = act(n, book())
  eq('revived before removal: closed again with its key', [apply(n, undo).sent_at, undo.rekey], [NOW, true])
  eq('revived on new dates: update', R.portalTask(apply(n, act(n, book({ arrival: '2027-01-07', departure: '2027-01-12' })))), 'update')
}
{ const n = apply(reg, act(reg, book({ listing_id: 'L9', unit: 'Elser 1809', inBuilding: false }))); eq('moved to another building: remove, and that building can file', [R.portalTask(n), n.reservation_id, n.dupe_key], ['remove', null, null]) }
{ const n = apply(reg, act(reg, book({ listing_id: 'L2', unit: '2510' }))); eq('moved inside the building: update with the new unit', [R.portalTask(n), n.unit_no, n.listing_id], ['update', '2510', 'L2']) }

console.log(`portal-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
