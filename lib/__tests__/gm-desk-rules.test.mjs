// node --experimental-strip-types lib/__tests__/gm-desk-rules.test.mjs
// GM DESK (Jon, 2026-12-23): who may change what, undo, masking, private mail, the two passes. Fake names only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../gm-desk-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const base = R.itemFromRow({ id: 'a1', kind: 'email', source_key: 'gmail:t1', bucket: 'needs_you', title: 'Pool heater quote', sender: 'Ann Test <ann@vendor.test>',
  what: 'Ann sent a quote for $1,250.', todo: 'Approve or decline', plan: '', status: 'open', contacts: ['ann@vendor.test', 'bob@vendor.test'],
  draft: { to: ['ann@vendor.test'], cc: [], subject: 'Re: Pool heater', body: 'Hi Ann, thanks for the quote of $1,250.' } })

// The model may change the words
let r = R.applyPatch('model', base, { 'draft.body': 'Hi Ann, thanks. The $1,250 quote works, please book it.' })
ok('model rewords the draft', r.ok && r.next.draft.body.includes('book it') && r.changes.length === 1)
r = R.applyPatch('model', base, { title: 'Heater', plan: '1. reply', owner: 'Ray', due: '2026-12-28' })
ok('model sets title, plan, owner, due', r.ok && r.changes.length === 4)
// ...but never approve, move piles or set amounts
for (const f of ['status', 'bucket', 'amount', 'approved', 'send']) { r = R.applyPatch('model', base, { [f]: 'ready' }); ok('model refused ' + f, !r.ok && r.why === R.JON_ONLY_WHY) }
r = R.applyPatch('model', base, { 'draft.body': 'Hi Ann, we can pay $900.' })
ok('model cannot add a new dollar figure', !r.ok && /\$900/.test(r.why))
r = R.applyPatch('model', base, { 'draft.cc': ['bob@vendor.test'] })
ok('model may cc an address already on the thread', r.ok)
r = R.applyPatch('model', base, { 'draft.to': ['ann@vendor.test', 'eve@other.test'] })
ok('model cannot add a new address', !r.ok && /eve@other.test/.test(r.why))
r = R.applyPatch('model', base, { title: 'x', status: 'ready' })
ok('a mixed patch is refused whole', !r.ok)
// Jon may do all of it
r = R.applyPatch('jon', base, { status: 'ready', bucket: 'close', amount: '$1,250.00', 'draft.to': ['eve@other.test'] })
ok('Jon approves, moves, sets amount and a new address', r.ok && r.next.status === 'ready' && r.next.amount === 1250 && r.next.draft.to[0] === 'eve@other.test')
eq('bad date refused', R.applyPatch('jon', base, { due: '2026-02-30' }).ok, false)
eq('bad address refused', R.applyPatch('jon', base, { 'draft.to': 'not an address' }).ok, false)
eq('empty title refused', R.applyPatch('jon', base, { title: '  ' }).ok, false)
eq('no-op refused', R.applyPatch('jon', base, { title: 'Pool heater quote' }).ok, false)

// Undo
r = R.applyPatch('model', base, { 'draft.body': 'New words for $1,250.' })
const v = { changes: r.changes, undone_at: null }
const u = R.undoPatch(r.next, v)
ok('undo puts it back', u.ok && u.next.draft.body === base.draft.body)
const later = R.applyPatch('jon', r.next, { 'draft.body': 'Even newer' })
ok('undo refused when changed since', !R.undoPatch(later.next, v).ok)
ok('undo refused twice', !R.undoPatch(r.next, { changes: r.changes, undone_at: '2026-12-23' }).ok)

// Masking
const m = R.maskSecrets('Wifi password: Sunny2024! and the account number 123456789 routing 021000021, card 4111 1111 1111 1111, PIN is 4821')
ok('password masked', !m.includes('Sunny2024'))
ok('account masked', !m.includes('123456789'))
ok('routing masked', !m.includes('021000021'))
ok('card masked', !m.includes('4111 1111'))
ok('PIN masked', !m.includes('4821'))
ok('IBAN masked', !R.maskSecrets('IBAN GB29 NWBK 6016 1331 9268 19').includes('9268'))
eq('plain text kept', R.maskSecrets('See you at 3 pm in unit 1205.'), 'See you at 3 pm in unit 1205.')
eq('money found', R.moneyIn('Pay $1,250.50 or USD 99'), [1250.5, 99])

// Private mail, matched before any AI
const list = R.cleanPrivateList({ senders: ['@hr-vendor.test', 'pat@x.test'], words: ['benefits'] })
ok('private by domain', R.isPrivateMail('HR <help@hr-vendor.test>', 'Hello', list))
ok('private by address', R.isPrivateMail('pat@x.test', 'Hi', list))
ok('private by default word', R.isPrivateMail('a@b.test', 'Payroll for Dec', list))
ok('private by own word', R.isPrivateMail('a@b.test', 'Open benefits', list))
ok('not private', !R.isPrivateMail('a@b.test', 'Pool heater', list))
ok('promotions are noise', R.noiseByLabel(['INBOX', 'CATEGORY_PROMOTIONS']) && !R.noiseByLabel(['INBOX']))

// The two passes
const s = R.readSort('```json\n{"bucket":"needs_you","title":"Quote","what":"A quote. Code is 4821#","todo":"Approve","plan":["Reply","Book"],"reply":true,"draft":"Hi Ann, password: hunter22"}\n```', 'fb')
ok('sort read', s && s.bucket === 'needs_you' && s.plan === 'Reply\nBook' && !s.draft.includes('hunter22'))
eq('bad bucket is no answer', R.readSort('{"bucket":"urgent"}', 'x'), null)
eq('noise has no todo', R.readSort('{"bucket":"noise","todo":"read it"}', 'x').todo, '')
let st = R.settle('close', { bucket: 'needs_you', what: 'There is an unpaid invoice.' })
ok('disagreement goes to the more urgent pile', st.bucket === 'needs_you' && st.audit.agreed === false)
ok('differ line', /Ready to close/.test(R.differLine({ bucket: 'needs_you', audit: { bucket: 'close', what: '', agreed: false } })))
st = R.settle('waiting', { bucket: 'waiting', what: '' })
ok('agreement', st.bucket === 'waiting' && st.audit.agreed && R.differLine({ bucket: 'waiting', audit: st.audit }) === '')
eq('no checker answer', R.settle('noise', null), { bucket: 'noise', audit: null })
eq('order', R.sortItems([{ bucket: 'noise', due: null, last_msg_at: '2', updated_at: '' }, { bucket: 'needs_you', due: null, last_msg_at: '1', updated_at: '' }]).map(x => x.bucket), ['needs_you', 'noise'])
eq('addresses', R.addressesIn('"Ann" <Ann@Vendor.test>, bob@vendor.test'), ['ann@vendor.test', 'bob@vendor.test'])
eq('receipt', R.receiptFor('jon', [{ field: 'status', before: 'open', after: 'ready' }]).what, 'marked Approved, not sent')

// Yes stays off while something is marked missing
const gap = R.itemFromRow({ ...base, draft: { ...base.draft, body: 'We can pay [Jon: amount] on Friday.' } })
ok('approve refused while [missing]', !R.applyPatch('jon', gap, { status: 'ready' }).ok)
ok('approve with the gap filled in the same patch', R.applyPatch('jon', gap, { 'draft.body': 'We can pay on Friday.', status: 'ready' }).ok)
ok('No is a status', R.applyPatch('jon', base, { status: 'no' }).ok)

// Sign-in and reset links (Vic, PR 619)
for (const u of ['https://lighthouse.test/join/AB12CD34/walk', 'https://example.test/reset?x=1', 'https://a.test/x?token=abc', 'https://air.test/l/aZ9_kQ2-pL7mN4xR8sT', 'https://g.test/p?code=77']) ok('link hidden ' + u, !R.maskSecrets('Open ' + u + ' now').includes(u.slice(8)) && R.maskSecrets('Open ' + u).includes('[link hidden]'))
eq('plain link kept', R.maskSecrets('See https://stay.test/about for more'), 'See https://stay.test/about for more')

