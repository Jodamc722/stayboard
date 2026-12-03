// VENDOR WORK, THE RULES (Jon, 2026-12-02: "Should track all the work we have done, and have all
// invoices, work completed, and when it was completed and what property. We can see vendors based
// on owner reports."). Pure, so plain node can test it (lib/__tests__/vendor-work.test.mjs).
//
// One piece of work is: a vendor, a day, a property, what was done, what it cost, and the invoice.
// It comes from two places. Someone logs it on the Vendors page; or it is read off an owner
// statement, where every charge carries the property, the date, the amount and usually the receipt,
// but never the vendor's name (Guesty's vendor field is blank on every line). The name is printed on
// the attachment, so the attachment is read once and matched to the vendor list here.
export const WORK_KEY = 'vendor_work_read'

export type WorkKind = 'vendor' | 'store' | 'internal' | 'unclear'
export const KINDS: readonly WorkKind[] = ['vendor', 'store', 'internal', 'unclear']

/** A row of public.vendor_work, as the pages read it. */
export type WorkRow = {
  id: string; vendor_key: string | null; seen_name: string | null; seen_phone: string | null; seen_email: string | null
  kind: WorkKind; done_on: string | null; listing_id: string | null; property: string | null; what: string | null
  amount_cents: number | null; invoice_no: string | null; invoice_url: string | null
  source: string; source_ref: string | null; status: string; read_by: string | null; created_at?: string | null
}

/** What the reader took off one receipt. */
export type ReceiptRead = { kind: WorkKind; vendor: string; phone: string; email: string; invoiceNo: string; date: string | null; total: number | null; what: string }

