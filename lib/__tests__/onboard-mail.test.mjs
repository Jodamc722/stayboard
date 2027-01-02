// node lib/__tests__/onboard-mail.test.mjs
// ONBOARDING BY EMAIL (lib/onboard-mail-rules.ts): what is read, what is pulled out, what is asked for, who is answered.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../onboard-mail-rules.ts')
const { ONBOARD_ADDRESS, MARK, SALES_TEAM, INTRO_TEAM, AREA_SUPERVISORS, areaOf, introCc, introHtml, readyForIntro, likelyDupes, decideRecord, streetKey, skipReason, parseIntake, missingOf, answerRecipients, answerSubject, answerHtml, cleanOnboardState } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const H = (o = {}) => ({ from: 'Ryan Cassidy <ryan@stay-hospitality.com>', to: 'jon@stay-hospitality.com', cc: ONBOARD_ADDRESS, deliveredTo: '', subject: 'On-Boarding New Ft Lauderdale Property', autoSubmitted: '', precedence: '', messageId: '<a@x>', references: '', inReplyTo: '', ...o })

// What is read
eq('Ryan copying the address is read', skipReason(H()), '')
eq('Jon forwarding it is read', skipReason(H({ from: 'jon@stay-hospitality.com', to: ONBOARD_ADDRESS, cc: '', subject: 'Fwd: On-Boarding' })), '')
eq('a bcc is read', skipReason(H({ cc: '', deliveredTo: ONBOARD_ADDRESS })), '')
eq('Ryan replying all to our answer with the details is read', skipReason(H({ subject: 'Re: Onboarding: On-Boarding New Ft Lauderdale Property' })), '')
ok('mail not sent to the address is left alone', !!skipReason(H({ cc: '' })))
ok('our own answer is left alone', !!skipReason(H({ from: 'jon@stay-hospitality.com', subject: 'Onboarding: On-Boarding New Ft Lauderdale Property' })))
ok('anything carrying our mark is left alone', !!skipReason(H(), 'hi\n' + MARK))
ok('an owner writing in is left alone', !!skipReason(H({ from: 'Bruce <forbes7000@gmail.com>' })))
ok('an out-of-office is left alone', !!skipReason(H({ autoSubmitted: 'auto-replied' })))
ok('the review address is a different address', !!skipReason(H({ cc: 'jon+review@stay-hospitality.com' })))

// What is pulled out
const x = parseIntake('Here: {"is_onboarding":true,"owners":[{"name":"Bruce Forbes","email":"Forbes7000@gmail.com","phone":"(541) 219-2800"},{"name":"Ryan Cassidy","email":"ryan@stay-hospitality.com"}],"entity":"Bunkhouse Holdings, LLC","property":"101 SE 23rd Street","address":"101 SE 23rd Street, Fort Lauderdale, FL 33316","units":2,"unit_labels":[],"fee":"15%","live_date":"","agreement_file":"Agreement.pdf","agreement_signed":true,"sales_name":"Ryan Cassidy","sales_email":"ryan@stay-hospitality.com","needs":"Linen quote, photos, listings.","notes":"Starts 12/8/2026."}')
eq('the owner, lower-cased email', x.owners[0], { name: 'Bruce Forbes', email: 'forbes7000@gmail.com', phone: '(541) 219-2800' })
eq('Stay people are never owners', x.owners.length, 1)
eq('a fee written as 15% is 15', x.fee, 15)
eq('two units', x.units, 2)
ok('signed', x.agreementSigned === true)
eq('no guessed date', x.liveDate, '')
eq('rubbish is empty, not a crash', parseIntake('no json here').owners, [])
eq('a silly fee is dropped', parseIntake('{"fee": 150}').fee, null)
eq('a silly unit count is dropped', parseIntake('{"units": 0}').units, null)

// What is asked for
const all = { ownerName: 'Bruce', ownerEmail: 'b@x.com', ownerPhone: '1', address: '101 SE 23rd', units: 2, fee: 15, liveDate: '2027-01-15', agreement: true }
eq('nothing missing', missingOf(all), [])
eq('live date and agreement asked for', missingOf({ ...all, liveDate: '', agreement: false }).length, 2)
ok('the fee is asked for when absent', missingOf({ ...all, fee: null }).some(m => /fee/i.test(m)))