// First-read fixes (12-23)
const empty = R.cleanPrivateList({})
ok('HR domain private with no setting', R.isPrivateMail('Benefits Team <benefits@gomonarch.com>', 'Your 2027 plan', empty))
ok('HR subdomain private', R.isPrivateMail('x@mail.gomonarch.com', 'hi', empty))
ok('benefits words private', R.isPrivateMail('a@b.test', 'Open enrollment closes Friday', empty))
ok('list is ready with defaults', R.privateListReady(empty) && !R.privateListReady({ senders: [], words: [] }))
ok('setting cannot remove the default', R.cleanPrivateList({ senders: ['@other.test'] }).senders.includes('@gomonarch.com'))
ok('machine by domain', R.isMachineMail('Breezeway <tasks@breezeway.io>') && R.isMachineMail('x@mail.cloudbeds.com'))
ok('machine by local part', R.isMachineMail('Bank <no-reply@bank.test>') && R.isMachineMail('notifications+abc@app.test'))
ok('a person is not machine', !R.isMachineMail('Ann Test <ann@vendor.test>') && !R.isMachineMail('support@vendor.test'))
ok('money still read', R.machineNeedsRead('Invoice #123 is past due') && R.machineNeedsRead('2 charges missing receipts') && !R.machineNeedsRead('New task assigned'))
eq('alert run is look into', [R.machineBucket(98), R.machineBucket(1)], ['look_into', 'notification'])
{ const nl = R.nowLineET(new Date('2026-12-23T22:06:00Z')); ok('now line in ET', nl.startsWith('Now: Wednesday, December 23, 2026') && nl.includes('5:06') && nl.endsWith('PM ET (2026-12-23)')) }
eq('reply skips Jon\'s own forward', R.replyTarget(['Ann <ann@vendor.test>', 'Jon <jon@stay.test>'], 'jon@stay.test'), ['ann@vendor.test'])
eq('no outside sender', R.replyTarget(['jon@stay.test'], 'jon@stay.test'), [])
ok('archived, no reply', R.archivedNoReply(['IMPORTANT'], 'ann@vendor.test', 'jon@stay.test') && !R.archivedNoReply(['INBOX'], 'ann@vendor.test', 'jon@stay.test') && !R.archivedNoReply([], 'jon@stay.test', 'jon@stay.test'))
eq('due read', R.readSort('{"bucket":"needs_you","due":"2026-12-28"}', 'x').due, '2026-12-28')
eq('bad due dropped', R.readSort('{"bucket":"needs_you","due":"Friday"}', 'x').due, null)
ok('prompt knows the time', /what time it is now/.test(R.SORT_PROMPT) && /has passed/.test(R.SORT_PROMPT))
const ll = R.lessonLines([{ kind: 'pile', sender: 'Ann <ann@vendor.test>', title: 'Pool quote', from: 'waiting', to: 'needs_you' }, { kind: 'no', sender: 'b@x.test', title: 'Ad', text: 'We never buy ads. Code 4821#' }, { kind: 'wording', sender: 'c@y.test', title: 't', text: 'Thanks, Ann. Friday works.' }])
ok('lessons', /vendor\.test/.test(ll) && /Waiting on someone|Waiting/.test(ll) && /never buy ads/.test(ll) && /Friday works/.test(ll) && !ll.includes('ann@'))
eq('no lessons, no text', R.lessonLines([]), '')
const today = '2026-12-23'
ok('recheck yesterday draft', R.needsRecheck({ status: 'open', private: false, kind: 'email', draft: { body: 'x' }, due: null, updated_at: '2026-12-22T15:00:00Z' }, today))
ok('no recheck today', !R.needsRecheck({ status: 'open', private: false, kind: 'email', draft: { body: 'x' }, due: null, updated_at: '2026-12-23T15:00:00Z' }, today))
ok('no recheck private or no draft', !R.needsRecheck({ status: 'open', private: true, kind: 'email', draft: { body: 'x' }, due: null, updated_at: '2026-12-20T15:00:00Z' }, today) && !R.needsRecheck({ status: 'open', private: false, kind: 'email', draft: null, due: null, updated_at: '2026-12-20T15:00:00Z' }, today))

// Audit cases (12-23): passed times and the Yes check. Fake text only.
const at9 = '2026-12-23T14:00:00Z' // 9 AM ET
ok('case 38: 1 PM fine at 9 AM', R.draftTimePassed('Happy to meet at 1 PM.', at9, new Date('2026-12-23T15:00:00Z')) === '')
ok('case 38: 1 PM stopped at 1:01 PM', R.draftTimePassed('Happy to meet at 1 PM.', at9, new Date('2026-12-23T18:01:00Z')).startsWith('1 PM'))
ok('case 2: today written yesterday', R.draftTimePassed('I will send the answers today.', '2026-12-22T15:00:00Z', new Date('2026-12-23T22:03:00Z')) === 'today')
ok('case 3: tomorrow two days ago', R.draftTimePassed('See you tomorrow at 9 AM.', '2026-12-20T15:00:00Z', new Date('2026-12-23T22:03:00Z')) === 'tomorrow')
ok('past month-day', R.draftTimePassed('The walk-through on Dec 18 works.', at9, new Date('2026-12-23T22:03:00Z')) === 'Dec 18')
ok('future date fine', R.draftTimePassed('Can we do Dec 30 at 1 PM?', at9, new Date('2026-12-23T22:03:00Z')) === '')
ok('weekday fine', R.draftTimePassed('How about Monday at 10 AM?', at9, new Date('2026-12-23T22:03:00Z')) === '')
ok('no times fine', R.draftTimePassed('Thanks, Ann.', at9, new Date('2026-12-23T22:03:00Z')) === '')
const yd = (body, to = ['ann@vendor.test'], at = at9) => R.yesProblem({ kind: 'email', draft: { to, cc: [], subject: 'Re: x', body, at } }, new Date('2026-12-23T18:01:00Z'))
ok('case 9: empty To refused', /who this goes to/.test(yd('Thanks.', [])))
ok('case 10: blank refused', /Fill in/.test(yd('Brands: [Jon: which brands]')))
ok('case 36: passed time refused', /has passed/.test(yd('1 PM works.')))
eq('clean draft ok', yd('Thanks, Ann. Dec 30 works.'), '')
ok('Jon rewrite restamps the draft', (() => { const r = R.applyPatch('jon', base, { 'draft.body': 'New words' }); return r.ok && r.next.draft.at && Date.parse(r.next.draft.at) > Date.now() - 5000 })())
ok('case 26: HR is not a private word', !R.isPrivateMail('inspector@city.test', 'HR inspection Friday', empty))
ok('case 27: bank numbers masked', !R.maskSecrets('Wire to account 123456789, routing 021000021').match(/123456789|021000021/))
ok('prompt: no invented opinions', /opinion/.test(R.SORT_PROMPT) && /THAT MESSAGE/.test(R.SORT_PROMPT))

// Vic, PR 621: a private related thread is left out
ok('related: HR sender left out', !R.relatedSafe(['Ann <ann@vendor.test>', 'Benefits <b@gomonarch.com>'], 'Re: your question', empty))
ok('related: pay subject left out', !R.relatedSafe(['ann@vendor.test'], 'Your pay stub for December', empty))
ok('related: normal thread kept', R.relatedSafe(['ann@vendor.test', 'jon@stay.test'], 'Pool heater quote', empty))

