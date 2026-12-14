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
// "B -stay" (Jon 2026-12-11): the security line is the small print after the signature, in both parts
ok('intro: security line last', fromSales.indexOf('encrypted the moment') > fromSales.indexOf('Best regards'))
ok('intro: reply-all line only when copied', fromSales.includes('reply-all') && !O.introEmail({ custom, attach: { property: 'Elser', unitLabel: '4' } }, 'https://x', '', false).body.includes('reply-all'))

// THE DESIGNED WELCOME (Jon, 2026-12-11): buttons and linked words, never a bare link in what the owner reads
const WE = await import('../owner-welcome-email.ts')
const visible = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
const one = O.introEmail({ custom, attach: { property: 'The Example', unitLabel: 'H1101' } }, 'https://lh.test/join/abc', 'https://lh.test/book/intro-call?o=abc', true)
ok('welcome html: both buttons, linked', one.html.includes('href="https://lh.test/join/abc?step=home"') && one.html.includes('href="https://lh.test/book/intro-call?o=abc"') && one.html.includes('Finish my home details') && one.html.includes('Schedule my call'))
ok('welcome html: no bare URL in visible text', !/https?:\/\/|lh\.test|vercel\.app/.test(visible(one.html).replace(/stay-hospitality\.com/g, '')))
ok('welcome html: unit as given, two steps, reply-all when copied', one.html.includes('The Example, unit H1101') && one.html.includes('1. Finish your home details') && one.html.includes('2. Schedule your call') && one.html.indexOf('Finish my home details') < one.html.indexOf('Schedule my call') && one.html.includes('reply-all'))
ok('welcome text part keeps the links', one.body.includes('https://lh.test/join/abc?step=home') && one.body.includes('Schedule your call') && one.body.includes('https://lh.test/book/intro-call?o=abc'))
const solo = O.introEmail({ custom, attach: { property: 'The Example', unitLabel: 'H1101' } }, 'https://lh.test/join/abc', '', false)
ok('welcome html: no call link, one step, no reply-all', !solo.html.includes('2. Schedule your call') && solo.html.includes('Your first step') && solo.html.includes('Finish my home details') && !solo.html.includes('Schedule my call') && !solo.html.includes('reply-all'))
const bad = WE.welcomeHtml({ first: '<b>x</b>', home: 'A & "B"', many: false, callLink: 'javascript:alert(1)', joinLink: 'https://ok.test/j', copied: false, gm: { name: 'Pat <i>', role: 'GM', phone: '(555) 123-4567', email: 'pat@x.test' } })
ok('welcome html: escapes names, drops a non-http link', !bad.includes('<b>x</b>') && bad.includes('A &amp; &quot;B&quot;') && !bad.includes('javascript:') && !bad.includes('Pat <i>'))
ok('tel links', WE.telHref('(954) 391-2116') === 'tel:+19543912116' && WE.telHref('1 954 391 2116') === 'tel:+19543912116' && WE.telHref('ext 12') === '')
const many = O.introEmail({ custom, ...tv }, 'https://lh.test/join/abc', '', false)
ok('welcome html: several homes', many.html.includes('9 homes at Surfside') && many.html.includes('each home') && many.html.includes('their first guests') && many.html.includes('homes go live') && !many.html.includes('its first guest'))
// THE LOOK JON PICKED ("B -stay"): inline styles only, hosted images from the links' own site, photo signature for Jon
ok('welcome html: no style block, no data images', !/<style/i.test(one.html) && !/src="data:/i.test(one.html))
ok('welcome html: logo and photo from the site', one.html.includes('src="https://lh.test/stay-logo-white.png"') && one.html.includes('alt="STAY HOSPITALITY"'))
const jonSig = O.introEmail({ custom: { ...custom, gm: O.DEFAULT_GM }, attach: { property: 'E', unitLabel: '4' } }, 'https://lh.test/join/abc')
ok('welcome html: Jon signs with his photo and phone', jonSig.html.includes('src="https://lh.test/sig-jon-mcgill.png"') && jonSig.html.includes('href="tel:+19543912116"') && jonSig.html.includes('Best regards,'))
ok('welcome html: bgcolor attributes (Gmail drops CSS backgrounds)', one.html.includes('bgcolor="#FBF7F4"') && one.html.includes('bgcolor="#ffffff"') && one.html.includes('bgcolor="#0A175F"'))
// Stay navy (Jon 12-11 "cohesive theme across"): navy bands, navy button with a white label, no gold anywhere.
ok('welcome html: navy colors', one.html.includes('#FBF7F4') && one.html.includes('#E6E1D6') && one.html.includes('bgcolor="#07185F"') && one.html.includes('#6D7480'))
ok('welcome html: no gold', !/#(?:D2B077|8C6D3A|6F5527|8a7440)/i.test(one.html + jonSig.html))
ok('withPhone overrides the signer number', O.introEmail(O.withPhone({ custom, attach: { property: 'E', unitLabel: '4' } }, '(555) 000-1111'), 'https://x').html.includes('(555) 000-1111') && O.withPhone({ custom }, '').custom === custom)
// subjects for multi-unit owners never say "Unit 2 units" (Bunkhouse, Miami Road)
for (const [p, l, want] of [['Bunkhouse', '2 units', 'Bunkhouse, 2 homes'], ['Miami Road', '6 units (1 to 6)', 'Miami Road, 6 homes']]) {
  const w = W.homeWhere({ attach: { property: p, unitLabel: l }, home: { unit: '' } })
  ok('subject for ' + l, w.ownerSubject === want && !/unit \d+ units/i.test(w.subject))
}
console.log(`owner-onboard-emails: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
