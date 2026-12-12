// node lib/__tests__/bulletin-today.test.mjs — the Bulletin revamp's rules (2026-12-10).
const R = await import('../bulletin-today.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const T = (kind, o = {}) => ({ kind, status: 'created', listing: 'L1', ...o })

// deleted tasks never count
const today = [T('clean'), T('clean', { status: 'finished', finished_at: '2026-12-10T15:00:00Z' }), T('clean', { status: 'deleted' }), T('clean', { status: 'deleted', finished_at: '2026-12-10T15:00:00Z' }), T('inspection')]
const c = R.cleansToday(today)
ok('due skips deleted', c.due === 2, JSON.stringify(c))
ok('done skips deleted even when finished_at is set', c.done === 1)

// quick closes
ok('under 2 min by minutes', R.isQuickClose({ kind: 'maintenance', total_minutes: 1 }))
ok('under 2 min by timestamps', R.isQuickClose({ kind: 'maintenance', started_at: '2026-12-10T10:00:00Z', finished_at: '2026-12-10T10:01:30Z' }))
ok('a real repair is not quick', !R.isQuickClose({ kind: 'maintenance', total_minutes: 25 }))
const wins = R.winsOf({ fiveNow: 5, fivePrev: 3, cleansNow: today, cleansPrev: [], fixedNow: 4, fixedPrev: 6,
  maintNow: [T('maintenance', { status: 'finished', finished_at: 'x', total_minutes: 1 }), T('maintenance', { status: 'finished', finished_at: 'x', total_minutes: 40 }), T('maintenance', { status: 'deleted', finished_at: 'x', total_minutes: 40 })], maintPrev: [] })
ok('repairs drop quick closes and deleted', wins.find(w => w.key === 'repairs').now === 1)
ok('cleans turned this week', wins.find(w => w.key === 'cleans').now === 1)
ok('wins are bilingual', wins.every(w => w.label.en && w.label.es))

// by building
const units = [{ listing: 'L1', building: 'eden', arrival: true, departure: true }, { listing: 'L2', building: 'eden', arrival: false, departure: true }, { listing: 'L3', building: 'capri', arrival: true, departure: false }]
const bb = R.byBuilding(units, [...today, T('inspection', { listing: 'L3' }), T('clean', { listing: 'ZZ' })])
const eden = bb.find(b => b.building === 'eden')
ok('eden in/out/turns', eden.checkIns === 1 && eden.checkOuts === 2 && eden.sameDayTurns === 1)
ok('eden cleans exclude deleted', eden.cleansDue === 2 && eden.cleansDone === 1)
ok('inspections left by building', bb.find(b => b.building === 'capri').inspectionsLeft === 1 && eden.inspectionsLeft === 1)
ok('unmapped tasks go to Other, last', bb[bb.length - 1].building === 'unassigned' && bb[bb.length - 1].label === 'Other')
ok('labels', R.buildingLabel('17west') === '17 West' && R.buildingLabel('park-towers') === 'Park Towers' && R.buildingLabel('eden') === 'Eden')

// names
const staff = [{ name: 'Karla Valle' }, { name: 'Maribel Alvarez', agency: 'atlantic' }, { name: 'Jordan Perry' }, { name: 'Jordan Smith' }, { name: 'Opal Works Opal Works' }, { name: 'Old Timer', active: false }, { name: 'Mileidis Gonzalez', agency: 'opal' }]
const idx = R.firstNameIndex(staff)
const n1 = R.namedIn('Karla was amazing and Maribel left it spotless. Jordan helped too. karla again.', idx)
ok('in-house by first name', n1.some(x => x.who === 'Karla'))
ok('agency person credited as team', n1.some(x => x.who === 'Atlantic team') && !n1.some(x => x.who === 'Maribel'))
ok('ambiguous first name skipped', !n1.some(x => x.who === 'Jordan'))
ok('no duplicates', n1.filter(x => x.who === 'Karla').length === 1)
ok('companies never become a name', !('opal' in idx) || idx['opal'] === undefined)
ok('inactive people skipped', !idx['old'])
const top = R.topCleaners([T('clean', { status: 'finished', finished_at: 'x', assignees: [{ name: 'Karla Valle' }] }), T('clean', { status: 'finished', finished_at: 'x', assignees: [{ name: 'Karla Valle' }, { name: 'Mileidis Gonzalez' }] }), T('clean', { status: 'deleted', finished_at: 'x', assignees: [{ name: 'Jordan Perry' }] }), T('clean', { status: 'finished', finished_at: 'x', assignees: [{ name: 'Opal Works Opal Works' }] })], staff)
ok('top cleaners: first names, agency as team, max 3', top[0].who === 'Karla' && top[0].n === 2 && top.some(t => t.who === 'Opal team') && top.length <= 3, JSON.stringify(top))
ok('deleted cleans earn nothing', !top.some(t => t.who === 'Jordan'))

// quotes
const q = R.cleanQuote('Loved it! Call me at +1 (305) 555-1234 or bo@x.com. The door code 4455 worked. See www.x.com great stay.')
ok('quote scrubs phone, email, link, code', !/555|@|www|4455/.test(q), q)
ok('long quote trimmed', R.cleanQuote('a '.repeat(300)).length <= 221)
ok('guest first name only', R.guestFirst('ana maria LOPEZ') === 'Ana' && R.guestFirst('') === 'A guest')

// needs a hand
const h = R.needsAHand({ arrivalsNotClean: [{ unit: 'Eden 2' }, { unit: 'Capri 101', checkIn: '3 PM' }, { unit: 'Nomad 4' }], inspectionsLeft: 4, oldIssues: [{ unit: 'Arya 2008', days: 3 }, { unit: 'Eden 1', days: 1 }] })
ok('max 3', h.length === 3)
ok('names a role and a time, no person', h[0].text.en === 'Eden 2: guest arrives today, clean not finished yet. Housekeeping to finish by 4 PM.', h[0].text.en)
ok('oldest issue as a fact', h.some(x => /Arya 2008: guest issue open 3 days/.test(x.text.en)))
ok('no blame words, EN and ES present', h.every(x => R.blameFree(x.text.en) && x.text.es))
ok('blameFree catches the words', !R.blameFree('cleaning failed') && !R.blameFree('task overdue') && !R.blameFree('missed call'))
ok('a fresh issue is not a need', !R.needsAHand({ arrivalsNotClean: [], inspectionsLeft: 0, oldIssues: [{ unit: 'X', days: 1 }] }).length)

// people
const people = [{ name: 'Ana Ruiz', hired_on: '2026-12-01' }, { name: 'Bo Old', hired_on: '2026-10-01' }, { name: 'Cy Next', birthday: '12-12' }, { name: 'Di Year', birthday: '1990-12-10' }, { name: 'Ed Gone', birthday: '12-11', active: false }, { name: 'Fi Jan', birthday: '01-02' }, { name: 'No Bday' }]
ok('new hires in 14 days', JSON.stringify(R.newHires(people, '2026-12-10').map(p => p.name)) === '["Ana"]')
const b = R.birthdaysSoon(people, '2026-12-10')
ok('birthdays: opt-in, active, today first', b[0].name === 'Di' && b[0].inDays === 0 && b.some(x => x.name === 'Cy' && x.inDays === 2) && !b.some(x => x.name === 'Ed'))
ok('birthday year never shown', b.every(x => /^\d\d-\d\d$/.test(x.md)))
ok('birthdays across the new year', R.birthdaysSoon(people, '2026-12-29').some(x => x.name === 'Fi' && x.inDays === 4))
ok('tip rotates and is bilingual', R.tipFor('2026-12-10').en && R.tipFor('2026-12-10').es && R.tipFor('2026-12-10') !== R.tipFor('2026-12-11'))
ok('tips have no blame words', R.TIPS.every(t => R.blameFree(t.en)))

// freshness, greeting, change
const now = Date.parse('2026-12-10T15:00:00Z')
const f = R.freshness([{ source: 'Breezeway', at: '2026-12-10T14:50:00Z' }, { source: 'Reservations', at: '2026-12-10T13:00:00Z' }], now)
ok('oldest source decides, stale past 45 min', f.oldest === 'Reservations' && f.stale)
ok('fresh when all recent', !R.freshness([{ source: 'a', at: '2026-12-10T14:40:00Z' }], now).stale)
ok('nothing known is stale', R.freshness([{ source: 'a', at: null }], now).stale)
ok('greeting', R.greeting(8).es === 'Buenos días, equipo' && R.greeting(14).en === 'Good afternoon, team')
ok('change text', R.changeText(5, 3) === '+2 vs last week' && R.changeText(2, 2) === 'same as last week' && R.changeText(1, 3, 'es') === '−2 vs semana pasada')
// reviews gate + answered today
ok('reviews live under 3 days', R.reviewsLive('2026-12-08T16:00:00Z', now) && !R.reviewsLive('2026-12-07T14:00:00Z', now) && !R.reviewsLive(null, now))
ok('no 5★ win while paused', !R.winsOf({ fiveNow: null, fivePrev: null, cleansNow: [], cleansPrev: [], fixedNow: 0, fixedPrev: 0, maintNow: [], maintPrev: [] }).some(w => w.key === 'five'))
const t0 = R.etStartMs('2026-12-10')
ok('ET midnight in winter', new Date(t0).toISOString() === '2026-12-10T05:00:00.000Z')
ok('ET midnight in summer', new Date(R.etStartMs('2026-07-01')).toISOString() === '2026-07-01T04:00:00.000Z')
const conv = [
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T14:05:00Z', last_responder: 'Amna Ijaz' },
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T14:05:00Z', last_responder: 'hook' },
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T13:00:00Z', last_responder: 'Amna Ijaz' },
  { last_guest_at: '2026-12-09T14:00:00Z', last_host_at: '2026-12-10T14:05:00Z', last_responder: 'Amna Ijaz' },
  { last_guest_at: '2026-12-10T14:00:00Z', last_host_at: '2026-12-10T14:05:00Z', last_responder: 'Hassan', awaiting: true },
]
ok('answered today: people only, after the guest, guest wrote today', R.answeredToday(conv, t0) === 1)
ok('shared first names get a last initial', (() => { const show = R.displayNames([{ name: 'Ana Ruiz' }, { name: 'Ana Gomez' }, { name: 'Bo Lee' }]); return show('Ana Ruiz') === 'Ana R.' && show('Bo Lee') === 'Bo' })())
ok('Spanish needs line uses debe', /debe terminar/.test(h[0].text.es))
// v2: whole-month birthdays (fake names)
{ const ppl = [{ name: 'Alpha One', birthday: '12-03' }, { name: 'Bravo Two', birthday: '1990-12-11' }, { name: 'Charlie Three', birthday: '01-02' }, { name: 'Delta Four', birthday: '12-25', active: false }]
  const m = R.birthdaysMonth(ppl, '2026-12-11')
  ok('month birthdays: this month, active, day order', m.map(x => x.day).join() === '3,11', JSON.stringify(m))
  ok('month birthdays: today flagged', m.find(x => x.day === 11).today === true && m.find(x => x.day === 3).today === false)
  ok('month birthdays: no year', m.every(x => /^\d{2}-\d{2}$/.test(x.md))) }

console.log(`bulletin-today: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