// Quick wins (12-23): what shows, what doesn't, reopen rules. Fake text only.
const V = (o) => R.deskView({ bucket: 'notification', title: '', sender: 'x@app.test', what: '', private: false, last_msg_at: new Date().toISOString(), kind: 'email', ...o }).view
eq('new device shows', V({ title: 'New device signed in to your account' }), 'needs_you')
eq('trusted device shows', V({ title: 'A new trusted device was added' }), 'needs_you')
eq('always allow shows', V({ title: 'Always allow was turned on' }), 'needs_you')
eq('time off shows', V({ title: 'Time off request from Pat' }), 'needs_you')
eq('time cards show', V({ title: 'Approve time cards for this week' }), 'needs_you')
eq('missing punch shows', V({ title: 'Missing punch for Lee' }), 'needs_you')
eq('overdue training shows', V({ title: 'Overdue required training' }), 'needs_you')
eq('payment failed shows', V({ title: 'Your payment failed' }), 'needs_you')
eq('one-time code hidden', V({ title: 'Your verification code', bucket: 'needs_you' }), 'filed')
eq('code number hidden', V({ title: '482913 is your sign-in code' }), 'filed')
eq('ad hidden even if sorted look into', V({ title: 'Webinar: grow your rentals', bucket: 'look_into' }), 'filed')
eq('our digest hidden', V({ title: 'Field Run for Dec 23', sender: 'Lighthouse <noreply@stay-hospitality.com>', bucket: 'waiting' }), 'filed')
eq('test mail hidden', V({ title: '[TEST] booking audit', bucket: 'waiting' }), 'filed')
eq('cleaning finished hidden', V({ title: 'Cleaning finished at Unit 5' }), 'filed')
eq('routine notification hidden', V({ title: 'Your receipt from Vendor' }), 'filed')
eq('waiting stays waiting', V({ title: 'Quote', bucket: 'waiting' }), 'waiting')
eq('look into is worth a look', V({ title: 'Market idea', bucket: 'look_into' }), 'worth')
eq('old look into drops', V({ title: 'Market idea', bucket: 'look_into', last_msg_at: new Date(Date.now() - 4 * 86400_000).toISOString() }), 'filed')
eq('private is one group', V({ private: true, bucket: 'needs_you' }), 'private')
ok('code mail detect', R.isCodeMail('Your one-time passcode') && !R.isCodeMail('Pool heater quote'))
ok('reopen on a person', R.reopensOn('Ann <ann@vendor.test>', 'jon@stay.test'))
ok('no reopen on machine', !R.reopensOn('Breezeway <no-reply@breezeway.io>', 'jon@stay.test'))
ok('no reopen on Jon', !R.reopensOn('Jon <jon@stay.test>', 'jon@stay.test'))
ok('done lesson', /needs no reply/.test(R.lessonLines([{ kind: 'done', sender: 'a@vendor.test', title: 'FYI' }])))
ok('recheck same-day passed time (hour old)', R.needsRecheck({ status: 'open', private: false, kind: 'email', bucket: 'needs_you', title: 'Confirm', todo: '', draft: { to: [], cc: [], subject: '', body: 'See you at 1 PM.', at: '2026-12-23T14:00:00Z' }, due: null, updated_at: '2026-12-23T14:00:00Z' }, '2026-12-23', new Date('2026-12-23T22:00:00Z')))
ok('no recheck within the hour', !R.needsRecheck({ status: 'open', private: false, kind: 'email', bucket: 'needs_you', title: 'Confirm', todo: '', draft: { to: [], cc: [], subject: '', body: 'See you at 1 PM.', at: '2026-12-23T21:30:00Z' }, due: null, updated_at: '2026-12-23T21:30:00Z' }, '2026-12-23', new Date('2026-12-23T22:00:00Z')))

// Live-row review (12-23, made-up text)
eq('approve employee timecards shows', V({ title: 'Reminder to approve employee timecards', sender: 'Payroll <do-not-reply@pay.test>' }), 'needs_you')
eq('paid failed payment stays closed', V({ title: 'Your payment failed', bucket: 'close' }), 'filed')
eq('needs you with no to-do is worth a look', V({ title: 'FYI from Ann', bucket: 'needs_you', todo: '', draft: null }), 'worth')
eq('needs you with a to-do stays', V({ title: 'Quote', bucket: 'needs_you', todo: 'Pick one', draft: null }), 'needs_you')
eq('our report filed', V({ title: 'Staff day report for Dec 22', sender: 'Jon <jon@stay-hospitality.com>', bucket: 'look_into' }), 'filed')
eq('our run filed', V({ title: 'Dec 23 maintenance run: two trips', sender: 'Jon <jon@stay-hospitality.com>', bucket: 'look_into' }), 'filed')
eq('guest form filed', V({ title: 'Guest registration form: Pat, Unit 1', sender: 'Care <support@stay-hospitality.com>', bucket: 'look_into' }), 'filed')
eq('our own real ask still shows', V({ title: 'Review 80 open time cards', sender: 'Jon <jon@stay-hospitality.com>', bucket: 'needs_you', todo: 'Review them' }), 'needs_you')
eq('time cards group', [R.groupKey('Review 80 open Miami time cards'), R.groupKey('Review 3 open timecards'), R.groupKey('Pool quote')], ['Time cards', 'Time cards', ''])

// Chat box, reminders, trackers, Completed (Jon 12-23 22:46Z). Made-up names.
{
  const today = '2026-12-23'
  eq('no day means tomorrow', R.clampDue('', today), { due: '2026-12-24', defaulted: true })
  eq('a passed day means tomorrow', R.clampDue('2026-12-01', today), { due: '2026-12-24', defaulted: true })
  eq('a future day is kept', R.clampDue('2026-12-28', today), { due: '2026-12-28', defaulted: false })
  eq('two working days from Thursday is Monday', R.addDays('2026-12-24', 2, true), '2026-12-28')
  eq('two days from Thursday is Saturday', R.addDays('2026-12-24', 2, false), '2026-12-26')
  const tr = R.itemFromRow({ id: 't1', kind: 'tracker', source_key: 'chat:x', bucket: 'needs_you', title: 'Building access for Sample Tower', sender: 'Your ask', status: 'open', due: '2026-12-24',
    questions: [{ id: 'q1aa', q: 'Who approves guests at the front desk?', who: 'Building office', answer: '' }, { id: 'q2bb', q: 'What is the gate code?', who: 'Pat Sample', answer: '' }] })
  eq('tracker reads its questions', tr.questions.map(q => q.id), ['q1aa', 'q2bb'])
  eq('tracker line', R.trackerLine(tr), '0 of 2 answered. Next follow-up: Dec 24')
  let r = R.applyPatch('model', tr, { questions: [] })
  ok('the model cannot touch questions', !r.ok)
  r = R.applyPatch('jon', tr, { questions: tr.questions.map(q => q.id === 'q2bb' ? { ...q, answer: '4821#' } : q) })
  ok('a code answer is never kept', r.ok && r.next.questions[1].answer === R.VAULT_ANSWER && !JSON.stringify(r.next).includes('4821'))
  ok('one answer does not close it', r.ok && r.next.status === 'open' && !!r.next.questions[1].answered_at)
  const half = r.next
  r = R.applyPatch('jon', half, { questions: half.questions.map(q => q.id === 'q1aa' ? { ...q, answer: 'The front desk manager' } : q) })
  ok('the last answer closes the tracker in the same change', r.ok && r.next.status === 'done' && r.changes.some(c => c.field === 'status'))
  eq('finish line for an answered tracker', R.finishLine(r.next, 'done'), 'Every question answered.')
  r = R.applyPatch('jon', tr, { questions: Array.from({ length: 31 }, (_, i) => ({ q: 'Q' + i })) })
  ok('at most 30 questions', !r.ok)
  r = R.applyPatch('jon', tr, { questions: [...tr.questions, { q: 'Who holds the garage key?', who: 'Pat Sample' }] })
  ok('a new question gets an id', r.ok && /^[a-z0-9]{4,16}$/.test(r.next.questions[2].id))
  r = R.applyPatch('jon', tr, { follow_every: 40 })
  ok('follow-up every 1 to 30 days', !r.ok)
  // Chasing: one draft per person, never the same person twice in a day
  const g = R.chaseGroups([...tr.questions, { id: 'q3cc', q: 'How many fobs?', who: 'Building office', drafted_at: null, asked_at: null, answer: '', source: '', answered_at: null }], today)
  eq('one group per person', g.map(x => [x.who, x.questions.length]), [['Building office', 2], ['Pat Sample', 1]])
  const drafted = tr.questions.map(q => q.who === 'Pat Sample' ? { ...q, drafted_at: '2026-12-23T15:00:00Z' } : q)
  eq('no second draft the same day', R.chaseGroups(drafted, today).map(x => x.who), ['Building office'])
  const d = R.chaseDraft('Building access', 'Pat Sample', [tr.questions[1]])
  ok('the draft has only their question and no figures', d.body.includes('gate code') && !d.body.includes('front desk') && d.body.startsWith('Hi Pat,'))
  // Where they show
  const rem = { kind: 'reminder', bucket: 'needs_you', title: 'Ask Eric about the KPI file', sender: 'Your ask', what: '', private: false, last_msg_at: null }
  eq('a reminder for later is coming up', R.deskView({ ...rem, due: '2026-12-28' }, new Date('2026-12-23T17:00:00Z')).view, 'coming')
  eq('a reminder on its day needs you', R.deskView({ ...rem, due: '2026-12-23' }, new Date('2026-12-23T17:00:00Z')).view, 'needs_you')
  eq('a reminder about a code mail still shows', R.deskView({ ...rem, title: 'Send the verification code to Pat', due: '2026-12-23' }, new Date('2026-12-23T17:00:00Z')).view, 'needs_you')
  // The chat's model answer
  eq('chat: reminder', R.readChat('{"type":"reminder","title":"Call the broker","due":"2026-12-28"}'), { type: 'reminder', title: 'Call the broker', due: '2026-12-28' })
  const t = R.readChat('{"type":"tracker","title":"Access","what":"Before arrival","due":"","questions":[{"q":"Fobs?","who":"Eric"},{"q":""}]}')
  ok('chat: tracker drops empty questions', t && t.type === 'tracker' && t.questions.length === 1 && t.due === null)
  const dr = R.readChat('{"type":"draft","kind":"email","title":"Email Ryan","what":"x","subject":"Renewal","body":"Hi Ryan,\\nIs it paid?\\nJon","plan":"","due":""}')
  ok('chat: draft', dr && dr.type === 'draft' && dr.ask.kind === 'email' && dr.ask.subject === 'Renewal')
  eq('chat: junk is refused', R.readChat('sure!'), null)
  ok('chat line says when no day was given', R.chatLine('reminder', 'Call the broker', '2026-12-24', true).startsWith('No day given'))
  eq('finish lines', [R.finishLine({ kind: 'email', questions: [] }, 'done'), R.finishLine({ kind: 'email', questions: [] }, 'ready'), R.finishLine({ kind: 'reminder', questions: [] }, 'done')], ['Closed, nothing sent.', 'Approved, not sent (sending is off).', 'Done.'])
}

