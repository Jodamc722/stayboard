// node lib/__tests__/owner-onboard-emails.test.mjs
// THE ONBOARDING EMAILS FOR SEVERAL UNITS, AND PAPERWORK ONLY (Jon, 2026-12-09).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const W = await import('../owner-onboard-where.ts')
const O = await import('../owner-onboard.ts')
const R = await import('../owner-onboard-remind.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }

// TVLTL as it is on the link: Surfside, the first unit blank, then "Surfside 2" … "Surfside 9"
const tv = { attach: { property: 'Surfside', unitLabel: 'Surfside 1' }, home: { unit: '' }, more: [2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ unit: 'Surfside ' + n })) }
const w = W.homeWhere(tv)
ok('9 units, not one', w.n === 9 && w.many && w.where === '9 units at Surfside')
ok('the property is not said twice', !/Surfside, unit Surfside/i.test(w.where + w.subject))
ok('subject names the count', w.subject === 'Surfside, 9 units')
ok('the units run as a range', w.range === 'Surfside 1 to 9' && w.labels[0] === 'Surfside 1' && w.labels[8] === 'Surfside 9')
ok('plural noun', w.noun === 'homes')
ok('to owners: homes, and the range without the property again', w.ownerWhere === '9 homes at Surfside' && w.shortRange === '1 to 9' && w.ownerSubject === 'Surfside, 9 homes')
ok('the property alone, for the paperwork-only subject', w.place === 'Surfside' && W.homeWhere({ attach: { property: 'Elser', unitLabel: '4' }, home: { unit: '4' } }).place === 'Elser')
ok('one unit: owner and team forms match', W.homeWhere({ attach: { property: 'Elser', unitLabel: '4' }, home: { unit: '4' } }).ownerWhere === 'Elser, unit 4')

ok('one unit: property then unit', W.homeWhere({ attach: { property: 'Elser', unitLabel: '4' }, home: { unit: '4' } }).where === 'Elser, unit 4')
ok('one unit that already names the property', W.homeWhere({ attach: { property: 'Surfside', unitLabel: 'Surfside 1' }, home: null }).where === 'Surfside 1')
ok('no unit: the property', W.homeWhere({ attach: { property: 'Elser', unitLabel: '' }, home: null }).where === 'Elser')
const aron = W.homeWhere({ attach: { property: '2023 Miami Road', unitLabel: '6 units (2023/1 to 2023/6)' }, home: null })
ok('a link that says "6 units" before the homes are in', aron.many && aron.where === '6 units at 2023 Miami Road' && aron.range === '2023/1 to 2023/6')
const bunk = W.homeWhere({ attach: { property: 'Bunkhouse', unitLabel: '2 units' }, home: { unit: '' }, more: [{ unit: '2' }] })
ok('"2 units" is not taken as the first unit\'s name', bunk.labels[0] === 'Unit 1' && bunk.range === 'Unit 1 and Unit 2')
ok('ranges: two, three, mixed', W.unitRange(['A', 'B']) === 'A and B' && W.unitRange(['PH1', 'PH2', 'PH3']) === 'PH1 to 3' && W.unitRange(['1', '3', '4']) === '1, 3 and 4')

// the welcome email names every unit
const custom = { ownerName: 'Taylor Levy (TVLTL, LLC)', ownerEmail: 't@x.com', ownerPhone: '', greeting: '', contact: O.DEFAULT_GM, from: 'gm', sales: O.DEFAULT_SALES, gm: O.DEFAULT_GM, askHome: true, askSupplies: true, askLinen: true, askPayout: true }
const intro = O.introEmail({ custom, ...tv }, 'https://x/join/c')
ok('intro: "your 9 homes at Surfside"', intro.body.includes('trusting us with your 9 homes at Surfside.'))
ok('intro: no "unit Surfside 1"', !/unit Surfside 1/.test(intro.body))
ok('intro: one unit reads as before', O.introEmail({ custom, attach: { property: 'Elser', unitLabel: '4' } }, 'https://x').body.includes('your home at Elser, unit 4.'))

// paperwork only: no onboarding-call email, reminders go on after live
const steps = O.OO_STEPS.map(s => ({ key: s.key, status: ['photos', 'listing'].includes(s.key) ? 'done' : 'todo', date: '', note: '' }))
const base = { steps, call: { at: '', link: '', note: '' }, callInvite: null, archived: false }
ok('full onboarding: call email owed', O.callInviteDue({ ...base, custom }) === true)
ok('paperwork only: never owed', O.callInviteDue({ ...base, custom: { ...custom, paperworkOnly: true } }) === false)
const liveSteps = O.OO_STEPS.map(s => ({ key: s.key, status: 'done', date: '', note: '' }))
const invited = new Date(Date.now() - 20 * 86400000).toISOString()
const live = { code: 'c', custom, steps: liveSteps, auth: { tokens: [], sent: [], ver: 1, invitedAt: invited }, owners: [], marks: {}, payout: null, entities: [] }
ok('full onboarding, live: no reminders', R.remindState(live).on === false)
ok('paperwork only, live, no W-9: reminders on', R.remindState({ ...live, custom: { ...custom, paperworkOnly: true } }).on === true)

ok('a unit label reads "Unit 4"', W.unitPhrase('4') === 'Unit 4')
ok('a count stays a count, never "Unit 2 units"', W.unitPhrase('2 units') === '2 units')
ok('lower-case word', W.unitPhrase('4', 'unit') === 'unit 4')
ok('empty stays empty', W.unitPhrase('') === '')
// Jon 12-11: from the GM only; the security line sits with the portal steps; no reply-all line when nobody is copied
const fromSales = O.introEmail({ custom: { ...custom, from: 'sales' }, attach: { property: 'Elser', unitLabel: '4' } }, 'https://x', '', true).body
ok('intro: a sales record still reads from the GM', fromSales.includes("I'm " + O.DEFAULT_GM.name) && !fromSales.includes(O.DEFAULT_SALES.name))
ok('intro: security line before the sign-in note', fromSales.indexOf('encrypted the moment') < fromSales.indexOf('separate email') && fromSales.indexOf('encrypted the moment') > fromSales.indexOf('Your owner portal:'))
ok('intro: reply-all line only when copied', fromSales.includes('reply-all') && !O.introEmail({ custom, attach: { property: 'Elser', unitLabel: '4' } }, 'https://x', '', false).body.includes('reply-all'))
console.log(`owner-onboard-emails: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
