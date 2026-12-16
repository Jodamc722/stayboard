// node lib/__tests__/building-licenses.test.mjs
const R = await import('../building-licenses-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))
eq('US date', R.toDate('12/1/2027'), '2027-12-01')
eq('ISO date', R.toDate('2026-10-12'), '2026-10-12')
eq('bad date', R.toDate('13/40/2026'), null)
eq('remind 60 days before', R.remindOn({ expires_on: '2027-12-01', remind_days: 60 }), '2027-10-02')
eq('ok far out', R.status({ expires_on: '2027-12-01', remind_days: 60 }, '2026-12-10').status, 'ok')
eq('renew inside window', R.status({ expires_on: '2027-12-01', remind_days: 60 }, '2027-10-15').status, 'renew')
eq('expired', R.status({ expires_on: '2027-12-01', remind_days: 60 }, '2027-12-02').status, 'expired')
eq('no expiry', R.status({ expires_on: null, remind_days: 60 }, '2027-12-02').status, 'no-expiry')
const L = (o = {}) => ({ building: 'Test Bldg', license_type: 'Motel', issuer: null, license_number: 'X1', licensee: null, units_covered: 10, issued_on: null, expires_on: '2027-12-01', last_inspection_on: null, last_inspection_result: null, source_link: null, notes: null, remind_days: 60, active: true, reminded_for: null, ...o })
ok('no reminder before window', !R.needsReminder(L(), '2027-10-01'))
ok('reminder on window day', R.needsReminder(L(), '2027-10-02'))
ok('reminder once per expiry', !R.needsReminder(L({ reminded_for: '2027-12-01' }), '2027-10-20'))
ok('renewed license reminds again', R.needsReminder(L({ reminded_for: '2026-12-01', expires_on: '2026-12-31' }), '2026-12-10'))
ok('retired never reminds', !R.needsReminder(L({ active: false }), '2027-11-01'))
{ const c = R.cleanLicense({ building: 'Test Bldg', license_type: 'Motel', license_number: 'MOT1', units_covered: '24', issued_on: '10/12/2026', expires_on: '12/1/2027', last_inspection_on: '12/10/2026', source_link: 'javascript:alert(1)' })
  ok('clean ok', c.ok && c.row.expires_on === '2027-12-01' && c.row.units_covered === 24 && c.row.remind_days === 60 && c.row.source_link === null) }
ok('needs building', !R.cleanLicense({ license_type: 'Motel' }).ok)
ok('bad date refused', !R.cleanLicense({ building: 'B', license_type: 'Motel', expires_on: 'soon' }).ok)
ok('remind days capped', !R.cleanLicense({ building: 'B', license_type: 'Motel', remind_days: 900 }).ok)
eq('title', R.reminderTitle(L()), 'Renew Test Bldg Motel license X1 before 2027-12-01')

// ── THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). Badge from the expiration date and today (Eastern), the sort, units licensed vs operated.
const T = '2026-12-16'
eq('badge: expired the day after', R.licenseBadge({ expires_on: '2026-12-15' }, T), { badge: 'expired', days: -1 })
eq('badge: 17 West expired 10/1/2026 is 76 days ago', R.licenseBadge({ expires_on: '2026-10-01' }, T), { badge: 'expired', days: -76 })
eq('badge: the day it expires is still expiring', R.licenseBadge({ expires_on: T }, T), { badge: 'expiring', days: 0 })
eq('badge: 90 days out is expiring', R.licenseBadge({ expires_on: '2027-03-16' }, T).badge, 'expiring')
eq('badge: 91 days out is current', R.licenseBadge({ expires_on: '2027-03-17' }, T).badge, 'current')
eq('badge: Eden 12/1/2027 is current', R.licenseBadge({ expires_on: '2027-12-01' }, T), { badge: 'current', days: 350 })
eq('badge: no expiration is unverified', R.licenseBadge({ expires_on: null }, T), { badge: 'unverified', days: null })
eq('badge: marked unverified wins over a past date', R.licenseBadge({ expires_on: '2026-12-01', force_unverified: true }, T), { badge: 'unverified', days: -15 })
eq('badge: marked unverified wins over a future date', R.licenseBadge({ expires_on: '2027-12-01', force_unverified: true }, T).badge, 'unverified')
eq('badge: bad date is unverified', R.licenseBadge({ expires_on: 'soon' }, T).badge, 'unverified')
{ const rows = [
    { building: 'Eden', expires_on: '2027-12-01' }, { building: 'Rustic', expires_on: null }, { building: 'Pelican', expires_on: '2026-12-01' },
    { building: '17WEST', expires_on: '2026-10-01' }, { building: 'Soon', expires_on: '2027-01-10' }, { building: 'Stay', expires_on: '2026-12-01', force_unverified: true },
  ]
  eq('sort: expired (longest past first), expiring, unverified, current', R.sortLicenses(rows, T).map(r => r.building), ['17WEST', 'Pelican', 'Soon', 'Stay', 'Rustic', 'Eden']) }

const LS = (building, unit, address = '', status = 'active', license_number = null, nickname = null) => ({ building, unit, nickname: nickname || building + ' ' + unit, address, license_number, status })
const eden = Array.from({ length: 25 }, (_, i) => LS('Eden', String(i + 1))).concat([LS('Eden', '99', '', 'inactive')])
{ const c = R.coveredListings({ building: 'Eden', count_by: 'building' }, eden)
  eq('covered: active listings of the building only', c.length, 25)
  eq('units: Eden 24 licensed vs 25 operated is a mismatch', R.unitCheck({ units_covered: 24 }, c), { operated: 25, licensed: 24, state: 'over', mismatch: true, notOnLicense: [] }) }
eq('units: equal is a match', R.unitCheck({ units_covered: 6 }, Array.from({ length: 6 }, (_, i) => LS('Hendricks', String(i + 1)))).state, 'match')
{ const u = R.unitCheck({ units_covered: 9 }, Array.from({ length: 8 }, (_, i) => LS('906', String(i + 2))))
  eq('units: fewer than licensed is fine', [u.state, u.mismatch], ['under', false]) }
eq('units: no licensed count is unknown', R.unitCheck({ units_covered: null }, [LS('X', '1')]).state, 'unknown')
{ const p = [1, 2, 3, 4, 5, 8].map(n => LS('Pelican', String(n), '3208 Northeast 9th Street')).concat([6, 7, 9, 10].map(n => LS('Pelican', String(n), '3204 Northeast 9th Street')))
  const a = R.unitCheck({ units_covered: 5 }, R.coveredListings({ building: 'Pelican', count_by: 'address', scope_address: '3204' }, p))
  const b = R.unitCheck({ units_covered: 5 }, R.coveredListings({ building: 'Pelican', count_by: 'address', scope_address: '3208' }, p))
  eq('units: Pelican 3204 is 4 of 5', [a.operated, a.mismatch], [4, false])
  eq('units: Pelican 3208 is 6 of 5, a mismatch', [b.operated, b.mismatch], [6, true]) }
{ const u = R.unitCheck({ units_covered: 8, licensed_units: '1-6, 8, 9' }, [2, 3, 4, 5, 6, 7, 8, 9].map(n => LS('906', String(n))))
  eq('units: 906 DWE list leaves out unit 7', [u.notOnLicense, u.mismatch, u.state], [['7'], true, 'over']) }
eq('units: unit from the nickname when Guesty has none', R.unitOf({ unit: null, nickname: '906/7 - Studio' }), '7')
eq('unit list parses ranges and leading zeros', R.parseUnitList('01, 2;3-5 7a'), ['1', '2', '3', '4', '5', '7A'])
{ const all = [LS('Elser', '1', '', 'active', 'DWE1621389'), LS('PT', '2', '', 'active', 'dwe1621389'), LS('PT', '3', '', 'inactive', 'DWE1621389'), LS('Capri', '4')]
  eq('covered: by Guesty license number (the collective)', R.coveredListings({ building: 'Stay collective', license_number: 'DWE1621389', count_by: 'guesty_number' }, all).length, 2) }

eq('next due: soonest first', R.nextDue({ expires_on: '2026-12-01', followup_inspection_on: '2027-02-15', correction_due: '2027-02-15', balcony_cert_due: '2027-02-17' }, T).map(d => d.what + ' ' + d.days),
  ['License renewal -15', 'Correct violations by 61', 'Follow-up inspection on or after 61', 'Balcony re-certification 63'])
eq('DBPR link: the verify search unless the row has its own page', [R.dbprLink({ dbpr_url: null }), R.dbprLink({ dbpr_url: 'https://x.test/a' })], [R.DBPR_VERIFY_URL, 'https://x.test/a'])

// Reminders: 60 days before (once per expiry), weekly while expired, nothing when the row's reminders are off.
const now = Date.parse('2026-12-16T15:00:00Z')
eq('reminder: expired, never nagged', R.reminderStep(L({ expires_on: '2026-12-01' }), T, now), 'expired')
eq('reminder: expired, nagged 3 days ago waits', R.reminderStep(L({ expires_on: '2026-12-01', nagged_at: '2026-12-13T15:00:00Z' }), T, now), null)
eq('reminder: expired, nagged a week ago nags again', R.reminderStep(L({ expires_on: '2026-12-01', nagged_at: '2026-12-09T15:30:00Z' }), T, now), 'expired')
eq('reminder: off sends nothing', R.reminderStep(L({ expires_on: '2026-12-01', reminders_on: false }), T, now), null)
ok('reminder: off also stops the 60-day one', !R.needsReminder(L({ reminders_on: false }), '2027-10-15'))
eq('reminder: 60 days before', R.reminderStep(L({ expires_on: '2027-02-14' }), T, now), 'renew')
eq('reminder: 61 days before waits', R.reminderStep(L({ expires_on: '2027-02-15' }), T, now), null)
eq('reminder: no expiry sends nothing', R.reminderStep(L({ expires_on: null }), T, now), null)
eq('reminder: retired sends nothing', R.reminderStep(L({ expires_on: '2026-12-01', active: false }), T, now), null)
{ const m = R.reminderText(L({ expires_on: '2026-10-01', building: '17WEST', license_type: 'Hotel', license_number: 'HOT2329460', responsible_name: 'Ryan' }), 'expired', T, 'https://x.test/licenses')
  eq('reminder text: to the responsible person and Jon', m.to, ['Ryan', 'Jon (agent desk)'])
  eq('reminder title', m.title, '17WEST Hotel license HOT2329460 expired 76 days ago (2026-10-01)') }
eq('reminder text: says when nobody is responsible', R.reminderText(L(), 'renew', T, '').to[0], 'no responsible person set')

// The edit form: the new fields are checked, and a save that does not send them (the Property FAQ form) leaves them alone.
{ const c = R.cleanLicense({ building: 'Pelican', license_type: 'Transient Apartment', count_by: 'address', scope_address: '3204', correction_due: '2/15/2027', reminders_on: false, force_unverified: 'true', responsible_email: 'A@B.CO' })
  ok('extra fields saved', c.ok && c.row.count_by === 'address' && c.row.correction_due === '2027-02-15' && c.row.reminders_on === false && c.row.force_unverified === true && c.row.responsible_email === 'a@b.co') }
{ const c = R.cleanLicense({ building: 'Eden', license_type: 'Motel' })
  ok('FAQ save does not touch the new columns', c.ok && !('reminders_on' in c.row) && !('open_violations' in c.row) && !('count_by' in c.row)) }
ok('count by address needs the address', !R.cleanLicense({ building: 'P', license_type: 'T', count_by: 'address', scope_address: '' }).ok)
ok('bad count_by refused', !R.cleanLicense({ building: 'P', license_type: 'T', count_by: 'everything' }).ok)
ok('document links must be https', !R.cleanLicense({ building: 'P', license_type: 'T', license_doc_url: 'http://x.test/a.pdf' }).ok)
ok('bad responsible email refused', !R.cleanLicense({ building: 'P', license_type: 'T', responsible_email: 'ryan' }).ok)
console.log(`building-licenses: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