// Review fixes (12-23): follow up on their own, no twins, approved is not finished, greetings, agent job lines
{
  const today = '2026-12-23'
  const tr = { kind: 'tracker', status: 'open', due: '2026-12-23', questions: [{ id: 'a1b2', q: 'Fobs?', who: 'Building office', answer: '' }] }
  ok('the scheduled run follows up on the day', R.chaseDueNow(tr, today))
  ok('not before the day', !R.chaseDueNow({ ...tr, due: '2026-12-24' }, today))
  ok('not when every question is answered', !R.chaseDueNow({ ...tr, questions: [{ ...tr.questions[0], answer: 'Two' }] }, today))
  ok('not when closed', !R.chaseDueNow({ ...tr, status: 'done' }, today))
  ok('not a reminder', !R.chaseDueNow({ ...tr, kind: 'reminder' }, today))
  eq('one key per tracker and person, whatever the day', [R.chaseKey('t1', 'Building Office'), R.chaseKey('t1', 'building office!')], ['chase:t1:building-office:', 'chase:t1:building-office:'])
  ok('an untouched draft is refreshed, an edited one is left', R.chaseRefreshable('open', 0) && !R.chaseRefreshable('open', 1))
  ok('an approved draft still waits: kept, never rewritten', R.CHASE_WAITING.includes('ready') && !R.chaseRefreshable('ready', 0))
  ok('a dropped or done draft no longer waits', !R.CHASE_WAITING.includes('no') && !R.CHASE_WAITING.includes('done'))
  ok('approved is not finished', !R.FINISHED.has('ready') && R.FINISHED.has('done') && R.FINISHED.has('no'))
  eq('approved reads as not sent', R.STATUS_LABEL.ready, 'Approved, not sent')
  eq('greetings', ['Pat Sample', 'Building office', 'Sample owner', 'HOA', 'pat@x.test', 'Eric'].map(R.greetName), ['Pat', '', '', '', '', 'Eric'])
  ok('an office gets "Hi,"', R.chaseDraft('Access', 'Building office', [{ q: 'Fobs?' }]).body.startsWith('Hi,\n'))
  eq('agent job line', R.opLine('guesty_listing_update', { listingId: 'x', set: { title: 'a', summary: 'b' }, amenitiesAdd: ['Pool'] }, 'Sample 306'), { title: 'Listing text or amenities updated: Sample 306', outcome: 'Changed title, summary, 1 amenity added. ' })
  ok('a Slack job never shows its text', !JSON.stringify(R.opLine('slack_post', { channel: 'C1', text: 'door code 4821 for Pat' }, '')).includes('4821'))
}

// 12-25 hotfix: a recheck updates and never inserts; once a day per thread; capped per run and per day.
ok('write: existing row updates', R.deskWrite(true, false) === 'update' && R.deskWrite(true, true) === 'update')
ok('write: new thread inserts', R.deskWrite(false, false) === 'insert')
ok('write: recheck with no row never inserts', R.deskWrite(false, true) === 'skip')
{
  const today = '2026-12-25', old = '2026-12-20T15:00:00Z'
  const mk = (n, extra = {}) => ({ title: 'Sample', bucket: 'needs_you', todo: 'Reply', status: 'open', private: false, kind: 'email', draft: { body: 'x' }, due: null, updated_at: old, source_key: 'gmail:t' + n, sender: 'Ann <ann@vendor.test>', ...extra })
  const items = Array.from({ length: 25 }, (_, i) => mk(i))
  const base = { people: new Set(), done: new Set(), tried: {}, senderAddrs: s => (s.match(/[\w.+-]+@[\w.-]+/g) || []).map(a => a.toLowerCase()) }
  const p1 = R.recheckPick(items, today, base)
  ok('pick: capped per run', p1.length === R.RECHECK_PER_RUN && p1[0] === 't0')
  const tried = Object.fromEntries(p1.map(id => [id, today]))
  const p2 = R.recheckPick(items, today, { ...base, tried })
  ok('pick: a thread tried today is not tried again', p2.length === R.RECHECK_PER_RUN && !p2.some(id => tried[id]))
  const full = Object.fromEntries(Array.from({ length: R.RECHECK_PER_DAY }, (_, i) => ['x' + i, today]))
  ok('pick: none once the day cap is used', R.recheckPick(items, today, { ...base, tried: full }).length === 0)
  const near = Object.fromEntries(Array.from({ length: R.RECHECK_PER_DAY - 3 }, (_, i) => ['x' + i, today]))
  ok('pick: only what is left of the day cap', R.recheckPick(items, today, { ...base, tried: near }).length === 3)
  ok('pick: skips threads read this run', !R.recheckPick(items, today, { ...base, done: new Set(['t0']) }).includes('t0'))
  ok('pick: today-updated item not picked', R.recheckPick([mk(1, { updated_at: new Date().toISOString() })], new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), base).length === 0)
  ok('pick: person who wrote brings an open item back', R.recheckPick([mk(2, { draft: null, updated_at: new Date().toISOString() })], today, { ...base, people: new Set(['ann@vendor.test']) }).length === 1)
  ok('pick: private never', R.recheckPick([mk(3, { private: true })], today, base).length === 0)
  ok('tried: only today kept', JSON.stringify(R.recheckTriedToday({ a: today, b: '2026-12-24', c: 5 }, today)) === JSON.stringify({ a: today }))
  ok('tried: junk is empty', Object.keys(R.recheckTriedToday(null, today)).length === 0 && Object.keys(R.recheckTriedToday([1], today)).length === 0)
}

