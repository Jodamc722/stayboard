// node lib/__tests__/vendor-work.test.mjs
// VENDOR WORK (Jon, 2026-12-02): every piece of work a vendor did, with the property, the day, the
// amount and the invoice; read off owner statement receipts and matched to the vendor list.
// Every name here is made up: no real vendor lives in the repository.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { nameKey, phonesOf, matchVendor, cleanRead, rowFor, pageOne, summarize, seenVendors, cleanState, readCost, money, dayWord, BATCH } = await import('../vendor-work-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── names and phones ─────────────────────────────────────────────────────────────────────────────
eq('filler words go', nameKey('Blue Heron Air Solutions, LLC'), 'blue heron air solutions')
eq('"The" and "Inc."', nameKey('The Cedar Lock Co. Inc'), 'cedar lock')
eq('an ampersand is "and", and "and" is filler', nameKey('Finch & Wren Plumbing'), 'finch wren plumbing')
eq('accents and case', nameKey('PEÑA ROOFING'), 'pena roofing')
eq('nothing', nameKey(''), '')
eq('one number', phonesOf('(954) 555-0101'), ['9545550101'])
eq('a leading 1', phonesOf('+1 754 555 0102'), ['7545550102'])
eq('two numbers in one field', phonesOf('954.555.0103; 954.555.0104'), ['9545550103', '9545550104'])
eq('a short number is not one', phonesOf('9 9077 4300'), [])

// ── matching a receipt to the list ───────────────────────────────────────────────────────────────
const list = [
  { key: 'heron', label: 'Blue Heron Air Solutions', phone: '(561) 555-0110', email: 'office@blueheron.example' },
  { key: 'finch', label: 'Finch Plumbing', phone: '', email: 'jobs@finch.example' },
  { key: 'finch-roof', label: 'Finch Roofing', phone: '954-555-0120' },
  { key: 'cedar', label: 'Cedar Lock', phone: '305.555.0130' },
  { key: 'miami-a', label: 'Miami Appliance Repair' },
]
eq('the same name, with LLC on the receipt', matchVendor({ name: 'BLUE HERON AIR SOLUTIONS, LLC' }, list), 'heron')
eq('the phone decides, whatever the name says', matchVendor({ name: 'B.H.A.S.', phone: '561-555-0110' }, list), 'heron')
eq('the email decides', matchVendor({ name: 'Finch', email: 'Jobs@Finch.example' }, list), 'finch')
eq('one name whole inside the other, two words or more', matchVendor({ name: 'Cedar Lock and Key Service' }, list), 'cedar')
eq('one shared word is not a match', matchVendor({ name: 'Finch' }, list), '')
eq('a shared city is not a match', matchVendor({ name: 'Miami Pool Supply' }, list), '')
eq('a name nobody has', matchVendor({ name: 'Osprey Glass' }, list), '')
eq('nothing read', matchVendor({ name: '' }, list), '')
eq('a phone two vendors share decides nothing; the name still can', matchVendor({ name: 'Finch Roofing', phone: '954-555-0199' }, list.concat([{ key: 'x', label: 'Other', phone: '954-555-0199' }, { key: 'y', label: 'Another', phone: '954-555-0199' }])), 'finch-roof')
eq('two vendors with the same name: not guessed', matchVendor({ name: 'Cedar Lock' }, list.concat([{ key: 'cedar-2', label: 'Cedar Lock LLC' }])), '')

// ── what the reader said, made safe ──────────────────────────────────────────────────────────────
eq('a full read', cleanRead({ kind: 'vendor', vendor: ' Blue Heron  Air ', phone: '(561) 555-0110', email: 'Office@BlueHeron.example', invoice_no: '941', date: '2026-07-20', total: '1,570.75', what: 'Replaced the air handler plenum' }),
  { kind: 'vendor', vendor: 'Blue Heron Air', phone: '(561) 555-0110', email: 'office@blueheron.example', invoiceNo: '941', date: '2026-07-20', total: 1570.75, what: 'Replaced the air handler plenum' })
eq('a vendor with no name is unclear', cleanRead({ kind: 'vendor', vendor: '' }).kind, 'unclear')
eq('a kind nobody knows is unclear', cleanRead({ kind: 'supplier', vendor: 'X' }).kind, 'unclear')
eq('a shop keeps its kind', cleanRead({ kind: 'store', vendor: 'Corner Hardware' }).kind, 'store')
eq('a date that is not a date is dropped', cleanRead({ kind: 'store', vendor: 'A', date: '7/20/26' }).date, null)
eq('no total', cleanRead({ kind: 'store', vendor: 'A', total: null }).total, null)
eq('a total that is not a number', cleanRead({ kind: 'store', vendor: 'A', total: 'n/a' }).total, null)
eq('junk', cleanRead(null), { kind: 'unclear', vendor: '', phone: '', email: '', invoiceNo: '', date: null, total: null, what: '' })

// ── the row saved for a ledger line ──────────────────────────────────────────────────────────────
const line = { id: 'L1', date: '2026-07-22', listingId: 'abc', amount: -1570.75, description: 'a/c repair', url: 'https://assets.guesty.com/image/upload/v1/production/x/accounting/inv_941.pdf', ext: 'pdf' }
const read = cleanRead({ kind: 'vendor', vendor: 'Blue Heron Air Solutions LLC', invoice_no: '941', date: '2026-07-20', total: 1570.75, what: 'Replaced the plenum' })
{ const r = rowFor(line, read, 'Bay 1418', 'heron')
  eq('the statement day wins over the receipt day', r.done_on, '2026-07-22')
  eq('the statement amount, as a positive number of cents', r.amount_cents, 157075)
  eq('what the statement called it', r.what, 'a/c repair')
  eq('filed under the vendor', r.vendor_key, 'heron')
  eq('the property', r.property, 'Bay 1418')
  eq('the line it came from, so it is read once', [r.source, r.source_ref], ['owner_statement', 'L1'])
  eq('the invoice', [r.invoice_no, r.invoice_url], ['941', line.url]) }
