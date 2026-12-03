// VENDOR WORK (Jon, 2026-12-02: "Should track all the work we have done, and have all invoices, work
// completed, and when it was completed and what property. We can see vendors based on owner reports.")
// The rules are lib/vendor-work-rules.ts; the table is migration 183 (public.vendor_work).
//
// Two ways a piece of work gets here:
//   LOGGED     someone adds it on a vendor's row on the Vendors page.
//   READ       the owner statements already hold the property, the day and the amount of every owner
//              charge, with the receipt attached, but not the vendor. `runWorkRead` reads each
//              receipt once (page one, as a picture, on the cheapest model), matches the name printed
//              on it to the vendor list, and saves the line. A name that matches nobody is kept and
//              shown under "On receipts, not on the list", where one tap adds the vendor and gives
//              them their history. A shop receipt or our own handyman's hours is not a vendor's work
//              and is filed as such, so the line is not read again.
//
// The reading has its own switch (setting `vendor_work_read`), ships OFF, and runs thirty receipts an
// hour from /api/cron/vendor-work-read, inside the AI budget like every other call. Nothing here
// writes to Guesty or changes a vendor: adding a vendor from a receipt is a person's tap.
// FAIL-OPEN: before migration 183 every read answers with nothing and every write says why.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { getSettingFresh, setSetting } from './app-settings'
import { recordRun } from './automation-runs'
import { anthropicMessages } from './anthropic-call'
import { textOf } from './anthropic-text'
import { modelPairFor, tierFor, MODEL_PRICE, MODEL_LABEL } from './ai-models'
import { listVendors, saveVendor } from './project-vendors'
import { WORK_KEY, BATCH, cleanState, cleanRead, matchVendor, rowFor, pageOne, summarize, seenVendors, nameKey, readCost, type WorkRow, type WorkSummary, type SeenVendor, type ReadState, type LedgerLine, type ReceiptRead } from './vendor-work-rules'

const TASK = 'vendor-receipt-read'
const COLS = 'id,vendor_key,seen_name,seen_phone,seen_email,kind,done_on,listing_id,property,what,amount_cents,invoice_no,invoice_url,source,source_ref,status,read_by,created_at'
const str = (v: any) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim()
const DATE = /^\d{4}-\d{2}-\d{2}$/
const missing = (e: any) => /vendor_work|relation .* does not exist|schema cache/i.test(String(e?.message || e || ''))