// Simple desk (12-25): titles, one sentence, the main button, the read line, the tab. Fake names only.
{
  const base = { kind: 'email', draft: null, sender: 'Sam Sample <sam@owner.test>', title: 'Who pays for the new pillows', owner: null, amount: null, private: false }
  eq('title: reply', R.deskTitle({ ...base, draft: { to: ['sam@owner.test'], cc: [], subject: 'Re: pillows', body: 'Hi', at: '' } }), 'Who pays for the new pillows')
  eq('title: bill has the amount', R.deskTitle({ ...base, kind: 'bill', amount: 250, title: 'Unit B photos' }), 'Approve $250: Unit B photos')
  eq('title: plain', R.deskTitle(base), 'Who pays for the new pillows')
  eq('title: private', R.deskTitle({ ...base, private: true }), 'Private email')
  ok('title: under 60', R.deskTitle({ ...base, draft: { to: ['sam@owner.test'], cc: [], subject: 'Re: x', body: '', at: '' }, title: 'A very long subject line that keeps going and going past the limit' }).length <= 60)
  eq('title: reminder is its words', R.deskTitle({ ...base, kind: 'reminder', title: 'Call the pool company' }), 'Call the pool company')
  eq('sentence: first only', R.deskSentence('', 'Sam owns Unit A and has asked twice. He also said thanks.'), 'Sam owns Unit A and has asked twice.')
  eq('main: never Send while off', R.mainLabel({ ...base, draft: { to: ['a@b.test'], cc: [], subject: 'Re: x', body: 'y', at: '' } }), 'Approve reply')
  eq('main: Send only when on', R.mainLabel({ ...base, draft: { to: ['a@b.test'], cc: [], subject: 'Re: x', body: 'y', at: '' } }, true), 'Send reply')
  eq('main: bill', R.mainLabel({ ...base, kind: 'bill', amount: 250 }), 'Approve $250.00')
  eq('main: none for plain mail', R.mainLabel(base), '')
  const now = new Date('2026-12-25T05:00:00Z')
  ok('read: stale over an hour', R.readLine('2026-12-25T03:45:00Z', now).stale && /^Mail not read since/.test(R.readLine('2026-12-25T03:45:00Z', now).text))
  ok('read: fresh', !R.readLine('2026-12-25T04:30:00Z', now).stale && /^Mail read at/.test(R.readLine('2026-12-25T04:30:00Z', now).text))
  ok('read: never', R.readLine(null, now).stale)
  const it = { bucket: 'needs_you', title: 'Quote for the pool heater', sender: 'Ann <ann@vendor.test>', what: 'A quote.', private: false, last_msg_at: now.toISOString(), kind: 'email', todo: 'Reply', draft: null }
  eq('tab: needs you is For you', R.deskTab(it, now), 'you')
  eq('tab: waiting is Agents', R.deskTab({ ...it, bucket: 'waiting' }, now), 'agents')
  eq('tab: tracker is Agents', R.deskTab({ ...it, kind: 'tracker', questions: [] }, now), 'agents')
  eq('tab: private', R.deskTab({ ...it, private: true }, now), 'private')
  eq('tab: future reminder is Agents (comes back)', R.deskTab({ ...it, kind: 'reminder', due: '2026-12-30' }, now), 'agents')
  eq('tab: reminder due today is For you', R.deskTab({ ...it, kind: 'reminder', due: '2026-12-25' }, now), 'you')
}

// GM thread's live-row check (12-25): no repeats, bill amounts, archived prefix, false alerts, own runs, groups, past dates.
{
  const base = { kind: 'email', draft: null, sender: 'Tom Test <tom@vendor.test>', title: 'x', owner: null, amount: null, private: false }
  const dr = { to: ['tom@vendor.test'], cc: [], subject: 'Re: x', body: 'Hi', at: '' }
  eq('title: name already in title', R.deskTitle({ ...base, draft: dr, title: 'Tom chasing the pool quote' }), 'Tom chasing the pool quote')
  eq('title: verb already in title', R.deskTitle({ ...base, kind: 'bill', title: 'Approve the photo payment' }), 'Approve the photo payment')
  eq('title: never someone', R.deskTitle({ ...base, draft: { ...dr, to: [], subject: 'x' }, title: 'Door hinge quote' }), 'Door hinge quote')
  eq('bill: $ from title', R.actLine({ ...base, kind: 'bill', title: 'Invoice $1,250.00 for Unit B photos' }), 'Approve $1,250.00')
  eq('bill: several amounts', R.actLine({ ...base, kind: 'bill', title: 'Invoice $10 and $20' }), 'Review the bill')
  eq('bill: none', R.actLine({ ...base, kind: 'bill', title: 'Invoice for photos' }), 'Review the bill')
  eq('sentence: archived prefix gone', R.deskSentence('', R.ARCHIVED_NOTE + ' Ann asked for the quote.'), 'Ann asked for the quote.')
  eq('sentence: not cut at Dr.', R.deskSentence('', 'Dr. Sample asked about the lease. More.'), 'Dr. Sample asked about the lease.')
  eq('alert: training past due is not money', R.mustSee('Reminder: safety training past due'), '')
  eq('alert: real past due still money', R.mustSee('Your account is past due'), 'Payment problem')
  const now = new Date('2026-12-25T15:00:00Z')
  const w = { bucket: 'waiting', title: 'Insurance policy renewal deadline', sender: 'Ann <ann@vendor.test>', what: '', private: false, last_msg_at: now.toISOString(), kind: 'email' }
  eq('tab: deadline waiting on someone stays in progress', R.deskTab(w, now), 'agents')
  ok('own: maintenance run filed', R.isOwnSystemMail('Maintenance run for Broward', 'Lighthouse <noreply@stay-hospitality.com>'))
  eq('worth: a past date is filed', R.deskTab({ ...w, bucket: 'look_into', title: 'Stay update', due: '2026-12-24' }, now), 'filed')
  eq('bill: dispute is review', R.actLine({ ...base, kind: 'bill', amount: 3997.64, title: 'Approve or dispute the invoice ($3,997.64)' }), 'Review the bill')
  eq('bill: doubt in todo', R.actLine({ ...base, kind: 'bill', amount: 50, title: 'Pool invoice', todo: 'Compare with the quote' }), 'Review the bill')
  eq('title: mail keeps its own capitals', R.deskTitle({ ...base, draft: { ...dr, to: ['gus@x.test'] }, title: 'Salato 306: the parking pass' }), 'Salato 306: the parking pass')
  eq('group: time off', R.groupKey('Time off request from Pat'), 'Time-off requests')
  eq('group: training', R.groupKey('Training reminder: course due'), 'Training reminders')
  eq('group: security', R.groupKey('Security alert for your account'), 'Security alerts')
  eq('group: vendor bills', R.groupKey({ title: 'Invoice 12', kind: 'bill', sender: 'Pix <billing@pix.test>' }), 'Bills from pix.test')
  eq('group title: bills', R.groupTitle('Bills from pix.test', 4, 'Pix Photos <billing@pix.test>'), 'Review 4 bills from Pix Photos')
  eq('group title: time off', R.groupTitle('Time-off requests', 2), 'Review 2 time-off requests')
}