eq('a vague statement line takes the receipt\'s words', rowFor({ ...line, description: 'Owner charge' }, read, '', 'heron').what, 'Replaced the plenum')
eq('no match: the name waits, no vendor', [rowFor(line, read, '', '').vendor_key, rowFor(line, read, '', '').seen_name], [null, 'Blue Heron Air Solutions LLC'])
eq('a shop receipt is never a vendor\'s work, even if a key was passed', rowFor(line, cleanRead({ kind: 'store', vendor: 'Corner Hardware' }), '', 'heron').vendor_key, null)
eq('no day on the statement: the receipt\'s', rowFor({ ...line, date: null }, read, '', '').done_on, '2026-07-20')
eq('no amount on the statement: the receipt\'s total', rowFor({ ...line, amount: 0 }, read, '', '').amount_cents, 157075)

// ── page one as a picture ────────────────────────────────────────────────────────────────────────
eq('a PDF becomes its first page', pageOne('https://assets.guesty.com/image/upload/v17/production/acc/accounting/inv_941.pdf'), 'https://assets.guesty.com/image/upload/pg_1,w_1400,c_limit,q_auto/v17/production/acc/accounting/inv_941.jpg')
eq('a photo is only made smaller', pageOne('https://assets.guesty.com/image/upload/v17/production/acc/accounting/cord.png'), 'https://assets.guesty.com/image/upload/w_1400,c_limit,q_auto/v17/production/acc/accounting/cord.jpg')
eq('a link that is not theirs is left alone', pageOne('https://example.com/a.pdf'), '')

// ── a vendor's history, added up ─────────────────────────────────────────────────────────────────
eq('jobs, money, first and last, properties', summarize([
  { amount_cents: 52500, done_on: '2026-10-22', property: 'Bay 1418', status: 'ok' },
  { amount_cents: 15000, done_on: '2026-03-02', property: 'bay 1418', status: 'ok' },
  { amount_cents: null, done_on: null, property: 'Dune 6', status: 'ok' },
  { amount_cents: 99900, done_on: '2026-11-01', property: 'Dune 6', status: 'dismissed' },
]), { jobs: 3, cents: 67500, last: '2026-10-22', first: '2026-03-02', properties: 2 })
eq('nothing', summarize([]), { jobs: 0, cents: 0, last: null, first: null, properties: 0 })

// ── names on receipts that are not on the list ───────────────────────────────────────────────────
const w = (o) => ({ id: Math.random().toString(36).slice(2), vendor_key: null, seen_name: '', seen_phone: null, seen_email: null, kind: 'vendor', done_on: null, listing_id: null, property: null, what: null, amount_cents: 0, invoice_no: null, invoice_url: null, source: 'owner_statement', source_ref: null, status: 'ok', read_by: 'ai', ...o })
{ const s = seenVendors([
    w({ seen_name: 'Osprey Glass LLC', amount_cents: 20000, done_on: '2026-05-01', property: 'Bay 2', what: 'Sliding door' }),
    w({ seen_name: 'Osprey Glass', amount_cents: 30000, done_on: '2026-08-09', property: 'Bay 7', seen_phone: '305-555-0140' }),
    w({ seen_name: 'Osprey Glass', amount_cents: 5000, done_on: '2026-06-01', property: 'Bay 2' }),
    w({ seen_name: 'Tern Pest', amount_cents: 9000, done_on: '2026-09-01' }),
    w({ seen_name: 'Corner Hardware', kind: 'store', amount_cents: 99999 }),
    w({ seen_name: 'Blue Heron Air', vendor_key: 'heron', amount_cents: 99999 }),
    w({ seen_name: 'Gone Co', status: 'dismissed' }),
    w({ seen_name: '' }),
  ])
  eq('one group per name, biggest first; shops, matched and dismissed lines are not in it', s.map(g => [g.name, g.jobs]), [['Osprey Glass', 3], ['Tern Pest', 1]])
  eq('the spelling seen most often', s[0].name, 'Osprey Glass')
  eq('money, last day, phone, properties', [s[0].cents, s[0].last, s[0].phone, s[0].properties], [55000, '2026-08-09', '305-555-0140', ['Bay 2', 'Bay 7']])
  eq('the key the buttons send', s[0].nameKey, 'osprey glass') }

// ── the reading ──────────────────────────────────────────────────────────────────────────────────
eq('ships off', cleanState(null).on, false)
eq('only true is on', cleanState({ on: 'yes' }).on, false)
eq('kept', cleanState({ on: true, read: 12.4, lastRun: '2026-12-03T14:00:00Z', lastError: '' }), { on: true, lastRun: '2026-12-03T14:00:00Z', lastError: null, read: 12, by: null })
ok('a run stays under forty an hour', BATCH < 40)
eq('1,400 receipts on a model at $0.10 in, $0.50 out', readCost(1400, { in: 0.1, out: 0.5 }), 0.39)
eq('the same on a model at $2 in, $10 out', readCost(1400, { in: 2, out: 10 }), 7.84)
eq('nothing to read costs nothing', readCost(0, { in: 2, out: 10 }), 0)
eq('whole dollars', money(52500), '$525')
eq('cents when there are some', money(157075), '$1,570.75')
eq('nothing', money(null), '$0')
eq('a day', dayWord('2026-10-22'), 'Oct 22, 2026')
eq('no day', dayWord(null), '')

console.log(`vendor work: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