// Who is answered
eq('the salesperson on the deal, Jon and the address copied', answerRecipients('Jon McGill <jon@stay-hospitality.com>', 'ryan@stay-hospitality.com'), { to: ['ryan@stay-hospitality.com'], cc: ['jon@stay-hospitality.com', ONBOARD_ADDRESS] })
eq('no salesperson named: whoever on the team sent it', answerRecipients('Nick <nicholas@stay-hospitality.com>', ''), { to: ['nicholas@stay-hospitality.com'], cc: ['jon@stay-hospitality.com', ONBOARD_ADDRESS] })
eq('an owner named as "sales" is never answered', answerRecipients('Jon <jon@stay-hospitality.com>', 'forbes7000@gmail.com').to, ['jon@stay-hospitality.com'])
eq('subject', answerSubject('Fwd: On-Boarding New Property'), 'Onboarding: On-Boarding New Property')
eq('subject not doubled', answerSubject('Re: Onboarding: On-Boarding New Property'), 'Onboarding: On-Boarding New Property')
ok('Ryan and Nick are the sales team', SALES_TEAM.includes('ryan@stay-hospitality.com') && SALES_TEAM.includes('nicholas@stay-hospitality.com'))

// The answer
const html = answerHtml({ action: 'created', ownerName: 'Bruce <Forbes>', property: '101 SE 23rd', link: 'https://x/owner-onboarding/abc', missing: ['The live date'], filled: [], agreementAdded: true, salesFirst: 'Ryan' })
ok('names are escaped', html.includes('Bruce &lt;Forbes&gt;'))
ok('asks for what is missing', html.includes('The live date') && /reply all/i.test(html))
ok('carries the mark so it is never read back', html.includes(MARK))
ok('says the welcome went out and who was copied', /Welcome email sent.*forbes7000@gmail\.com.*Copied: ryan/.test(answerHtml({ action: 'created', ownerName: 'B', property: '', link: '', missing: [], filled: [], agreementAdded: true, salesFirst: 'Ryan', intro: { sent: true, to: 'forbes7000@gmail.com', cc: ['ryan@stay-hospitality.com'] } })))
ok('a drafted welcome says it waits for Jon', /Welcome email drafted.*forbes7000@gmail\.com.*Jon to approve and send/.test(answerHtml({ action: 'created', ownerName: 'B', property: '', link: '', missing: [], filled: [], agreementAdded: true, salesFirst: 'Ryan', intro: { sent: false, drafted: true, to: 'forbes7000@gmail.com', cc: ['ryan@stay-hospitality.com'] } })))
ok('nothing says the welcome goes out by itself', !/goes out from Jon/.test(answerHtml({ action: 'created', ownerName: 'B', property: '', link: '', missing: ['Owner email'], filled: [], agreementAdded: false, salesFirst: 'Ryan' })))
const heldMail = answerHtml({ action: 'created', ownerName: 'B', property: '', link: '', missing: [], filled: [], agreementAdded: true, salesFirst: 'Ryan', intro: { sent: false, held: ['Check: Salato is at 305 Briny Ave, Pompano Beach in Guesty.'] } })
ok('a held welcome lists what to check', /these need checking.*Salato is at 305 Briny/.test(heldMail))
ok('a held welcome never says everything is in', !/Everything we need is in/.test(heldMail))
ok('a failed welcome says so', /could not be prepared/.test(answerHtml({ action: 'updated', ownerName: 'B', property: '', link: '', missing: [], filled: [], agreementAdded: false, salesFirst: 'Nick', intro: { sent: false, error: 'no Google' } })))