const str = (v: unknown) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim()
const DATE = /^\d{4}-\d{2}-\d{2}$/
const fold = (s: unknown) => str(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Words on a company name that say nothing about which company it is. */
const FILLER = new Set(['llc', 'inc', 'corp', 'corporation', 'co', 'company', 'ltd', 'the', 'and', 'of', 'dba', 'pa', 'pllc', 'lp', 'llp', 'usa', 'fl', 'florida'])
/** A name down to the words that identify it: "Extreme Air Solutions, LLC" → "extreme air solutions". */
export function nameKey(name: unknown): string {
  return fold(name).replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !FILLER.has(w)).join(' ')
}
const digits = (v: unknown) => { const d = str(v).replace(/\D+/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d }
/** Every ten-digit number in a phone field ("954.429.8845; 954.860.8756" is two). */
export function phonesOf(v: unknown): string[] {
  const out: string[] = []
  for (const part of str(v).split(/[;,/]| or /i)) { const d = digits(part); if (d.length === 10 && out.indexOf(d) < 0) out.push(d) }
  return out
}

export type VendorRef = { key: string; label: string; phone?: string | null; email?: string | null; contact_name?: string | null }

/**
 * Which vendor on the list a receipt belongs to, or '' when none clearly does. In order of trust:
 * the same phone number, the same email address, the same name once the filler words are gone, then
 * one name sitting whole inside the other ("AZ Plumbing" inside "AZ Plumbing Solutions") when it is
 * two words or more. A one-word overlap ("Miami", "Air") is never a match: a wrong vendor on a job
 * is worse than a job waiting to be matched.
 */
export function matchVendor(seen: { name?: unknown; phone?: unknown; email?: unknown }, vendors: VendorRef[]): string {
  const ph = phonesOf(seen.phone)
  if (ph.length) { const hit = vendors.filter(v => phonesOf(v.phone).some(p => ph.indexOf(p) >= 0)); if (hit.length === 1) return hit[0].key }
  const em = fold(seen.email)
  if (em && em.indexOf('@') > 0) { const hit = vendors.filter(v => fold(v.email) === em); if (hit.length === 1) return hit[0].key }
  const k = nameKey(seen.name)
  if (!k) return ''
  const exact = vendors.filter(v => nameKey(v.label) === k)
  if (exact.length === 1) return exact[0].key
  if (exact.length > 1) return ''
  const words = (s: string) => s.split(' ').filter(Boolean)
  const inside = vendors.filter(v => {
    const vk = nameKey(v.label)
    if (!vk) return false
    const [small, big] = vk.length <= k.length ? [vk, k] : [k, vk]
    return words(small).length >= 2 && (' ' + big + ' ').indexOf(' ' + small + ' ') >= 0
  })
  return inside.length === 1 ? inside[0].key : ''
}

/** The model's JSON, made safe. Anything it did not say is empty, never guessed. */
export function cleanRead(j: any): ReceiptRead {
  const kind = (KINDS as readonly string[]).indexOf(fold(j?.kind)) >= 0 ? fold(j?.kind) as WorkKind : 'unclear'
  const n = j?.total == null || j?.total === '' ? NaN : Number(String(j.total).replace(/[$,\s]/g, ''))
  const vendor = str(j?.vendor).slice(0, 120)
  return {
    // A receipt that names nobody cannot be a vendor's work, whatever it was called.
    kind: kind === 'vendor' && !vendor ? 'unclear' : kind,
    vendor, phone: str(j?.phone).slice(0, 40), email: fold(j?.email).slice(0, 120),
    invoiceNo: str(j?.invoice_no ?? j?.invoiceNo).slice(0, 60),
    date: DATE.test(str(j?.date)) ? str(j.date) : null,
    total: Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null,
    what: str(j?.what).slice(0, 160),
  }
}

/** A ledger line waiting to be read. */
export type LedgerLine = { id: string; date: string | null; listingId: string | null; amount: number; description: string; url: string; ext: string }

/**
 * The row saved for one ledger line once its receipt is read. The statement is the record of what
 * the owner was charged, so its day, property and amount win; the receipt adds who did it, the
 * invoice number and, when the statement line says little ("Owner charge"), what was done.
 */
export function rowFor(line: LedgerLine, read: ReceiptRead, property: string, vendorKey: string): Omit<WorkRow, 'id'> {
  const said = str(line.description)
  const vague = !said || /^(owner (charge|adj|adjustment)|misc|other|expense|invoice|repair)s?$/i.test(said)
  return {
    vendor_key: read.kind === 'vendor' && vendorKey ? vendorKey : null,
    seen_name: read.vendor || null, seen_phone: read.phone || null, seen_email: read.email || null,
    kind: read.kind, done_on: line.date || read.date, listing_id: line.listingId || null, property: property || null,
    what: (vague ? read.what || said : said) || null,
    amount_cents: Math.round(Math.abs(Number(line.amount) || 0) * 100) || (read.total != null ? Math.round(read.total * 100) : null),
    invoice_no: read.invoiceNo || null, invoice_url: line.url || null,
    source: 'owner_statement', source_ref: line.id, status: 'ok', read_by: 'ai',
  }
}

/** The first page of a Guesty attachment as a picture a model can read cheaply. '' when the link is not one of theirs. */
export function pageOne(url: string): string {
  const m = /^(https:\/\/assets\.guesty\.com\/image\/upload\/)(.+)\.([a-z0-9]+)$/i.exec(str(url))
  if (!m) return ''
  return m[1] + (m[3].toLowerCase() === 'pdf' ? 'pg_1,' : '') + 'w_1400,c_limit,q_auto/' + m[2] + '.jpg'
}

// ── what one vendor's history adds up to ─────────────────────────────────────────────────────────
export type WorkSummary = { jobs: number; cents: number; last: string | null; first: string | null; properties: number }
export function summarize(rows: Pick<WorkRow, 'amount_cents' | 'done_on' | 'property' | 'status'>[]): WorkSummary {
  const live = rows.filter(r => r.status !== 'dismissed')
  const days = live.map(r => r.done_on || '').filter(Boolean).sort()
  return {
    jobs: live.length, cents: live.reduce((s, r) => s + (Number(r.amount_cents) || 0), 0),
    last: days.length ? days[days.length - 1] : null, first: days.length ? days[0] : null,
    properties: new Set(live.map(r => fold(r.property)).filter(Boolean)).size,
  }
}

/** Names printed on receipts that match nobody on the list, biggest first, so the list can grow from the statements. */
export type SeenVendor = { name: string; nameKey: string; jobs: number; cents: number; last: string | null; phone: string; email: string; properties: string[]; what: string[] }
export function seenVendors(rows: WorkRow[]): SeenVendor[] {
  const by: Record<string, SeenVendor & { names: Record<string, number> }> = {}
  for (const r of rows) {
    if (r.vendor_key || r.kind !== 'vendor' || r.status === 'dismissed') continue
    const k = nameKey(r.seen_name)
    if (!k) continue
    const g = by[k] || (by[k] = { name: '', nameKey: k, jobs: 0, cents: 0, last: null, phone: '', email: '', properties: [], what: [], names: {} })
    g.jobs++; g.cents += Number(r.amount_cents) || 0
    if (r.done_on && (!g.last || r.done_on > g.last)) g.last = r.done_on
    if (!g.phone && r.seen_phone) g.phone = r.seen_phone
    if (!g.email && r.seen_email) g.email = r.seen_email
    const nm = str(r.seen_name); g.names[nm] = (g.names[nm] || 0) + 1
    if (r.property && g.properties.indexOf(r.property) < 0 && g.properties.length < 4) g.properties.push(r.property)
    if (r.what && g.what.indexOf(r.what) < 0 && g.what.length < 3) g.what.push(r.what)
  }
  return Object.values(by).map(g => {
    // The spelling seen most often is the one shown.
    const name = Object.keys(g.names).sort((a, b) => g.names[b] - g.names[a] || a.localeCompare(b))[0] || ''
    const { names, ...rest } = g
    return { ...rest, name }
  }).sort((a, b) => b.jobs - a.jobs || b.cents - a.cents || a.name.localeCompare(b.name))
}

// ── the reading, paced ───────────────────────────────────────────────────────────────────────────
export type ReadState = { on: boolean; lastRun: string | null; lastError: string | null; read: number; by: string | null }
export const EMPTY_STATE: ReadState = { on: false, lastRun: null, lastError: null, read: 0, by: null }
export function cleanState(raw: any): ReadState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STATE }
  return { on: raw.on === true, lastRun: str(raw.lastRun) || null, lastError: str(raw.lastError) || null, read: Math.max(0, Math.round(Number(raw.read) || 0)), by: str(raw.by) || null }
}
/** Receipts one run reads: under the forty-an-hour ceiling every AI task has, with room to spare. */
export const BATCH = 30
/** What reading `n` receipts costs, in dollars, at a model's price per million tokens. A page is about 1,600 tokens in, the answer about 150 out. */
export function readCost(n: number, price: { in: number; out: number }): number {
  return Math.round(n * ((1600 + 450) * price.in + 150 * price.out) / 1e6 * 100) / 100
}
export const money = (cents: number | null | undefined): string => {
  const c = Number(cents) || 0
  return '$' + (c % 100 === 0 ? (c / 100).toLocaleString('en-US') : (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
}
export const dayWord = (iso: string | null | undefined): string => {
  if (!iso || !DATE.test(iso)) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + d + ', ' + y
}