ok('never show: hotel reservation confirmed', R.isNeverShow('Your reservation is confirmed - Sample Hotel') && R.isNeverShow('Booking confirmation #123'))
ok('never show: hotel confirms a reservation', R.isNeverShow('Sample Hotel confirms Pat Test reservation'))
ok('own: route email filed', R.isOwnAutomation('Broward route for Friday', 'Ops <ops@stay-hospitality.com>') && R.isOwnAutomation('Ops digest', 'Jon <jon@stay-hospitality.com>'))
ok('never show: a real question still shows', !R.isNeverShow('Can you confirm the reservation dates?'))
{
  // email_log rows from report sources only (the loader filters by OWN_REPORT_SOURCES); fake names.
  const T = Date.parse('2026-12-25T12:00:00Z')
  const ours = new Set(['ops@stay.test']), sent = new Map([[R.sentKey('Field Run · Miami · Fri, Dec 25'), [T]]])
  const m = (from, at = T + 30_000) => ({ from, at })
  ok('ours: our sent report', R.isOurSentThread([m('Ops <ops@stay.test>')], 'Field Run · Miami · Fri, Dec 25', ours, sent))
  ok('ours: Re: and case still match', R.isOurSentThread([m('ops@stay.test')], 'RE:  field run · miami · fri, dec 25', ours, sent))
  ok('ours: a reply from someone else shows', !R.isOurSentThread([m('Ops <ops@stay.test>'), m('Pat <pat@vendor.test>')], 'Re: Field Run · Miami · Fri, Dec 25', ours, sent))
  ok('ours: hand-written mail under a digest subject at another time is sorted', !R.isOurSentThread([m('Ops <ops@stay.test>', T + 3 * 3600_000)], 'Field Run · Miami · Fri, Dec 25', ours, sent))
  ok('ours: owner onboarding reminder (not a report source) is sorted', !R.isOurSentThread([m('Ops <ops@stay.test>')], 'Finish your home details', ours, sent))
  const pl = { senders: [], words: [] }
  const sentPay = new Map([[R.sentKey('Payroll for Dec'), [T]]])
  ok('ours: a private-word subject is never filed as ours', !R.isOurSentThread([m('Ops <ops@stay.test>')], 'Payroll for Dec', ours, sentPay, pl))
  ok('ours: still files a report with the private list given', R.isOurSentThread([m('Ops <ops@stay.test>')], 'Field Run · Miami · Fri, Dec 25', ours, sent, pl))
  ok('ours: empty thread', !R.isOurSentThread([], 'Field Run · Miami · Fri, Dec 25', ours, sent))
  ok('ours: onboarding is not a report source', !R.OWN_REPORT_SOURCES.has('owner-onboarding') && !R.OWN_REPORT_SOURCES.has('invoice-mail') && R.OWN_REPORT_SOURCES.has('ops-brief'))
}
{
  // 12-26 shorter For you (fake names and addresses).
  const now = new Date('2026-12-26T14:00:00Z'), mb = 'boss@stay.test'
  const base = { bucket: 'needs_you', title: 'Something', sender: 'Pat Lee <pat@vendor.test>', what: 'x', private: false, last_msg_at: now.toISOString(), kind: 'email', todo: 'Reply to Pat.', draft: null }
  eq('jon last: wait-for to-do moves to In progress', R.deskTab({ ...base, sender: 'Boss <boss@stay.test>', todo: 'Wait for Sam to claim the account.' }, now, mb), 'agents')
  eq('jon last: no to-do moves to In progress', R.deskTab({ ...base, sender: 'boss@stay.test', todo: '' }, now, mb), 'agents')
  eq('jon last: check-with stays (only empty or Wait moves)', R.deskTab({ ...base, sender: 'boss@stay.test', todo: 'Check with Sam whether it was fixed.' }, now, mb), 'you')
  eq('jon last: nothing came since, stays', R.deskTab({ ...base, sender: 'boss@stay.test', todo: 'No call or follow-up shows since Dec 21; if you did not talk, call Sam.' }, now, mb), 'you')
  eq('jon last: he still sends the letter, stays', R.deskTab({ ...base, sender: 'boss@stay.test', todo: 'Review and send the owner letter.' }, now, mb), 'you')
  eq('jon last: a drafted reply stays', R.deskTab({ ...base, sender: 'boss@stay.test', todo: 'Wait', draft: { to: ['a@b.test'], cc: [], subject: 'Re: x', body: 'Hi' } }, now, mb), 'you')
  eq('jon last: without the mailbox nothing moves', R.deskTab({ ...base, sender: 'boss@stay.test', todo: 'Wait for Sam.' }, now), 'you')
  eq('someone else last: stays', R.deskTab({ ...base, todo: 'Wait for Sam.' }, now, mb), 'you')
  eq('jon last: must-see still shows', R.deskTab({ ...base, sender: 'boss@stay.test', title: 'Purchase approval needed', todo: 'Wait' }, now, mb), 'you')
  ok('booking: hotel confirmed unit', R.isBookingConfirmation('Elser Hotel confirmed Pat Lee, unit 4715, Dec 25 - Jan 2'))
  ok('booking: confirms reservation', R.isBookingConfirmation('Hotel confirms Pat Lee reservation, unit 4504'))
  ok('booking: an ask to confirm is not one', !R.isBookingConfirmation('Confirm Salato 603 linen arrived (due Dec 24)'))
  ok('booking: an order receipt is not one', !R.isBookingConfirmation('SwiftPix order #2580 confirmed, Ramp receipt matched'))
  ok('booking: damage in a unit is not one', !R.isBookingConfirmation('George confirmed damage in unit 409'))
  eq('booking: damage in a unit with no to-do stays on the desk', R.deskTab({ ...base, title: 'George confirmed damage in unit 409', todo: '' }, now, mb) !== 'filed', true)
  ok('booking: a reservations desk sender counts', R.isBookingConfirmation('Hotel confirmed Pat Lee, unit 4306', '', 'Guest Services <guestservices@hotel.test>'))
  ok('booking: reservation in what counts', R.isBookingConfirmation('Hotel confirmed Pat Lee, unit 4306', 'The hotel confirmed the reservation.'))
  eq('booking: needs_you confirmation with nothing to do is filed', R.deskTab({ ...base, title: 'Elser Hotel confirmed Pat Lee, unit 4715, Dec 25 - Jan 2', todo: '' }, now, mb), 'filed')
  eq('booking: a confirmation with a to-do stays', R.deskTab({ ...base, title: 'Hotel confirmed Pat Lee, unit 4715', todo: 'Tell the hotel the dates are wrong.' }, now, mb), 'you')
  eq('training: ADP notice filed', R.deskTab({ ...base, bucket: 'look_into', title: 'ADP training overdue: Workplace safety', sender: 'learning_notifications@adp.com', todo: 'Decide' }, now, mb), 'filed')
  ok('training: a person writing about training is not a notice', !R.isTrainingNotice('Training plan for the new crew', 'Pat <pat@vendor.test>'))
  ok('archived row', R.isArchivedRow({ what: R.ARCHIVED_NOTE + ' Owner asked for a credit.' }) && !R.isArchivedRow({ what: 'Owner asked.' }))
  eq('person: two providers, one person', R.personKey('Pat Upton <patupton001@mail.test>'), R.personKey('Pat Home <patupton@other.test>'))
  ok('person: short names at two providers never merge', R.personKey('Mike A <mike@one.test>') !== R.personKey('Mike B <mike@two.test>'))
  eq('person: the same short address still groups', R.personKey('Mike <mike@one.test>'), R.personKey('M <mike@one.test>'))
  ok('person: different people differ', R.personKey('a <sam.lee@x.test>') !== R.personKey('b <kim.ray@x.test>'))
  eq('person: our own team never groups', R.personKey('Sam <sam@stay-hospitality.com>'), '')
  eq('person: shared inbox never groups', R.personKey('Guest Services <guestservices@hotel.test>'), '')
  eq('person: machine never groups', R.personKey('no-reply@aryeo.com'), '')
  eq('person: Jon never groups', R.personKey('boss@stay.test', mb), '')
  eq('person title', R.personTitle('"Pat Upton" <patup001@mail.test>', 4), 'Pat Upton: 4 emails')
  eq('main button: falls back to Mark done', R.mainButton({ kind: 'email', draft: null, sender: '', title: 'x', owner: null, amount: null, private: false }), 'Mark done')
  eq('main button: approve reply', R.mainButton({ kind: 'email', draft: { to: ['a@b.test'], cc: [], subject: 'Re: x', body: 'Hi' }, sender: '', title: 'x', owner: null, amount: null, private: false }), 'Approve reply')
}