// The welcome email to the owner (Jon, 2026-12-08)
eq('Fort Lauderdale is Broward', areaOf('101 SE 23rd Street, Fort Lauderdale, FL 33316'), 'broward')
eq('Brickell is Miami', areaOf('Icon Brickell, 495 Brickell Ave'), 'miami')
eq('Boynton has no supervisor on the roster', areaOf('Boynton Beach, FL'), '')
const cc = introCc('101 SE 23rd Street, Fort Lauderdale', 'jon@stay-hospitality.com', 'forbes7000@gmail.com')
ok('Ryan, Nick and Eric are copied', INTRO_TEAM.every(x => cc.includes(x)))
ok('Bernadette is copied and Karla is not (Jon, 2026-12-18: Karla off on the 28th)', cc.includes('bernadette@stay-hospitality.com') && !cc.includes('karla@stay-hospitality.com'))
ok('the Broward supervisor is copied', AREA_SUPERVISORS.broward.every(x => cc.includes(x)) && !AREA_SUPERVISORS.miami.some(x => cc.includes(x)))
ok('only staff on the copy line, never the owner or Jon himself', !cc.includes('forbes7000@gmail.com') && !cc.includes('jon@stay-hospitality.com'))
eq('Miami gets the Miami supervisor', introCc('Brickell, Miami', 'jon@stay-hospitality.com', 'x@y.com').filter(x => !INTRO_TEAM.includes(x)), AREA_SUPERVISORS.miami)
ok('sent only with name, email and signed agreement', readyForIntro({ ownerName: 'Bruce', ownerEmail: 'b@x.com', agreement: true, introSent: false }))
ok('not without the agreement', !readyForIntro({ ownerName: 'Bruce', ownerEmail: 'b@x.com', agreement: false, introSent: false }))
ok('never twice', !readyForIntro({ ownerName: 'Bruce', ownerEmail: 'b@x.com', agreement: true, introSent: true }))
ok('not without an email', !readyForIntro({ ownerName: 'Bruce', ownerEmail: '', agreement: true, introSent: false }))
ok('the welcome body is escaped and linked', introHtml('Hi <b>\n\nhttps://x.com/join/abc').includes('&lt;b&gt;') && introHtml('see https://x.com/join/abc').includes('<a href="https://x.com/join/abc">'))
ok('the sales answer never goes to the owner even when copied', !answerRecipients('Ryan <ryan@stay-hospitality.com>', 'ryan@stay-hospitality.com').cc.concat(answerRecipients('Ryan <ryan@stay-hospitality.com>', 'ryan@stay-hospitality.com').to).some(x => /gmail/.test(x)))

// State
ok('on from the start', cleanOnboardState(null).on === true)
ok('off stays off', cleanOnboardState({ on: false }).on === false)

