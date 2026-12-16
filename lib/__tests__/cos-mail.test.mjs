// node lib/__tests__/cos-mail.test.mjs
// THE CHIEF OF STAFF EMAIL (lib/cos-mail-rules.ts): what is read, who is answered, what lands on the desk.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../cos-mail-rules.ts')
const { COS_ADDRESS, COS_MAILBOX, MARK, MAX_ATTACH, MAX_ATTACH_BYTES, EMPTY_COS_STATE, addressedToCos, dmarcPass, skipReason, readableAttachments, answerTo, answerSubject, parseRoute, scrub, deskRow, answerHtml, cleanCosState } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const H = (o = {}) => ({ from: 'Pat Lee <pat@stay-hospitality.com>', to: COS_ADDRESS, cc: '', bcc: '', deliveredTo: '', subject: 'AC out at the beach unit', autoSubmitted: '', precedence: '', messageId: '<a@x>', references: '', inReplyTo: '', ...o })
const PASS = ['mx.google.com; dkim=pass header.i=@stay-hospitality.com; spf=pass; dmarc=pass (p=NONE) header.from=stay-hospitality.com']

// Ships off
eq('ships off', EMPTY_COS_STATE.on, false)
eq('a junk state stays off', cleanCosState({ on: 'yes' }).on, false)

// What is read
eq('a verified team email to eve@ is read', skipReason(H(), PASS), '')
eq('a cc to eve@ is read', skipReason(H({ to: 'jon@stay-hospitality.com', cc: COS_ADDRESS }), PASS), '')
eq('a bcc (delivered-to) is read', skipReason(H({ to: 'x@stay-hospitality.com', deliveredTo: COS_ADDRESS }), PASS), '')
ok('addressedToCos is case blind', addressedToCos(H({ to: 'EVE@Stay-Hospitality.com' })))
ok('mail not to eve@ is left alone', !!skipReason(H({ to: 'jon@stay-hospitality.com' }), PASS))
ok('an outsider is left alone', /not from the team/.test(skipReason(H({ from: 'Someone <someone@gmail.com>' }), PASS)))
ok('a forged team sender without dmarc=pass is left alone', /verified/.test(skipReason(H(), ['mx.google.com; spf=fail; dmarc=fail'])))
ok('no Authentication-Results at all is left alone', /verified/.test(skipReason(H(), [])))
const T = 'pat@stay-hospitality.com'
ok('Gmail pass for our domain counts', dmarcPass(PASS, T))
ok('dmarc=passed is not dmarc=pass', !dmarcPass(['mx.google.com; dmarc=passed header.from=stay-hospitality.com'], T))
ok('a forged pass below a real fail is refused', !dmarcPass(['mx.google.com; spf=fail; dmarc=fail (p=NONE) header.from=stay-hospitality.com', 'mx.google.com; dmarc=pass header.from=stay-hospitality.com'], T))
ok('a pass not written by Gmail is refused', !dmarcPass(['evil.example; dmarc=pass header.from=stay-hospitality.com'], T))
ok('a pass for another domain is refused', !dmarcPass(['mx.google.com; dmarc=pass (p=NONE) header.from=evil.com'], T))
ok('a forged pass below a real fail is left alone', /verified/.test(skipReason(H(), ['mx.google.com; dmarc=fail header.from=stay-hospitality.com', PASS[0]])))
ok('our own answer is left alone', !!skipReason(H({ subject: 'Re: Chief of Staff: AC out' }), PASS))
ok('anything carrying our mark is left alone', !!skipReason(H(), PASS, 'hello\n' + MARK))
ok('a no-reply sender is left alone', !!skipReason(H({ from: 'noreply@stay-hospitality.com' }), PASS))
ok('an auto-submitted message is left alone', !!skipReason(H({ autoSubmitted: 'auto-replied' }), PASS))
ok('a list message is left alone', !!skipReason(H({ precedence: 'bulk' }), PASS))
ok('an Aryeo delivery is left alone', /photo/.test(skipReason(H({ from: 'Aryeo <orders@aryeo.com>' }), PASS)))
ok('a SwiftPix delivery is left alone', /photo/.test(skipReason(H({ from: 'deliveries@swiftpix.com' }), PASS)))
ok('mail from eve@ itself is left alone', !!skipReason(H({ from: COS_ADDRESS }), PASS))