// LOOK UP FIRST drafts (Jon 12-26): finished drafts, right To and Cc, a second check, one draft per person.
{
  const allowed = ['ann@vendor.test', 'ops@stay-hospitality.com']
  const s = R.readSort(JSON.stringify({ bucket: 'needs_you', title: 'Quote', what: 'w', todo: 'Reply', reply: true, draft: 'Hi Ann, Tuesday works.',
    to: ['Ann <ann@vendor.test>', 'stranger@evil.test'], cc: 'ops@stay-hospitality.com, x@evil.test', decide: 'Approve the $400 quote? I recommend yes.', sources: ['T', 'F1', 'M2', 'bad', 'F999'] }), 'Fallback', allowed)
  eq('to: only allowed addresses', s.to, ['ann@vendor.test'])
  eq('cc: only allowed addresses', s.cc, ['ops@stay-hospitality.com'])
  eq('decide kept', s.decide, 'Approve the $400 quote? I recommend yes.')
  eq('sources: only T, F#, M#', s.sources, ['T', 'F1', 'M2'])
  eq('no allowed list: no addresses', R.readSort(JSON.stringify({ bucket: 'needs_you', to: ['ann@vendor.test'] }), 'x').to, [])
  eq('allowedAddrs is case-blind', R.allowedAddrs(['ANN@Vendor.test'], allowed), ['ann@vendor.test'])
}
{
  eq('check: reads ok + problems', R.readDraftCheck('{"ok": false, "problems": ["The date is not in the thread."]}'), { ok: false, problems: ['The date is not in the thread.'], fixed: '' })
  eq('check: reads the fix', R.readDraftCheck('{"ok": false, "problems": ["x"], "fixed": "Hi Ann, thanks."}').fixed, 'Hi Ann, thanks.')
  eq('check: a pass carries no fix', R.readDraftCheck('{"ok": true, "problems": [], "fixed": "zzz"}').fixed, '')
  eq('check: junk is no check', R.readDraftCheck('sure, looks fine'), null)
  ok('passes: ok check, clean body', R.draftPasses('Hi Ann, Tuesday works.', { ok: true }))
  ok('fails: no check (fails closed)', !R.draftPasses('Hi Ann, Tuesday works.', null))
  ok('fails: check said no', !R.draftPasses('Hi Ann, Tuesday works.', { ok: false }))
  ok('fails: a blank even when the check said yes', !R.draftPasses('Hi Ann, the price is [Jon: amount].', { ok: true }))
  ok('fails: empty body', !R.draftPasses('  ', { ok: true }))
  ok('sort prompt: no blanks rule', /Never write a blank/i.test(R.SORT_PROMPT) && !/\[Jon:/.test(R.EDIT_PROMPT) && !/\[Jon:/.test(R.NEW_PROMPT))
}
{
  const d = (id, to, at, o = {}) => ({ id, status: 'open', private: false, draft: { to: [to], cc: [], subject: 's', body: 'b' }, last_msg_at: at, updated_at: at, ...o })
  const c = R.coveredDrafts([d('a', 'pat@owner.test', '2026-12-25T10:00:00Z'), d('b', 'Pat@Owner.test', '2026-12-26T10:00:00Z'), d('c', 'kim@owner.test', '2026-12-24T10:00:00Z'),
    d('p', 'pat@owner.test', '2026-12-27T10:00:00Z', { private: true }), d('x', 'pat@owner.test', '2026-12-27T10:00:00Z', { status: 'done' })])
  eq('one draft per person: the newest keeps it', c, [{ id: 'a', by: 'b' }])
}
{
  eq('held: plain words, never the checker notes', R.heldLine({ ok: false, problems: ['The draft claims the HVAC tech found no fault, which F3 contradicts because'] }, 'Ask Mara whether it was paid?'), 'No draft yet. Part of the reply could not be checked against the mail or Lighthouse, so it was left out. Ask Mara whether it was paid?')
  const longAsk = 'Send this reply today. ' + 'The real holdup is the building approval and the permit office which has not answered yet and keeps asking for more papers. '.repeat(4)
  ok('held: never ends mid-sentence', /[.!?]$/.test(R.heldLine({ ok: false }, longAsk)) && R.heldLine({ ok: false }, longAsk).length < 450)
  eq('whole sentences', R.wholeSentences('One two. Three four five six. Seven.', 20), 'One two.')
  eq('held: no check ran', R.heldLine(null, ''), 'No draft yet. The check on it could not run, so it is not shown. Open it in Gmail to answer.')
  eq('held: check failed with no reason', R.heldLine({ ok: false, problems: [] }, 'Reply to Ann.'), 'No draft yet. Part of the reply could not be checked against the mail or Lighthouse, so it was left out. Reply to Ann.')
  // GM thread 12-27 faults
  ok('relative day fails the draft', !R.draftPasses('Hi Ann, I can call tomorrow morning.', { ok: true }) && R.draftPasses('Hi Ann, I can call Monday, Dec 28 at 10 AM.', { ok: true }))
  ok('removal only: dropping a sentence', R.removalOnly('Hi Ann. The tech found no fault. We will call Monday.', 'Hi Ann. We will call Monday.'))
  ok('removal only: a new claim is refused', !R.removalOnly('Hi Ann. We will call Monday.', 'Hi Ann. We will refund you.'))
  ok('removal only: a cut inside a sentence is refused', !R.removalOnly('Hi Ann. We will refund you only if the tech finds a fault. Thanks.', 'Hi Ann. We will refund you. Thanks.'))
  ok('removal only: whole sentences in any case and spacing', R.removalOnly('Hi Ann.  The tech came.\nWe will call Monday.', 'hi ann. we will call monday.'))
  ok('removal only: the same text is not a fix', !R.removalOnly('Hi Ann.', 'Hi Ann.'))
  eq('offered slots', R.offeredSlots('Could we talk Monday, Dec 28 at 9:30 AM or 4:00 pm? Thanks.'), ['Monday, Dec 28 9:30 AM', 'Monday, Dec 28 4:00 PM'])
  eq('no time, no slot', R.offeredSlots('Thanks Ann, all set.'), [])
  const m = (id, sender, title, at, o = {}) => ({ id, status: 'open', private: false, bucket: 'look_into', kind: 'email', draft: null, sender, title, last_msg_at: at, ...o })
  ok('same matter: same alert twice', R.sameMatter(m('a', 'Alerts <admin@hotel.test>', 'Message Escalation - The Pine Hotel'), m('b', 'admin@hotel.test', 'Message Escalation - The Pine Hotel')))
  ok('same matter: reworded reminder', R.sameMatter(m('a', 'learning_notifications@hr.test', 'Training overdue: Fire Safety Basics'), m('b', 'learning_notifications@hr.test', 'Fire safety course overdue since Sep 5, 2025')))
  ok('same matter: reworded ask', R.sameMatter(m('a', 'Kim <kim@rev.test>', 'Kim says Pine 603 and 303 pricing is done; check Guesty'), m('b', 'kim@rev.test', 'Check Pine 303 and 603 rates and minimum stays in Guesty')))
  ok('not same: other unit', !R.sameMatter(m('a', 'kim@rev.test', 'Check Pine 303 rates in Guesty'), m('b', 'kim@rev.test', 'Check Pine 604 rates in Guesty')))
  ok('not same: one person, two vendors', !R.sameMatter(m('a', 'gui@x.test', 'Gui asked Velmo Group about housekeeping staff'), m('b', 'gui@x.test', 'Gui asked Clean Co for housekeeping staff')))
  ok('not same: other sender', !R.sameMatter(m('a', 'kim@rev.test', 'Check Pine 303 rates'), m('b', 'bo@rev.test', 'Check Pine 303 rates')))
  ok('not same: Jon himself', !R.sameMatter(m('a', 'jon@x.test', 'Reminder sent to Pat'), m('b', 'jon@x.test', 'Reminder sent to Pat'), 'jon@x.test'))
  const fold = R.foldSame([m('n', 'alerts@hotel.test', 'Message Escalation - Pine', '2026-12-27T12:00:00Z'), m('o', 'alerts@hotel.test', 'Message Escalation - Pine', '2026-12-27T05:00:00Z'), m('d', 'alerts@hotel.test', 'Message Escalation - Pine', '2026-12-26T05:00:00Z', { draft: { body: 'x' } })])
  ok('not same: other room number', !R.sameMatter(m('a', 'bz@x.test', 'Ana just finished a cleaning at Pine 15'), m('b', 'bz@x.test', 'Ana just finished a cleaning at Pine 2')))
  eq('fold: filed rows are left alone', R.foldSame([m('n', 'a@h.test', 'Alert Pine', '2026-12-27T12:00:00Z', { bucket: 'notification' }), m('o', 'a@h.test', 'Alert Pine', '2026-12-27T05:00:00Z', { bucket: 'notification' })]), [])
  eq('fold: the older closes into the newest, a drafted row stays', fold, [{ id: 'o', by: 'n' }])
  ok('prompt: no time without the calendar', /calendar was not read, do not offer a time/i.test(R.SORT_PROMPT) && /Jon's calendar was not read/i.test(R.DRAFT_CHECK_PROMPT))
  ok('prompt: no team fact without a source', /Never state a fact about the team/.test(R.SORT_PROMPT) && /team fact/.test(R.DRAFT_CHECK_PROMPT))
}
{
  eq('team list: Jon may list a personal address', R.cleanTeam([{ name: 'Gil', email: 'gil.ops@gmail.test', covers: 'ops' }, { name: 'Bad', email: 'not-an-address' }]), [{ name: 'Gil', email: 'gil.ops@gmail.test', covers: 'ops' }])
  eq('team: Stay addresses only, trimmed', R.cleanTeam([{ name: ' Bea Ray ', email: 'BEA@stay-hospitality.com', covers: 'calendar blocks' }, { name: 'Out', email: 'out@gmail.com' }, { name: '', email: 'x@stay-hospitality.com' }], true), [{ name: 'Bea Ray', email: 'bea@stay-hospitality.com', covers: 'calendar blocks' }])
  eq('codes: letters and digits, 8-12 long', R.codesIn('Booking HMAB12CD34 and 6XT1JHF3KW, not ABCDEFGHIJ or 1234567890'), ['HMAB12CD34', '6XT1JHF3KW'])
  ok('timey: a time or a day', R.TIMEY.test('Can we do the walkthrough Tuesday at 10am?') && !R.TIMEY.test('Please send the W-9.'))
  const t0 = Date.parse('2026-12-28T20:00:00Z')
  eq('busy: merged, ET, no titles', R.busyLine([{ s: t0, e: t0 + 3600_000 }, { s: t0 + 1800_000, e: t0 + 5400_000 }]), 'Mon, Dec 28 3:00 PM-4:30 PM')
  eq('busy: none', R.busyLine([]), 'no busy times in the next 10 days')
}
{
  const ppl = ['pat@guest.test']
  const rows = [{ guest_email: 'Pat@Guest.test', confirmation_code: 'HMAB12CD34' }, { guest_email: 'kim@other.test', confirmation_code: 'HMZZ98YY76' }, { guest_email: null, confirmation_code: 'HMQQ11WW22' }]
  const sp = R.splitCodeReservations(rows, ppl)
  eq('code booking: only the thread\'s guest', sp.mine.map(r => r.confirmation_code), ['HMAB12CD34'])
  eq('code booking: others counted, no details', sp.others, 2)
  eq('code booking: stranger with a code gets nothing', R.splitCodeReservations([rows[1]], ['stranger@evil.test']).mine, [])
  ok('code line names no guest', !/kim|HMZZ/i.test(R.CODE_NOT_ON_THREAD))
  ok('contact: exact address only', R.contactMatches('Jo Lee <jo@x.test>, 305-000', ['jo@x.test']) && !R.contactMatches('bojo@x.test', ['jo@x.test']))
}
{ // Legal stays private on arrival; drafts keep Jon's earlier words beside a fresh one
  const none = { senders: [], words: [] }
  ok('legal word in subject is private', R.isPrivateMail('a@b.test', 'Letter from our attorney', none))
  ok('subpoena is private', R.isPrivateMail('a@b.test', 'Re: subpoena request', none))
  ok('law firm address is private', R.isPrivateMail('Pat <pat@smithlaw.test>', 'Hello', none) && R.isPrivateMail('x@legal.firm.test', 'Hi', none) && R.isPrivateMail('y@lee-law.com', 'Hi', none))
  ok('ordinary mail is not private', !R.isPrivateMail('ann@vendor.test', 'Pool heater quote', none) && !R.isPrivateMail('ann@lawncare.test', 'Mowing Friday', none))
  ok('lawn is not law', !R.isLawAddress('bo@lawnpros.com') && R.isLawAddress('bo@greenlawgroup.com'))
  ok('everyday mail is not legal', ['Owner management agreement for 12B', 'License renewal due Jan 15', 'Lease renewal for unit 4', 'Certificate of insurance attached', 'Insurance certificate request', 'HOA rules update', 'Your W-9 is ready'].every(t => !R.isLegalMail('ann@vendor.test', t)))
  ok('everyday senders are not law firms', ['x@stateinsurance.test', 'y@titleco.com', 'z@hoa-mgmt.com', 'q@lawnservice.com', 'r@outlook.com'].every(a => !R.isLegalMail(a, 'Hi')))
  ok('legal mail is legal', R.isLegalMail('a@b.test', 'Demand letter') && R.isLegalMail('Pat <pat@smithlaw.test>', 'Hi'))
  eq('legal title names the sender, not the subject', R.legalTitle('Pat Smith <pat@smithlaw.test>'), 'Legal email from Pat Smith')
  eq('legal title falls back to the domain', R.legalTitle('pat@smithlaw.test'), 'Legal email from smithlaw.test')
  const lr = R.itemFromRow({ ...base, private: true, title: R.legalTitle('pat@smithlaw.test'), draft: null })
  ok('legal row is For you, not hidden', R.isLegalRow(lr) && R.deskTab(lr) === 'you' && !R.isLegalRow({ private: true, title: 'Private email' }))
  const U1 = '11111111-2222-3333-4444-555555555555'
  ok('legal read: a throw fails closed', (await R.readLegalIds(() => { throw new Error('down') })) === null)
  ok('legal read: an error fails closed', (await R.readLegalIds(async () => ({ data: null, error: { message: 'x' } }))) === null)
  ok('legal read: bad JSON fails closed', (await R.readLegalIds(async () => ({ data: [{ value: '{nope' }], error: null }))) === null)
  ok('legal read: missing key is empty', (await R.readLegalIds(async () => ({ data: [], error: null }))).size === 0)
  ok('legal read: ids', (await R.readLegalIds(async () => ({ data: [{ value: JSON.stringify({ ids: [U1] }) }], error: null }))).has(U1))
  ok('legal ids: uuids only', R.legalIds({ ids: ['11111111-2222-3333-4444-555555555555', 'bad'] }).size === 1 && R.legalIds(null).size === 0)
  const st = R.itemFromRow({ ...base, draft: { to: ['ann@vendor.test'], cc: [], subject: 'Re: x', body: 'Mine', before: '2026-12-26T10:00:00Z', fresh: { to: ['ann@vendor.test'], cc: [], subject: 'Re: x', body: 'New' } } })
  ok('stale draft keeps before + fresh', st.draft.before === '2026-12-26T10:00:00Z' && st.draft.fresh.body === 'New' && st.draft.body === 'Mine')
  const em = R.itemFromRow({ ...base, draft: { to: [], cc: [], subject: '', body: 'Mine', fresh: { body: '  ' } } })
  ok('empty fresh draft is dropped', !('fresh' in em.draft))
}
// OLDER, STILL OPEN (GM thread 12-29): fold after 5 days, never legal, must-see or money rows.
{
  const now = new Date('2026-12-29T17:00:00Z'), d = n => new Date(now.getTime() - n * 86400_000).toISOString()
  const e = (x = {}) => ({ kind: 'email', last_msg_at: d(6), due: null, amount: null, title: 'Linen order follow-up', what: 'Kim asked about the order.', private: false, ...x })
  ok('6 days old folds', R.isOlderOpen(e(), now))
  ok('4 days old stays', !R.isOlderOpen(e({ last_msg_at: d(4) }), now))
  ok('due today stays', !R.isOlderOpen(e({ due: '2026-12-29' }), now))
  ok('past due folds', R.isOlderOpen(e({ due: '2026-12-20' }), now))
  ok('amount never folds', !R.isOlderOpen(e({ amount: 120 }), now))
  ok('payment problem never folds', !R.isOlderOpen(e({ title: 'Your payment failed' }), now))
  ok('security alert never folds', !R.isOlderOpen(e({ title: 'Security alert: new sign-in' }), now))
  ok('reminder kind never folds', !R.isOlderOpen(e({ kind: 'reminder' }), now))
}
console.log(`gm-desk-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
