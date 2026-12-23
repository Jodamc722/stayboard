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
eq('receipt', R.receiptFor('jon', [{ field: 'status', before: 'open', after: 'ready' }]).what, 'marked Approved, ready to send')

// Yes stays off while something is marked missing
const gap = R.itemFromRow({ ...base, draft: { ...base.draft, body: 'We can pay [Jon: amount] on Friday.' } })
ok('approve refused while [missing]', !R.applyPatch('jon', gap, { status: 'ready' }).ok)
ok('approve with the gap filled in the same patch', R.applyPatch('jon', gap, { 'draft.body': 'We can pay on Friday.', status: 'ready' }).ok)
ok('No is a status', R.applyPatch('jon', base, { status: 'no' }).ok)

// Sign-in and reset links (Vic, PR 619)
for (const u of ['https://lighthouse.test/join/AB12CD34/walk', 'https://example.test/reset?x=1', 'https://a.test/x?token=abc', 'https://air.test/l/aZ9_kQ2-pL7mN4xR8sT', 'https://g.test/p?code=77']) ok('link hidden ' + u, !R.maskSecrets('Open ' + u + ' now').includes(u.slice(8)) && R.maskSecrets('Open ' + u).includes('[link hidden]'))
eq('plain link kept', R.maskSecrets('See https://stay.test/about for more'), 'See https://stay.test/about for more')

console.log(`gm-desk-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