// Attachments
const P = (o) => ({ filename: 'a.pdf', mimeType: 'application/pdf', size: 1000, attachmentId: 'x', inline: false, ...o })
eq('PDFs and images are read', readableAttachments([P(), P({ filename: 'b.jpg', mimeType: 'image/jpeg' })]).take.length, 2)
eq('a Word file is not read', readableAttachments([P({ filename: 'a.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })]).take.length, 0)
eq('too big is not read', readableAttachments([P({ size: MAX_ATTACH_BYTES + 1 })]).take.length, 0)
eq('inline logos are not read', readableAttachments([P({ filename: 'logo.png', mimeType: 'image/png', inline: true })]).take.length, 0)
eq('at most MAX_ATTACH', readableAttachments(Array.from({ length: 7 }, () => P())).take.length, MAX_ATTACH)

// Who hears back
eq('the team sender, Jon copied', answerTo('Pat Lee <pat@stay-hospitality.com>'), { to: ['pat@stay-hospitality.com'], cc: [COS_MAILBOX] })
eq('Jon alone when Jon wrote it', answerTo('jon+x@stay-hospitality.com'), { to: [COS_MAILBOX], cc: [] })
eq('never an outsider', answerTo('someone@gmail.com'), { to: [COS_MAILBOX], cc: [] })
eq('the subject is tagged once', answerSubject('Re: Chief of Staff: AC out'), 'Chief of Staff: AC out')

// The model's answer
const r = parseRoute('Sure: {"kind":"task","lane":"Properties","title":"AC out at Unit 4","summary":"Pat says the AC is out. Door code: 482913.","priority":"now"}')
eq('lane is read case blind', r && r.lane, 'properties')
eq('priority now', r && r.priority, 'now')
ok('codes are scrubbed from the summary', r && !/482913/.test(r.summary))
// Bea (Jon, 2026-12-16): a billables email lands on her desk, in Billables
eq('billing lane → Bea, Billables area', (() => { const x = parseRoute('{"lane":"billing","title":"Invoice from the AC vendor for 1205"}'); const d = deskRow(x, 'pat@stay-hospitality.com', ''); return [x.lane, d.agent, d.area] })(), ['billing', 'billing', 'billables'])
ok('the route prompt lists Bea', R.ROUTE_PROMPT.includes('billing (Bea · Billables)'))
eq('an unknown lane goes to Jon', parseRoute('{"lane":"ceo","title":"Something big"}').lane, 'jon')
eq('an owner handoff is kept', parseRoute('{"kind":"owner_handoff","lane":"sales","title":"New owner, 2 units"}').kind, 'owner_handoff')
eq('junk is refused', parseRoute('no json here'), null)
eq('a blank title is refused', parseRoute('{"lane":"data","title":""}'), null)
ok('long digit runs are scrubbed', !/4111/.test(scrub('card 4111 1111 1111 1111')))
ok('wifi values are scrubbed', !/hunter2/.test(scrub('wifi: hunter2')))
ok('a short door code is scrubbed', !/4821/.test(scrub('door code is 4821 at Eden 2103')))
ok('a lockbox code is scrubbed', !/5530/.test(scrub('lockbox 5530')))
ok('a door code in the model title is scrubbed', !/4821/.test(parseRoute('{"lane":"properties","title":"Door 4821# not working at Eden","summary":"door code is 4821"}').title + parseRoute('{"lane":"properties","title":"Door 4821# not working at Eden","summary":"door code is 4821"}').summary))

// The desk row
const row = deskRow(r, 'Pat Lee', 'https://mail.google.com/mail/u/0/#all/abc')
eq('desk row agent', row.agent, 'properties')
eq('desk row state', row.state, 'next')
eq('desk row source', row.source, 'cos_mail')
ok('desk row names the sender', /Pat Lee/.test(row.detail))
eq('only a Gmail link is kept', deskRow(r, 'Pat', 'javascript:alert(1)').link, null)

// The answer
const html = answerHtml({ first: 'Pat', route: r, forwarded: false })
ok('answer names the lane', /Properties/.test(html))
ok('answer carries the mark', html.includes(MARK))
ok('answer escapes', !/<script/.test(answerHtml({ first: '<script>', route: null, forwarded: false })))
ok('forwarded handoff says onboarding', /onboarding/.test(answerHtml({ first: 'Pat', route: r, forwarded: true })))

console.log(`cos-mail: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