// ── one vendor's history ─────────────────────────────────────────────────────────────────────────
export type VendorWork = { rows: WorkRow[]; summary: WorkSummary; seen: { phone: string; email: string } }
export async function workFor(vendorKey: string): Promise<VendorWork> {
  const empty: VendorWork = { rows: [], summary: summarize([]), seen: { phone: '', email: '' } }
  try {
    const { data, error } = await supabaseAdmin().from('vendor_work').select(COLS).eq('vendor_key', vendorKey).neq('status', 'dismissed')
      .order('done_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(400)
    if (error) return empty
    const rows = (data || []) as WorkRow[]
    return { rows, summary: summarize(rows), seen: { phone: str(rows.find(r => r.seen_phone)?.seen_phone), email: str(rows.find(r => r.seen_email)?.seen_email) } }
  } catch { return empty }
}

export type WorkInput = { vendor_key: string; done_on?: string; property?: string; what?: string; amount?: number | string; invoice_no?: string; invoice_url?: string }
export async function logWork(v: WorkInput, by: string): Promise<{ ok: true; row: WorkRow } | { ok: false; error: string }> {
  const vendor_key = str(v.vendor_key), what = str(v.what).slice(0, 300)
  if (!vendor_key) return { ok: false, error: 'Which vendor?' }
  if (!what) return { ok: false, error: 'Say what was done.' }
  const amt = v.amount == null || v.amount === '' ? NaN : Number(String(v.amount).replace(/[$,\s]/g, ''))
  const url = str(v.invoice_url)
  if (url && !/^https:\/\//i.test(url)) return { ok: false, error: 'The invoice link must start with https://' }
  try {
    const { data, error } = await supabaseAdmin().from('vendor_work').insert({
      vendor_key, kind: 'vendor', done_on: DATE.test(str(v.done_on)) ? str(v.done_on) : null, property: str(v.property).slice(0, 120) || null, what,
      amount_cents: Number.isFinite(amt) && amt >= 0 ? Math.round(amt * 100) : null, invoice_no: str(v.invoice_no).slice(0, 60) || null, invoice_url: url || null,
      source: 'manual', status: 'ok', read_by: by, created_by: by,
    }).select(COLS).single()
    if (error) return { ok: false, error: missing(error) ? 'Work history is not set up yet (migration 183).' : error.message }
    return { ok: true, row: data as WorkRow }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

/** Take one line off a vendor's history. A logged line is deleted; a line read off a statement is kept as dismissed, so it is not read again. */
export async function removeWork(id: string, by: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('vendor_work').select('id,source').eq('id', id).maybeSingle()
    if (!data) return { ok: false, error: 'not found' }
    const { error } = (data as any).source === 'manual'
      ? await db.from('vendor_work').delete().eq('id', id)
      : await db.from('vendor_work').update({ status: 'dismissed', updated_at: new Date().toISOString(), read_by: by }).eq('id', id)
    return error ? { ok: false, error: error.message } : { ok: true }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

// ── names on receipts that are not on the list ───────────────────────────────────────────────────
async function unmatchedRows(): Promise<WorkRow[]> {
  try {
    const r = await pageRows<WorkRow>((a, b) => supabaseAdmin().from('vendor_work').select(COLS).is('vendor_key', null).eq('kind', 'vendor').eq('status', 'ok').order('id').range(a, b), 5)
    return r.rows
  } catch { return [] }
}
export async function seenOnReceipts(): Promise<SeenVendor[]> { return seenVendors(await unmatchedRows()) }

const idsFor = async (key: string) => (await unmatchedRows()).filter(r => nameKey(r.seen_name) === key).map(r => r.id)
async function setOn(ids: string[], patch: Record<string, any>): Promise<number> {
  let n = 0
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    const { error } = await supabaseAdmin().from('vendor_work').update({ ...patch, updated_at: new Date().toISOString() }).in('id', chunk)
    if (!error) n += chunk.length
  }
  return n
}
/** A name on receipts becomes a vendor on the list (tagged Ours: they have worked for us) and takes its work with it. */
export async function addSeenVendor(key: string, by: string): Promise<{ ok: boolean; vendorKey?: string; moved?: number; error?: string }> {
  const g = (await seenOnReceipts()).find(x => x.nameKey === key)
  if (!g) return { ok: false, error: 'That name is no longer waiting.' }
  const saved = await saveVendor({ label: g.name, phone: g.phone || undefined, email: g.email || undefined, use: 'ours',
    notes: `Found on owner statement receipts: ${g.jobs} ${g.jobs === 1 ? 'job' : 'jobs'}${g.last ? ', last ' + g.last : ''}${g.what.length ? '. ' + g.what.join('; ') : ''}.` }, by)
  if (!saved.ok) return { ok: false, error: saved.error }
  return { ok: true, vendorKey: saved.vendor.key, moved: await setOn(await idsFor(key), { vendor_key: saved.vendor.key }) }
}
/** The same name, given to a vendor already on the list (the receipt spells them differently). */
export async function giveSeenTo(key: string, vendorKey: string): Promise<{ ok: boolean; moved: number }> {
  return { ok: true, moved: await setOn(await idsFor(key), { vendor_key: vendorKey }) }
}
/** Not a vendor (a shop, a person, a misread): stop showing the name. */
export async function dismissSeen(key: string, by: string): Promise<{ ok: boolean; moved: number }> {
  return { ok: true, moved: await setOn(await idsFor(key), { status: 'dismissed', read_by: by }) }
}

// ── reading the owner statements ─────────────────────────────────────────────────────────────────
const state = async (): Promise<ReadState> => { try { return cleanState(await getSettingFresh<unknown>(WORK_KEY, null)) } catch { return cleanState(null) } }

/** Every owner charge with a receipt attached, newest first. Channel fees and revenue lines are not work. */
async function ledgerLines(): Promise<LedgerLine[]> {
  const sb = supabaseAdmin()
  const r = await pageRows<any>((a, b) => sb.from('guesty_owner_ledger')
    .select('id, entry_date, listing_id, amount, line_name, charge_code, descr:raw->>description, att:raw->attachments')
    // Only the lines that carry an attachment at all (about 1,550 of 60,000), whatever their charge code.
    .not('raw->attachments', 'is', null).neq('raw->>attachments', '[]').neq('raw->>attachments', 'null')
    .order('entry_date', { ascending: false }).order('id').range(a, b), 8)
  const out: LedgerLine[] = []
  for (const x of r.rows) {
    // Transfers between folios and channel or revenue lines are money moving, not work.
    if (str(x.charge_code) === 'FT' || /channel fee|revenue management/i.test(str(x.line_name))) continue
    const a = Array.isArray(x.att) ? x.att[0] : null
    const url = str(a?.url)
    if (!/^https:\/\//i.test(url)) continue
    out.push({ id: str(x.id), date: DATE.test(str(x.entry_date)) ? str(x.entry_date) : null, listingId: str(x.listing_id) || null, amount: Number(x.amount) || 0,
      description: str(x.descr) || str(x.line_name), url, ext: (str(a?.originalExtension) || (/\.([a-z0-9]+)$/i.exec(url)?.[1] || '')).toLowerCase() })
  }
  return out
}
async function readRefs(): Promise<Set<string>> {
  const r = await pageRows<any>((a, b) => supabaseAdmin().from('vendor_work').select('id,source_ref').eq('source', 'owner_statement').order('id').range(a, b), 12)
  return new Set(r.rows.map(x => str(x.source_ref)).filter(Boolean))
}

export type ReadStatus = { ready: boolean; on: boolean; total: number; read: number; left: number; lastRun: string | null; lastError: string | null; model: string; costLeft: number; perHour: number; hoursLeft: number }
export async function readStatus(): Promise<ReadStatus> {
  const st = await state()
  const tier = await tierFor(TASK).catch(() => 'haiku' as const)
  const base = { on: st.on, lastRun: st.lastRun, lastError: st.lastError, model: MODEL_LABEL[tier], perHour: BATCH }
  try {
    const [lines, done] = await Promise.all([ledgerLines(), readRefs()])
    const left = lines.filter(l => !done.has(l.id)).length
    // The same receipt is often attached to several lines; it is read once.
    const pages = new Set(lines.filter(l => !done.has(l.id)).map(l => l.url)).size
    return { ...base, ready: true, total: lines.length, read: lines.length - left, left, costLeft: readCost(pages, MODEL_PRICE[tier]), hoursLeft: Math.ceil(left / BATCH) }
  } catch { return { ...base, ready: false, total: 0, read: 0, left: 0, costLeft: 0, hoursLeft: 0 } }
}
export async function setReading(on: boolean, by: string): Promise<ReadState> {
  const st = await state(); st.on = on; st.by = by
  await setSetting(WORK_KEY, st, by)
  return st
}

const PROMPT = `You read one receipt, invoice or work slip that a vacation rental manager attached to a charge on an owner's statement. Answer with JSON only:
{"kind": "vendor" | "store" | "internal" | "unclear", "vendor": "", "phone": "", "email": "", "invoice_no": "", "date": "YYYY-MM-DD or empty", "total": number or null, "what": ""}

- kind "vendor": an outside company or tradesperson did work or a service (repair, pest control, plumbing, A/C, locksmith, cleaning company, pool, roofing, photography). kind "store": goods bought from a shop or website (Amazon, Walmart, Home Depot, Target, a supermarket, a hardware store). kind "internal": the manager's own staff, timesheet or internal work slip (the manager is Stay Hospitality, also written Stay SoFlo). kind "unclear": you cannot tell, or the page is not readable.
- vendor: the business that issued the document, exactly as printed, without the address. For kind "internal" leave it empty. Never put the customer (Stay Hospitality, the owner, the guest) here.
- phone and email: the issuing business's own, as printed. Empty when not printed.
- invoice_no: the invoice, receipt or order number. date: the service or invoice date. total: the amount due or paid.
- what: the work done or goods bought in ten words or fewer, plain words.
Do not guess. Anything not on the page stays empty or null.`

type Block = { ok: true; block: any } | { ok: false; why: string }
async function pageBlock(line: LedgerLine): Promise<Block> {
  const grab = async (url: string) => {
    const r = await fetch(url, { cache: 'no-store' })
    if (!r.ok) return null
    const type = str(r.headers.get('content-type')).split(';')[0].toLowerCase()
    const bytes = Buffer.from(await r.arrayBuffer())
    return { type, bytes }
  }
  try {
    // Page one as a picture: one small image whatever the document, so a ten-page PDF costs what a photo costs.
    const small = pageOne(line.url)
    const a = small ? await grab(small).catch(() => null) : null
    if (a && /^image\/(jpeg|png|webp|gif)$/.test(a.type) && a.bytes.length < 4_500_000) return { ok: true, block: { type: 'image', source: { type: 'base64', media_type: a.type, data: a.bytes.toString('base64') } } }
    const b = await grab(line.url)
    if (!b) return { ok: false, why: 'the attachment could not be opened' }
    if (b.bytes.length > 9_000_000) return { ok: false, why: 'the attachment is too large to read' }
    if (/pdf/.test(b.type) || line.ext === 'pdf') return { ok: true, block: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b.bytes.toString('base64') } } }
    if (/^image\/(jpeg|png|webp|gif)$/.test(b.type)) return { ok: true, block: { type: 'image', source: { type: 'base64', media_type: b.type, data: b.bytes.toString('base64') } } }
    return { ok: false, why: 'the attachment is not a picture or a PDF' }
  } catch (e: any) { return { ok: false, why: String(e?.message || e).slice(0, 120) } }
}

/** One receipt. `stop` means the AI itself refused (budget, limit, outage): leave the line for the next run. */
async function readReceipt(line: LedgerLine, key: string): Promise<{ read: ReceiptRead } | { skip: string } | { stop: string }> {
  const b = await pageBlock(line)
  if (!b.ok) return { skip: b.why }
  const { model, fallback } = await modelPairFor(TASK)
  const r = await anthropicMessages(key, { model, max_tokens: 400, system: PROMPT,
    messages: [{ role: 'user', content: [b.block, { type: 'text', text: `On the owner's statement this was charged as: "${line.description.slice(0, 160)}". Read the document into the JSON.` }] }] }, fallback, TASK)
  if (!r.ok) {
    const msg = String(r.data?.error?.message || `reading failed (${r.status})`).slice(0, 200)
    // A document the model will not take is this line's problem; anything else is ours, so stop and try later.
    return r.status === 400 && !/budget|credit|billing/i.test(msg) ? { skip: 'the attachment could not be read' } : { stop: msg }
  }
  try { const t = textOf(r.data); return { read: cleanRead(JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1))) } }
  catch { return { skip: 'the answer could not be read' } }
}

export type WorkReadRun = { ok: boolean; ran: boolean; why: string; read: number; matched: number; unmatched: number; notVendor: number; skipped: number; reused: number; left: number; error?: string; sample?: any[] }
/**
 * One pass over the owner statements. `dry` reads nothing and says what a run would do. `force` runs
 * with the switch off (an admin trying a few). `limit` caps the receipts (thirty at most).
 */
export async function runWorkRead(opts: { dry?: boolean; force?: boolean; limit?: number; by?: string } = {}): Promise<WorkReadRun> {
  const started = Date.now(), by = opts.by || 'vendor-work-read'
  const out: WorkReadRun = { ok: true, ran: false, why: '', read: 0, matched: 0, unmatched: 0, notVendor: 0, skipped: 0, reused: 0, left: 0 }
  try {
    const st = await state()
    const [lines, done] = await Promise.all([ledgerLines(), readRefs()])
    const todoAll = lines.filter(l => !done.has(l.id))
    out.left = todoAll.length
    if (opts.dry) return { ...out, why: st.on ? `would read ${Math.min(BATCH, todoAll.length)} of ${todoAll.length}` : `reading is off; ${todoAll.length} waiting` }
    if (!st.on && !opts.force) return { ...out, why: 'reading is off' }
    if (!todoAll.length) return { ...out, why: 'every receipt is read' }
    const key = process.env.ANTHROPIC_API_KEY
    if (!key) return { ...out, ok: false, why: 'AI not configured', error: 'ANTHROPIC_API_KEY is not set' }
    const todo = todoAll.slice(0, Math.max(1, Math.min(BATCH, Math.round(Number(opts.limit) || BATCH))))
    const sb = supabaseAdmin()
    const vendors = await listVendors(true)
    const names: Record<string, string> = {}
    const lids = Array.from(new Set(todo.map(l => l.listingId || '').filter(Boolean)))
    if (lids.length) { const { data } = await sb.from('guesty_listings').select('id, nickname, title').in('id', lids); for (const l of (data as any[]) || []) names[str(l.id)] = str(l.nickname || l.title) }
    // A receipt already read for another line (one invoice split across units) is not read again.
    const known: Record<string, ReceiptRead> = {}
    const urls = Array.from(new Set(todo.map(l => l.url)))
    for (let i = 0; i < urls.length; i += 40) {
      const { data } = await sb.from('vendor_work').select('invoice_url,kind,seen_name,seen_phone,seen_email,invoice_no,what').eq('source', 'owner_statement').eq('read_by', 'ai').in('invoice_url', urls.slice(i, i + 40))
      for (const r of (data as any[]) || []) if (r.invoice_url && !known[r.invoice_url] && (r.seen_name || r.kind !== 'vendor')) known[r.invoice_url] = { kind: r.kind, vendor: str(r.seen_name), phone: str(r.seen_phone), email: str(r.seen_email), invoiceNo: str(r.invoice_no), date: null, total: null, what: str(r.what) }
    }
    let stop = ''
    for (const line of todo) {
      if (Date.now() - started > 240_000) break
      let read = known[line.url]
      let skipWhy = ''
      if (read) out.reused++
      else {
        const r = await readReceipt(line, key)
        if ('stop' in r) { stop = r.stop; break }
        if ('skip' in r) { skipWhy = r.skip; read = { kind: 'unclear', vendor: '', phone: '', email: '', invoiceNo: '', date: null, total: null, what: '' } }
        else { read = r.read; known[line.url] = read }
      }
      const vk = read.kind === 'vendor' ? matchVendor({ name: read.vendor, phone: read.phone, email: read.email }, vendors) : ''
      const row = rowFor(line, read, names[line.listingId || ''] || '', vk)
      const { error } = await sb.from('vendor_work').insert({ ...row, created_by: by })
      if (error && !/duplicate key|23505/i.test(String(error.message) + String((error as any).code))) { stop = missing(error) ? 'Work history is not set up yet (migration 183).' : error.message; break }
      out.read++
      if (skipWhy) out.skipped++
      else if (read.kind !== 'vendor') out.notVendor++
      else if (vk) out.matched++
      else out.unmatched++
      if (opts.limit && out.sample === undefined) out.sample = []
      if (out.sample && out.sample.length < 12) out.sample.push({ property: row.property, on: row.done_on, charged_as: line.description, kind: read.kind, seen: read.vendor, vendor: vk || null, what: row.what, amount: row.amount_cents, skipped: skipWhy || undefined })
    }
    out.ran = true; out.left = todoAll.length - out.read
    out.why = stop ? 'stopped: ' + stop : `read ${out.read}`
    if (stop) { out.ok = out.read > 0; out.error = stop }
    await setSetting(WORK_KEY, { ...st, lastRun: new Date().toISOString(), lastError: stop || null, read: st.read + out.read }, by)
    recordRun({ name: 'vendor-work-read', ok: !stop || out.read > 0, itemCount: out.read, detail: { read: out.read, matched: out.matched, unmatched: out.unmatched, notVendor: out.notVendor, skipped: out.skipped, reused: out.reused, left: out.left }, error: stop || null, ms: Date.now() - started })
    return out
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) recordRun({ name: 'vendor-work-read', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ...out, ok: false, why: missing(e) ? 'Work history is not set up yet (migration 183).' : 'failed', error }
  }
}