// No duplicate owners (Jon, 2026-12-08)
const rows = [
  { code: 'a1', ownerName: 'Bruce Forbes', property: '101 SE 23rd Street (Bunkhouse)', email: 'forbes7000@gmail.com' },
  { code: 'b2', ownerName: 'Maria Lopez', property: 'Icon Brickell 2304', address: '495 Brickell Ave, Miami', email: 'maria@x.com' },
  { code: 'c3', ownerName: 'Old Owner', property: '101 SE 23rd St', archived: true },
]
eq('street key ignores St/Street and the city', streetKey('101 SE 23rd Street, Fort Lauderdale, FL 33316'), streetKey('101 SE 23rd St (Bunkhouse)'))
const bruce = { owners: [{ name: 'Bruce Forbes', email: 'forbes7000@gmail.com', phone: '' }], address: '101 SE 23rd Street, Fort Lauderdale, FL 33316', property: '' }
const d1 = likelyDupes(rows, bruce)
ok('same email and address is a sure match', d1.length === 1 && d1[0].code === 'a1' && d1[0].sure)
ok('archived onboardings are ignored', !d1.some(d => d.code === 'c3'))
eq('a sure match is updated, not duplicated', decideRecord({ threadCode: '', pending: [], answer: '', dupes: d1 }), { kind: 'use', code: 'a1' })
const byName = likelyDupes(rows, { owners: [{ name: 'Bruce  forbes', email: 'bruce@other.com', phone: '' }], address: '', property: '' })
ok('same name, other email: asks', byName.length === 1 && !byName[0].sure && decideRecord({ threadCode: '', pending: [], answer: '', dupes: byName }).kind === 'ask')
ok('same building, a different named owner: added (condos have many owners)', likelyDupes(rows, { owners: [{ name: 'Someone Else', email: 's@e.com', phone: '' }], address: '495 Brickell Avenue, Miami FL', property: '' }).length === 0)
const byStreet = likelyDupes(rows, { owners: [], address: '495 Brickell Avenue, Miami FL', property: '' })
ok('an address with no owner named: asks', byStreet.length === 1 && byStreet[0].code === 'b2' && decideRecord({ threadCode: '', pending: [], answer: '', dupes: byStreet }).kind === 'ask')
eq('Southeast and SE are the same street', streetKey('101 Southeast 23rd Street, Fort Lauderdale'), streetKey('101 SE 23rd St'))
const second = likelyDupes(rows, { owners: [{ name: 'Bruce Forbes', email: 'forbes7000@gmail.com', phone: '' }], address: '900 Las Olas Blvd', property: '' })
ok('same owner, different property: asks, never folds it in', second.length === 1 && !second[0].sure && /different address/.test(second[0].why))
eq('a brand new owner is added', decideRecord({ threadCode: '', pending: [], answer: '', dupes: likelyDupes(rows, { owners: [{ name: 'New Person', email: 'n@p.com', phone: '' }], address: '1 Ocean Dr', property: '' }) }), { kind: 'create' })
eq('"same" uses the one asked about', decideRecord({ threadCode: '', pending: ['b2'], answer: 'same', dupes: byStreet }), { kind: 'use', code: 'b2' })
eq('"new" adds it', decideRecord({ threadCode: '', pending: ['b2'], answer: 'new', dupes: byStreet }), { kind: 'create' })
eq('no answer yet keeps asking', decideRecord({ threadCode: '', pending: ['b2'], answer: '', dupes: byStreet }).kind, 'ask')
const askMail = answerHtml({ action: 'none', ownerName: '', property: '', link: '', missing: ['Owner phone'], filled: [], agreementAdded: false, salesFirst: 'Ryan', dupes: [{ ownerName: 'Bruce Forbes', property: '101 SE 23rd', link: 'https://x/owner-onboarding/a1', why: 'same owner name' }] })
ok('the ask names the match and asks same/new', /may already be in Owner onboarding/.test(askMail) && /"same"/.test(askMail) && /"new"/.test(askMail))
ok('the ask does not ask for details or promise a welcome', !/Owner phone/.test(askMail) && !/welcome email/i.test(askMail))
eq('the reader passes the answer through', parseIntake('{"dup_answer":"same"}').dupAnswer, 'same')

// NEW OWNER ADDED goes to the team, the salespeople, Eric and the area supervisor (Jon, 2026-12-14)
{
  const nc = R.newOwnerCc('12 Main St, Fort Lauderdale, FL', ['setup@example.com'], 'sender@example.com', ['Team1@example.com', 'setup@example.com', 'sender@example.com'])
  ok('team list kept (lowercased)', nc.includes('team1@example.com'))
  ok('salespeople copied', SALES_TEAM.every(x => nc.includes(x)))
  ok('Eric copied', nc.includes('eric@stay-hospitality.com'))
  ok('Broward supervisor copied', AREA_SUPERVISORS.broward.every(x => nc.includes(x)) && !AREA_SUPERVISORS.miami.some(x => nc.includes(x)))
  ok('never the To person or the sender', !nc.includes('setup@example.com') && !nc.includes('sender@example.com'))
  eq('each once', nc.length, new Set(nc).size)
  const mia = R.newOwnerCc('1 Brickell Ave, Miami, FL', [], '')
  ok('Miami supervisor copied', AREA_SUPERVISORS.miami.every(x => mia.includes(x)) && !AREA_SUPERVISORS.broward.some(x => mia.includes(x)))
  const pb = R.newOwnerCc('Boynton Beach, FL', [], '')
  ok('no supervisor outside the two markets', ![...AREA_SUPERVISORS.miami, ...AREA_SUPERVISORS.broward].some(x => pb.includes(x)))
  ok('unknown address still copies sales and Eric', pb.length === SALES_TEAM.length + 1)
}

console.log(`onboard-mail: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
