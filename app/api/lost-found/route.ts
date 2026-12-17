// LOST & FOUND (Jon, 2026-11-04: "views lost and found items, assign to reservation and manage this").
//   GET                         → every item, newest find first (?status=held|open|resolved|all, ?q=)
//   GET ?stays=1&listing=&date= → the reservations that were in THAT unit around THAT date (the
//                                 picker's first guess at whose it is), plus ?guest= name search
//   POST                        → log a find
//   PATCH                       → attach a stay / change status / add a note / shipping details
//   GET ?guestaddr=<reservation> → the guest's address from the Guesty booking, in parts (2026-12-16)
//   GET ?shipcfg=1 / PUT {markupPct} → the markup for our time on the shipping estimate (app_settings, 20%)
// Table: lost_found_items (172_lost_found.sql). Every change appends to `history`.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { marketOf } from '@/lib/segments'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { unitLabel } from '@/lib/unit-label'
import { HOLD_DAYS, autoToss, ignoreSlackTs } from '@/lib/lost-found-cleanup'
import { payContext, billOnFolio, pushShipTask, syncSent, lostFoundHome, deliveryTuesday } from '@/lib/lost-found-pay'
import { getSetting, setSetting } from '@/lib/app-settings'
import { fromGuestyGuest } from '@/lib/ship-address'
import { inHandAt, payBlockedReason } from '@/lib/lost-found-rules'
import { paidSlackNote } from '@/lib/lost-found-note'
import { liveQuote, liveQuoteOn, shippoKeyProblem, SHIPPO_KEY_SETTING } from '@/lib/ship-quote'
import { quoteHistoryLine, shipFrom, type QuoteAddr } from '@/lib/ship-quote-rules'
import { parseShipTo } from '@/lib/ship-address'
import { estimateShipping, zipFromShipTo, cleanMarkup, DEFAULT_MARKUP_PCT, MARKUP_SETTING_KEY, PACKAGES, type PackageKey } from '@/lib/lost-found-ship'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const STATUSES = ['held', 'contacted', 'claimed', 'shipping', 'returned', 'donated', 'discarded', 'not_lost_found'] as const
const CATEGORIES = ['clothing', 'electronics', 'documents', 'jewelry', 'toiletries', 'toys', 'keys_cards', 'other'] as const
const RESOLVED = ['returned', 'donated', 'discarded', 'not_lost_found']
// Hold window: Held / Contacted items 30 days past the find with nothing requested are marked
// Discarded automatically (lib/lost-found-cleanup autoToss — on page load and every cron run).

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function num(v: any): number | null { const n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null }
function todayET(): string { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) }
function isDate(s: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T12:00:00').getTime()) }
function shiftDate(iso: string, days: number): string { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10) }

// The two housekeeping passes (delivery tasks completed in Breezeway → Sent, and the 30-day toss)
// used to run one after the other on EVERY list load — the Today strip reads this list too. They now
// run side by side and at most once every two minutes per server instance; the cron runs both every
// 15 minutes regardless (2026-11-09 audit).
let _lastUpkeep = 0
async function upkeep(): Promise<void> {
  if (Date.now() - _lastUpkeep < 120_000) return
  _lastUpkeep = Date.now()
  await Promise.allSettled([syncSent(), autoToss()])
}
// The line autoToss writes. An item whose LAST history line is this one was closed by the clock, and
// nobody has yet said the thing itself left the shelf — the page lists those as "Hold ended".
const AUTO_TOSS = /not collected or requested within/i

async function listingMap(db: any): Promise<Record<string, { name: string; market: string }>> {
  const { data } = await db.from('guesty_listings').select('id,nickname,title,building,address_city')
  const m: Record<string, { name: string; market: string }> = {}
  for (const l of (data || []) as any[]) { const name = unitLabel(l); m[String(l.id)] = { name, market: marketOf(l.building, l.address_city, name) } }
  return m
}

function shapeStay(r: any, lmap: Record<string, { name: string; market: string }>) {
  const li = lmap[String(r.listing_id)]
  return {
    reservationId: String(r.id), listingId: String(r.listing_id),
    unit: li ? li.name : 'Unknown unit', market: li ? li.market : 'Other',
    guestName: r.guest_name || '', guestPhone: r.guest_phone || null, guestEmail: r.guest_email || null,
    checkIn: r.check_in, checkOut: r.check_out, channel: r.source || null,
    confirmationCode: r.confirmation_code || null,
    guestyUrl: 'https://app.guesty.com/reservations/' + String(r.id) + '/summary',
  }
}

export async function GET(req: NextRequest) {
  const gate = await requireLevel('lost-found', 'view')
  if (!gate.ok) return gate.res
  const p = req.nextUrl.searchParams
  try {
    const db = supabaseAdmin()

    // ---- Where delivery tasks go: Breezeway's Lost and Found property and the next delivery Tuesday ----
    if (str(p.get('bzhome')) === '1') { const h = await lostFoundHome(); return NextResponse.json({ ok: !!h.id, homeId: h.id, name: h.name, nextDelivery: deliveryTuesday() }) }

    // ---- How to ask this guest to pay: the booking's channel and its Guesty conversation ----
    if (str(p.get('pay')).trim()) return NextResponse.json({ ok: true, ...(await payContext(str(p.get('pay')).trim(), str(p.get('unit')))) })

    // ---- The guest's address on the booking (Jon, 2026-12-16: "as you type the address it populates, etc.") ----
    // Guesty's reservation keeps the guest's hometown, and a full address when the channel sent one.
    // By ITEM id (Vic 12-17): only the booking attached to that item, and only for people who contact guests.
    if (str(p.get('guestaddr')).trim()) {
      if (!canContact(gate.access)) return NextResponse.json({ ok: false, error: 'The guest address is for the guest team.' }, { status: 403 })
      const { data: it } = await db.from('lost_found_items').select('reservation_id').eq('id', str(p.get('guestaddr')).trim()).maybeSingle()
      if (!it || !(it as any).reservation_id) return NextResponse.json({ ok: true, addr: null })
      const { data: r } = await db.from('guesty_reservations')
        .select('id,guest_name,gAddress:raw->guest->address,gHometown:raw->guest->>hometown,gCountry:raw->guest->>country')
        .eq('id', str((it as any).reservation_id)).maybeSingle()
      const row: any = r || {}
      const addr = r ? fromGuestyGuest({ name: str(row.guest_name), address: row.gAddress, hometown: str(row.gHometown), country: str(row.gCountry) }) : null
      return NextResponse.json({ ok: true, addr })
    }
    // ---- The markup for our time on the shipping estimate (Jon, 2026-12-16: "20% markup for our time") ----
    if (str(p.get('shipcfg')) === '1') {
      const cfg = await getSetting<any>(MARKUP_SETTING_KEY, null)
      const full = atLeast(((gate.access as any)?.levels || {})['lost-found'], 'full')
      return NextResponse.json({ ok: true, markupPct: cfg && cfg.markupPct != null ? cleanMarkup(cfg.markupPct) : DEFAULT_MARKUP_PCT, live: await liveQuoteOn(), from: full ? { Miami: fromAddr(cfg, 'Miami'), Broward: fromAddr(cfg, 'Broward'), North: fromAddr(cfg, 'North'), 'Palm Beach': fromAddr(cfg, 'Palm Beach') } : null })
    }
    // ---- LIVE CARRIER QUOTE (Jon 2026-12-17: "an actual quoted price ... and add a 20% buffer"): ?quote=<item id>&pkg=&lbs=.
    // The guest's address is read here from the item, never sent by the page, and never sent back.
    if (p.get('quote')) {
      const { data: it } = await supabaseAdmin().from('lost_found_items').select('id,ship_to,market').eq('id', str(p.get('quote'))).maybeSingle()
      if (!it) return NextResponse.json({ ok: false, error: 'Item not found' }, { status: 404 })
      const cfg = await getSetting<any>(MARKUP_SETTING_KEY, null)
      const pk = PACKAGES.find(x => x.key === str(p.get('pkg'))) || PACKAGES[1]
      const lbsIn = Number(p.get('lbs'))
      const q = await liveQuote({ from: fromAddr(cfg, (it as any).market), to: toAddr(it.ship_to), lbs: Number.isFinite(lbsIn) && lbsIn > 0 ? lbsIn : pk.lbs, dims: pk.dims, markupPct: cfg && cfg.markupPct != null ? cleanMarkup(cfg.markupPct) : DEFAULT_MARKUP_PCT })
      return NextResponse.json(q.ok ? { ok: true, quote: q } : { ok: true, quote: null, reason: q.reason, setup: !!q.setup })
    }

    // ---- Stay picker: who was in this unit when the item turned up? ----
    if (str(p.get('stays')) === '1' || str(p.get('guest')).trim()) {
      const lmap = await listingMap(db)
      const listing = str(p.get('listing')).trim()
      const date = isDate(str(p.get('date'))) ? str(p.get('date')) : todayET()
      const guest = str(p.get('guest')).trim()
      if (guest && guest.length < 3) return NextResponse.json({ ok: true, stays: [] })
      let qy = db.from('guesty_reservations')
        .select('id,listing_id,guest_name,guest_phone,guest_email,check_in,check_out,status,source,confirmation_code')
        .in('status', ['confirmed', 'closed'])
      if (guest) {
        qy = qy.ilike('guest_name', '%' + guest + '%')
      } else if (listing) {
        // Stays that checked out in the 45 days up to the find (the one that just left is first), plus
        // the stay in-house that day — a guest sometimes reports a loss while still there.
        qy = qy.eq('listing_id', listing).lte('check_in', date).gte('check_out', shiftDate(date, -45))
      } else {
        return NextResponse.json({ ok: true, stays: [] })
      }
      const { data: rows, error } = await qy.order('check_out', { ascending: false }).limit(12)
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
      const okC = canContact(gate.access)
      const stays = ((rows || []) as any[]).filter(r => !/cancel|inquiry/i.test(str(r.status))).map(r => shapeStay(r, lmap)).map(s => okC ? s : { ...s, guestPhone: null, guestEmail: null })
      return NextResponse.json({ ok: true, stays })
    }

    // ---- The list ----
    // A delivery task completed in Breezeway shows as Sent the next time anyone looks.
    try { await upkeep() } catch { /* the cron catches up */ }
    const status = str(p.get('status')) || 'open'
    let qy = db.from('lost_found_items').select('*')
    if (status === 'open') qy = qy.not('status', 'in', '(' + RESOLVED.join(',') + ')')
    else if (status === 'resolved') qy = qy.in('status', RESOLVED)
    else if (status !== 'all' && (STATUSES as readonly string[]).includes(status)) qy = qy.eq('status', status)
    // Alongside the open list: items the 30-day clock closed in the last 30 days that nobody has
    // confirmed were actually tossed or donated. A separate field, so the open list's meaning (and the
    // Today strip that reads it) is unchanged.
    const tossQ = status === 'open'
      ? db.from('lost_found_items').select('*').eq('status', 'discarded').gte('resolved_at', new Date(Date.now() - 30 * 86400000).toISOString()).order('resolved_at', { ascending: false }).limit(100)
      : null
    const [{ data, error }, tossRes] = await Promise.all([
      qy.order('found_date', { ascending: false }).order('created_at', { ascending: false }).limit(500),
      tossQ ? tossQ : Promise.resolve({ data: [] as any[] }),
    ])
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    const needle = str(p.get('q')).trim().toLowerCase()
    let items = (data || []) as any[]
    const tossQueue = (((tossRes as any)?.data || []) as any[]).filter(r => {
      const h = Array.isArray(r.history) ? r.history : []
      const last = h[h.length - 1]
      return !!last && str(last.who) === 'Lighthouse' && AUTO_TOSS.test(str(last.note))
    })
    // Where each delivery task stands in Breezeway (one read of the mirror): the day it is set for,
    // who has it, and whether it was cancelled there — a cancelled task would otherwise sit unseen.
    const taskIds = Array.from(new Set(items.map(i => str(i.breezeway_task_id)).filter(Boolean)))
    if (taskIds.length) {
      try {
        const { data: ts } = await db.from('breezeway_tasks_sync').select('id,status,scheduled_date,assignees').in('id', taskIds)
        const byId: Record<string, any> = {}
        for (const t of (ts || []) as any[]) byId[str(t.id)] = t
        items = items.map(i => {
          const t = i.breezeway_task_id ? byId[str(i.breezeway_task_id)] : null
          return t ? { ...i, delivery: { status: str(t.status), date: str(t.scheduled_date).slice(0, 10) || null, assignees: Array.isArray(t.assignees) ? t.assignees.map(str) : [] } } : i
        })
      } catch { /* the page still shows the task number */ }
    }
    if (needle) items = items.filter(i => [i.unit, i.item, i.description, i.guest_name, i.found_by, i.storage_location].some(v => str(v).toLowerCase().includes(needle)))
    const today = todayET()
    const counts: Record<string, number> = {}
    for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1
    const okC = canContact(gate.access)
    return NextResponse.json({ ok: true, today, holdDays: HOLD_DAYS, count: items.length, counts, canContact: okC, items: items.map(i => maskItem(i, okC)), tossQueue: tossQueue.map(i => maskItem(i, okC)) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

function entry(who: string, what: string, note?: string) {
  return { at: new Date().toISOString(), who, what, ...(note ? { note } : {}) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('lost-found', 'edit')
  if (!gate.ok) return gate.res
  const who = gate.access.email || 'unknown'
  try {
    const b = await req.json().catch(() => ({} as any))
    const item = str(b.item).trim().slice(0, 160)
    const unit = str(b.unit).trim().slice(0, 120)
    if (!item) return NextResponse.json({ ok: false, error: 'What was found?' }, { status: 400 })
    if (!unit) return NextResponse.json({ ok: false, error: 'Which unit?' }, { status: 400 })
    const foundDate = isDate(str(b.foundDate)) ? str(b.foundDate) : todayET()
    const category = (CATEGORIES as readonly string[]).includes(str(b.category)) ? str(b.category) : 'other'
    const db = supabaseAdmin()
    let market = str(b.market) || null
    if (!market && b.listingId) { const lmap = await listingMap(db); market = lmap[str(b.listingId)]?.market || null }
    const row: any = {
      listing_id: str(b.listingId) || null, unit, market, item,
      description: str(b.description).trim().slice(0, 2000) || null,
      category, found_where: str(b.foundWhere).trim().slice(0, 200) || null,
      found_date: foundDate, found_by: str(b.foundBy).trim().slice(0, 120) || null,
      storage_location: str(b.storageLocation).trim().slice(0, 200) || null,
      photos: Array.isArray(b.photos) ? b.photos.filter((x: any) => typeof x === 'string').slice(0, 12) : [],
      status: 'held', created_by: who,
      history: [entry(who, 'logged', 'Found in ' + unit + (b.foundWhere ? ' — ' + str(b.foundWhere) : ''))],
    }
    // The stay can be attached at logging time (the form offers the picker right away).
    if (b.stay && typeof b.stay === 'object') b.stay = await stayFromBooking(db, b.stay)
    if (b.stay && typeof b.stay === 'object') Object.assign(row, stayCols(b.stay), { history: [...row.history, entry(who, 'attached', stayLine(b.stay))] })
    const { data, error } = await db.from('lost_found_items').insert(row).select('*').single()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, item: maskItem(data, canContact(gate.access)) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// GUEST CONTACT DETAILS (Vic 12-17): lost-found is open to every login (edit), but a guest's phone, email and home
// address are only for people who contact guests: messages view, or lost-found full. Everyone else sees the name,
// unit and dates. Applied to every response that carries an item or a stay.
function fromAddr(cfg: any, market: any): QuoteAddr { return shipFrom(str(market), cfg && cfg.from) }
function toAddr(line: any): QuoteAddr | null { const a = parseShipTo(str(line)); return str(a.street) ? a : null }
function canContact(access: any): boolean { const lv = (access && access.levels) || {}; return atLeast(lv['messages'], 'view') || atLeast(lv['lost-found'], 'full') }
function maskItem<T extends Record<string, any> | null | undefined>(i: T, ok: boolean): T { return (!i || ok) ? i : ({ ...i, guest_phone: null, guest_email: null, ship_to: i.ship_to ? '(address on file)' : null } as any) }
// A stay is attached by its reservation id; phone and email are read here from the booking, never taken from the page.
async function stayFromBooking(db: any, s: any): Promise<any> {
  const id = str(s && s.reservationId).trim()
  if (!id) return s
  const { data } = await db.from('guesty_reservations').select('guest_phone,guest_email').eq('id', id).maybeSingle()
  return { ...s, guestPhone: data ? (data.guest_phone || null) : null, guestEmail: data ? (data.guest_email || null) : null }
}

function stayCols(s: any) {
  return {
    reservation_id: str(s.reservationId) || null, guest_name: str(s.guestName) || null,
    guest_phone: str(s.guestPhone) || null, guest_email: str(s.guestEmail) || null,
    check_in: isDate(str(s.checkIn)) ? str(s.checkIn) : null, check_out: isDate(str(s.checkOut)) ? str(s.checkOut) : null,
  }
}
function stayLine(s: any) { return 'Attached to ' + (str(s.guestName) || 'a stay') + (s.checkIn ? ' (' + str(s.checkIn) + ' → ' + str(s.checkOut) + ')' : '') }

export async function PATCH(req: NextRequest) {
  const gate = await requireLevel('lost-found', 'edit')
  if (!gate.ok) return gate.res
  const who = gate.access.email || 'unknown'
  try {
    const b = await req.json().catch(() => ({} as any))
    const id = str(b.id).trim()
    if (!id) return NextResponse.json({ ok: false, error: 'Missing id' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: cur, error: e0 } = await db.from('lost_found_items').select('*').eq('id', id).single()
    if (e0 || !cur) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
    const history: any[] = Array.isArray(cur.history) ? cur.history.slice() : []
    const upd: any = {}

    if (b.stay === null) { // detach
      Object.assign(upd, { reservation_id: null, guest_name: null, guest_phone: null, guest_email: null, check_in: null, check_out: null })
      history.push(entry(who, 'detached', 'Stay removed'))
    } else if (b.stay && typeof b.stay === 'object') {
      const st = await stayFromBooking(db, b.stay)
      Object.assign(upd, stayCols(st)); history.push(entry(who, 'attached', stayLine(st)))
    }
    if (b.status !== undefined) {
      const s = str(b.status)
      if (!(STATUSES as readonly string[]).includes(s)) return NextResponse.json({ ok: false, error: 'Bad status' }, { status: 400 })
      // NO PAYMENT, NO SHIPPED (2026-11-10): shipping is paid by the guest, so an unpaid item can only
      // be marked Shipped as an explicit goodwill shipment — goodwill:true plus a note saying why. The
      // page asks for the reason; the history keeps it.
      const goodwill = s === 'shipping' && s !== cur.status && !cur.shipping_paid
      if (goodwill && !(b.goodwill === true && str(b.note).trim().length >= 3)) return NextResponse.json({ ok: false, error: 'The guest has not paid — mark it paid first. Shipping it at no charge needs a reason (use “Shipped at no charge”).' }, { status: 400 })
      if (s !== cur.status) {
        upd.status = s
        if (s === 'contacted' && !cur.contacted_at) upd.contacted_at = new Date().toISOString()
        upd.resolved_at = RESOLVED.includes(s) ? new Date().toISOString() : null
        history.push(goodwill
          ? entry(who, 'goodwill shipment', 'Shipped at no charge to the guest — ' + str(b.note).trim().slice(0, 500))
          : entry(who, 'status', cur.status + ' → ' + s + (b.note ? ': ' + str(b.note).trim().slice(0, 500) : '')))
      }
    }
    if (b.note && b.status === undefined && b.action !== 'extend_hold') history.push(entry(who, 'note', str(b.note).trim().slice(0, 1000)))
    for (const [k, col, max] of [['contactNote', 'contact_note', 1000], ['shippingCarrier', 'shipping_carrier', 60], ['tracking', 'tracking', 120], ['storageLocation', 'storage_location', 200], ['description', 'description', 2000], ['foundWhere', 'found_where', 200], ['foundBy', 'found_by', 120], ['notes', 'notes', 4000], ['item', 'item', 160]] as [string, string, number][]) {
      if (b[k] !== undefined) upd[col] = str(b[k]).trim().slice(0, max) || null
    }
    if (b.category !== undefined && (CATEGORIES as readonly string[]).includes(str(b.category))) upd.category = str(b.category)
    // The unit can be corrected (a Slack post read against the wrong unit, or none): the name and
    // market follow the listing, so the stay picker can then offer that unit's checkouts.
    if (b.listingId !== undefined) {
      const lid = str(b.listingId).trim()
      if (lid && lid !== str(cur.listing_id)) {
        const li = (await listingMap(db))[lid]
        if (!li) return NextResponse.json({ ok: false, error: 'That unit is not in the listing list.' }, { status: 400 })
        upd.listing_id = lid; upd.unit = li.name; upd.market = li.market
        history.push(entry(who, 'unit', str(cur.unit) + ' → ' + li.name))
      }
    }
    if (b.shippingCost !== undefined) {
      const raw = str(b.shippingCost).trim()
      // "18,50" used to be read as 1850: a comma before one or two closing digits is a decimal point.
      const c = raw ? num(raw.replace(/,(\d{1,2})$/, '.$1')) : null
      if (raw && (c == null || c < 0 || c > 2000)) return NextResponse.json({ ok: false, error: 'That shipping cost does not look right — type it like 18.50.' }, { status: 400 })
      if (cur.shipping_paid && c !== (cur.shipping_cost == null ? null : Number(cur.shipping_cost))) return NextResponse.json({ ok: false, error: 'The guest already paid — the shipping cost is locked. Add a note if the postage came out different.' }, { status: 400 })
      upd.shipping_cost = c
    }
    if (b.shipTo !== undefined && !canContact(gate.access)) return NextResponse.json({ ok: false, error: 'The ship-to address is for the guest team.' }, { status: 403 })
    if (b.shipTo !== undefined) upd.ship_to = str(b.shipTo).trim().slice(0, 500) || null
    // THE SHIPPING ESTIMATE (Jon, 2026-12-16: "estimated cost with 20% markup for our time"). Worked out here again
    // from the ship-to ZIP, the package and the markup setting — the page's numbers are never taken as they are.
    // Kept on the item (ship_estimate, migration 246) and always as a history line, so it survives without the
    // column. useAsCost puts the total in the shipping cost the guest is asked for (locked once paid).
    let estimateCol = false
    if (b.shipEstimate && typeof b.shipEstimate === 'object') {
      const cfg = await getSetting<any>(MARKUP_SETTING_KEY, null)
      const pkg = (PACKAGES.find(x => x.key === str(b.shipEstimate.pkg)) || PACKAGES[1]).key as PackageKey
      const lbsIn = Number(b.shipEstimate.lbs)
      const pkLive = PACKAGES.find(x => x.key === pkg) || PACKAGES[1]
      const lbsLive = Number.isFinite(lbsIn) && lbsIn > 0 ? lbsIn : pkLive.lbs
      const mk = cfg && cfg.markupPct != null ? cleanMarkup(cfg.markupPct) : DEFAULT_MARKUP_PCT
      // A live carrier quote wins when it is switched on; if it is on and fails, say so (no silent fallback to the table).
      const live = (await liveQuoteOn()) ? await liveQuote({ from: fromAddr(cfg, cur.market), to: toAddr(upd.ship_to !== undefined ? upd.ship_to : cur.ship_to), lbs: lbsLive, dims: pkLive.dims, markupPct: mk }) : null
      if (live && !live.ok) return NextResponse.json({ ok: false, error: live.reason }, { status: 400 })
      if (live && live.ok) {
        upd.ship_estimate = { ...live, pkg, lbs: lbsLive, source: 'live carrier quote (Shippo)', at: new Date().toISOString(), by: who }
        estimateCol = true
        history.push(entry(who, 'shipping estimate', quoteHistoryLine(live, pkLive.label.toLowerCase(), lbsLive)))
        if (b.shipEstimate.useAsCost === true) {
          if (cur.shipping_paid) return NextResponse.json({ ok: false, error: 'The guest already paid — the shipping cost is locked.' }, { status: 400 })
          upd.shipping_cost = live.total
        }
      } else {
      const est = estimateShipping({ zip: zipFromShipTo(upd.ship_to !== undefined ? upd.ship_to : cur.ship_to), country: str(b.shipEstimate.country), pkg, lbs: Number.isFinite(lbsIn) && lbsIn > 0 ? lbsIn : null, markupPct: cfg && cfg.markupPct != null ? cleanMarkup(cfg.markupPct) : DEFAULT_MARKUP_PCT })
      if (!est.ok) return NextResponse.json({ ok: false, error: est.reason }, { status: 400 })
      upd.ship_estimate = { ...est, at: new Date().toISOString(), by: who }
      estimateCol = true
      const pk = PACKAGES.find(x => x.key === est.pkg)
      history.push(entry(who, 'shipping estimate', '$' + est.postage.toFixed(2) + ' postage (' + (pk ? pk.label.toLowerCase() : est.pkg) + ', ' + est.lbs + ' lb, zone ' + est.zone + ') + ' + est.markupPct + '% for our time $' + est.markup.toFixed(2) + ' = $' + est.total.toFixed(2) + ' — built-in estimate'))
      if (b.shipEstimate.useAsCost === true) {
        if (cur.shipping_paid) return NextResponse.json({ ok: false, error: 'The guest already paid — the shipping cost is locked.' }, { status: 400 })
        upd.shipping_cost = est.total
      }
      }
    }

    // ── PAID SHIPPING (lib/lost-found-pay). Ask → paid → Breezeway task. ──
    let after: 'push' | 'recreate' | null = null
    // IN OUR HANDS (Jon 2026-12-17: "the team needs to confirm they have it in possession before we have the guest
    // pay for it"). A person says so; the line lives in the history (lib/lost-found-rules inHandAt), no column.
    if (b.action === 'in_hand') {
      const where = str(b.where).trim().slice(0, 200)
      if (where) upd.storage_location = where
      history.push(entry(who, 'in hand', where || str(cur.storage_location) || ''))
    }
    if (b.action === 'not_in_hand') {
      if (!inHandAt(cur)) return NextResponse.json({ ok: false, error: 'It was not marked as in our hands.' }, { status: 400 })
      if (cur.shipping_paid) return NextResponse.json({ ok: false, error: 'The guest already paid — add a note and call the guest instead.' }, { status: 400 })
      history.push(entry(who, 'not in hand', str(b.note).trim().slice(0, 300) || 'Not found in the office'))
    }
    if (b.action === 'request_pay' || b.action === 'paid') {
      const no = payBlockedReason(cur)
      if (no) return NextResponse.json({ ok: false, error: no }, { status: 400 })
    }
    if (b.action === 'request_pay') {
      const amount = num(b.amount ?? cur.shipping_cost)
      if (!amount || amount <= 0) return NextResponse.json({ ok: false, error: 'Type the shipping cost first.' }, { status: 400 })
      if (!cur.reservation_id) return NextResponse.json({ ok: false, error: 'Attach the stay first — the guest is asked on their booking.' }, { status: 400 })
      if (cur.shipping_paid) return NextResponse.json({ ok: false, error: 'This one is already paid — nothing more to ask the guest for.' }, { status: 400 })
      upd.shipping_cost = amount
      const via = str(b.via) || 'guesty message'
      // NEVER BILL THE SAME SHIPPING TWICE (2026-11-09 audit): "ask again" used to add a second
      // "Lost & found shipping" line to the folio every time. One line per item; a reminder only
      // re-sends the message.
      const onFolio = Array.isArray(cur.folio_item_ids) && cur.folio_item_ids.length > 0
      if (b.folio === true && onFolio) {
        history.push(entry(who, 'note', 'Asked again — the shipping line is already on the Guesty folio, not added a second time'))
      } else if (b.folio === true) {
        const f = await billOnFolio(cur, amount)
        if (!f.ok) return NextResponse.json({ ok: false, error: 'Could not add it to the Guesty folio: ' + (f.error || 'unknown') }, { status: 502 })
        upd.folio_item_ids = [...(Array.isArray(cur.folio_item_ids) ? cur.folio_item_ids : []), ...f.ids]
        history.push(entry(who, 'billed', 'Lost & found shipping $' + amount.toFixed(2) + ' added to the Guesty folio'))
      }
      upd.pay_requested_at = new Date().toISOString(); upd.pay_requested_via = via
      if (cur.status === 'held' || cur.status === 'contacted') upd.status = 'claimed'
      if (!cur.contacted_at) upd.contacted_at = new Date().toISOString()
      history.push(entry(who, 'payment requested', '$' + amount.toFixed(2) + ' via ' + via))
    }
    if (b.action === 'paid') {
      if (cur.shipping_paid) return NextResponse.json({ ok: true, item: maskItem(cur, canContact(gate.access)) })
      if (cur.shipping_cost == null || Number(cur.shipping_cost) <= 0) return NextResponse.json({ ok: false, error: 'Type the shipping cost first — the delivery task tells the team what the guest was charged.' }, { status: 400 })
      upd.shipping_paid = true; upd.paid_at = new Date().toISOString(); upd.paid_by = who; upd.paid_via = str(b.via).slice(0, 60) || 'not recorded'
      if (cur.status === 'held' || cur.status === 'contacted') upd.status = 'claimed'
      history.push(entry(who, 'paid', (cur.shipping_cost != null ? '$' + Number(cur.shipping_cost).toFixed(2) + ' ' : '') + 'via ' + upd.paid_via))
      after = 'push'
    }
    // THE SHIP TASK GOES OUT ONLY AFTER THE GUEST PAYS. "push_task" (the Retry button) used to create
    // the Breezeway task for any item, paid or not; and a bare shippingPaid:true marked an item paid
    // with no date, no payer and no task. Both closed (2026-11-09 audit): paid is only ever the
    // "paid" action above, and the task is only pushed for a paid item.
    if (b.action === 'push_task') {
      if (!cur.shipping_paid) return NextResponse.json({ ok: false, error: 'The delivery task goes out once the guest has paid — mark it paid first.' }, { status: 400 })
      after = 'push'
    }
    // A DELIVERY TASK CANCELLED IN BREEZEWAY CAN BE MADE AGAIN (2026-11-10). Only for a paid item, and
    // only when the mirror really shows the old task cancelled or deleted — an open task is moved to the
    // next Tuesday, never duplicated (Jon, 2026-11-05).
    if (b.action === 'recreate_task') {
      if (!cur.shipping_paid) return NextResponse.json({ ok: false, error: 'The delivery task goes out once the guest has paid — mark it paid first.' }, { status: 400 })
      if (cur.sent_at) return NextResponse.json({ ok: false, error: 'This one already shipped — no new task needed.' }, { status: 400 })
      if (cur.breezeway_task_id) {
        const { data: old } = await db.from('breezeway_tasks_sync').select('id,status').eq('id', str(cur.breezeway_task_id)).maybeSingle()
        if (!old || !/cancel|delet/i.test(str((old as any).status))) return NextResponse.json({ ok: false, error: 'The delivery task #' + str(cur.breezeway_task_id) + ' is not cancelled in Breezeway — it is moved to the next Tuesday instead of being made twice.' }, { status: 409 })
        history.push(entry(who, 'breezeway task', 'Delivery task #' + str(cur.breezeway_task_id) + ' was cancelled in Breezeway — a new one was asked for'))
      }
      after = 'recreate'
    }
    // "Tracking sent": the person sent (or says they sent) the tracking number to the guest. Kept in the
    // history — there is no column for it — and read back by lib/lost-found-rules trackingSentAt().
    if (b.action === 'tracking_sent') {
      if (!str(cur.tracking).trim()) return NextResponse.json({ ok: false, error: 'Add the tracking number first.' }, { status: 400 })
      history.push(entry(who, 'tracking sent', str(cur.tracking).trim() + (cur.shipping_carrier ? ' (' + str(cur.shipping_carrier) + ')' : '') + ' — ' + (str(b.via).slice(0, 60) || 'by hand')))
    }
    // "Keep holding": a person restarts the 30-day hold (lib/lost-found-rules holdStart()).
    if (b.action === 'extend_hold') history.push(entry(who, 'hold extended', str(b.note).trim().slice(0, 300) || 'Kept for another ' + HOLD_DAYS + ' days'))
    if (Array.isArray(b.addReceipts)) {
      const add = b.addReceipts.filter((x: any) => typeof x === 'string')
      upd.receipts = [...(Array.isArray(cur.receipts) ? cur.receipts : []), ...add].slice(0, 12)
      if (add.length) history.push(entry(who, 'receipt', add.length + ' receipt' + (add.length === 1 ? '' : 's') + ' attached'))
    }
    if (Array.isArray(b.addPhotos)) upd.photos = [...(Array.isArray(cur.photos) ? cur.photos : []), ...b.addPhotos.filter((x: any) => typeof x === 'string')].slice(0, 12)
    if (Object.keys(upd).length === 0 && history.length === (Array.isArray(cur.history) ? cur.history.length : 0) && !after) return NextResponse.json({ ok: true, item: maskItem(cur, canContact(gate.access)) })
    upd.history = history.slice(-60); upd.updated_at = new Date().toISOString()
    // Two presses of "Paid" at once (a double tap, two people) used to make two Breezeway tasks: the
    // paid update now only lands on a row that is still unpaid, and the loser just gets the item back.
    let uq = db.from('lost_found_items').update(upd).eq('id', id)
    if (b.action === 'paid') uq = uq.eq('shipping_paid', false)
    let { data, error } = await uq.select('*').maybeSingle()
    // Migration 246 not run yet: the estimate stays in the history line, everything else saves.
    if (error && estimateCol && /ship_estimate/i.test(error.message)) {
      delete upd.ship_estimate
      const again = await db.from('lost_found_items').update(upd).eq('id', id).select('*').maybeSingle()
      data = again.data; error = again.error
    }
    if (error) return NextResponse.json({ ok: false, error: /column|schema cache/i.test(error.message) ? 'Lost & Found needs migration 173_lost_found_payment.sql run in Supabase first.' : error.message }, { status: 500 })
    if (!data) {
      const { data: now } = await db.from('lost_found_items').select('*').eq('id', id).maybeSingle()
      if (!now) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
      return NextResponse.json({ ok: true, item: maskItem(now, canContact(gate.access)) })
    }
    // Paid → the Breezeway task that ships it. The payment is saved either way; a failed push is
    // written on the item and the page offers a retry.
    if (after === 'push' || after === 'recreate') {
      // Recreate: pushShipTask never makes a second task while the item still names one, so the
      // cancelled task's id is put aside for this call (and kept on the item if the new one fails).
      const t = await pushShipTask(after === 'recreate' ? { ...data, breezeway_task_id: null } : data)
      const h2 = [...(Array.isArray(data.history) ? data.history : []), t.ok ? entry('Lighthouse', 'breezeway task', 'Lost & Found Delivery #' + t.taskId + ' created in Breezeway for Tuesday ' + ((t as any).date || '') + ((t as any).assignedTo?.length ? ' — assigned to ' + (t as any).assignedTo.join(', ') : ' — unassigned (nobody matched in Breezeway)')) : entry('Lighthouse', 'breezeway task failed', t.error || '')].slice(-60)
      // The Slack note for the team (Jon 2026-12-17: "with a Slack message"): once, on the paid press, only when the
      // task really went out. Queued through agent_ops slack_post (the Eve bot); a failed queue never fails the payment.
      if (after === 'push' && t.ok) {
        const n = await paidSlackNote({ ...data, breezeway_task_id: t.taskId }, { date: (t as any).date || '', assignedTo: (t as any).assignedTo || [] }).catch(() => ({ queued: false, why: 'error' }))
        h2.push(entry('Lighthouse', 'slack note', n.queued ? 'Delivery note queued for the team in Slack' : 'No Slack note: ' + n.why))
      }
      const { data: d2 } = await db.from('lost_found_items').update({ breezeway_task_id: t.ok ? t.taskId : data.breezeway_task_id, breezeway_error: t.ok ? null : (t.error || 'failed'), history: h2.slice(-60), updated_at: new Date().toISOString() }).eq('id', id).select('*').single()
      return NextResponse.json({ ok: true, item: maskItem(d2 || data, canContact(gate.access)), task: t })
    }
    return NextResponse.json({ ok: true, item: maskItem(data, canContact(gate.access)) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// PUT { markupPct } — the markup for our time on the shipping estimate (a setting, 20% unless changed).
export async function PUT(req: NextRequest) {
  const gate = await requireLevel('lost-found', 'full')
  if (!gate.ok) return gate.res
  const b = await req.json().catch(() => ({} as any))
  // PUT { shippoKey } — the team saves the Shippo live token here (write-only; never sent back, never logged).
  if (typeof b?.shippoKey === 'string') {
    const k = b.shippoKey.trim()
    const bad = shippoKeyProblem(k)
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400 })
    const w = await setSetting(SHIPPO_KEY_SETTING, { key: k, set_at: new Date().toISOString(), set_by: gate.access.email }, gate.access.email)
    if (!w.ok) return NextResponse.json({ ok: false, error: 'Could not save the key' }, { status: 500 })
    return NextResponse.json({ ok: true, live: true })
  }
  const cur = (await getSetting<any>(MARKUP_SETTING_KEY, null)) || {}
  const next: any = { ...cur }
  if (b?.markupPct !== undefined) {
    const n = Number(b.markupPct)
    if (!Number.isFinite(n) || n < 0 || n > 200) return NextResponse.json({ ok: false, error: 'The markup should be a percent between 0 and 200.' }, { status: 400 })
    next.markupPct = cleanMarkup(n)
  }
  // The office address we ship from (for the live carrier quote). Full level only, like the markup.
  // PUT { from: { market, street, city, state, zip, ... } } overrides one market's hub; street '' goes back to the hub.
  if (b?.from && typeof b.from === 'object' && ['Miami', 'Broward', 'North', 'Palm Beach'].includes(str(b.from.market))) {
    const f = b.from
    const map = cur.from && typeof cur.from === 'object' && !Array.isArray(cur.from) ? { ...cur.from } : {}
    if (str(f.street)) map[str(f.market)] = { name: str(f.name).slice(0, 80) || 'Stay Hospitality', street: str(f.street).slice(0, 120), unit: str(f.unit).slice(0, 40), city: str(f.city).slice(0, 60), state: str(f.state).slice(0, 40), zip: str(f.zip).slice(0, 12), country: str(f.country).slice(0, 40) || 'US' }
    else delete map[str(f.market)]
    next.from = map
  }
  const w = await setSetting(MARKUP_SETTING_KEY, next, gate.access.email)
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error || 'Could not save' }, { status: 500 })
  return NextResponse.json({ ok: true, markupPct: next.markupPct != null ? cleanMarkup(next.markupPct) : DEFAULT_MARKUP_PCT, from: { Miami: fromAddr(next, 'Miami'), Broward: fromAddr(next, 'Broward'), North: fromAddr(next, 'North'), 'Palm Beach': fromAddr(next, 'Palm Beach') } })
}

// DELETE { ids: string[] } — gone for good (Jon, 2026-11-05: "have delete options"). Photos are
// removed from storage; a Slack-read row's post is remembered so the reader never re-adds it.
export async function DELETE(req: NextRequest) {
  // Delete is for full only (Vic 12-17): everyone else closes an item (Discarded / Not lost & found), which keeps the history.
  const gate = await requireLevel('lost-found', 'full')
  if (!gate.ok) return gate.res
  const who = gate.access.email || 'unknown'
  try {
    const b = await req.json().catch(() => ({} as any))
    const ids: string[] = (Array.isArray(b.ids) ? b.ids : [b.id]).map(str).filter(Boolean).slice(0, 200)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'Nothing picked' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: rows } = await db.from('lost_found_items').select('id,item,slack_ts,photos,receipts,shipping_paid,breezeway_task_id,folio_item_ids').in('id', ids)
    // MONEY AND TASKS ARE NEVER DELETED AWAY (2026-11-09 audit): an item the guest paid for, one with
    // a line on the Guesty folio, or one with a Breezeway delivery task is the only record tying those
    // together. Close it (Returned / Not lost & found) instead.
    const locked = ((rows || []) as any[]).filter(r => r.shipping_paid || r.breezeway_task_id || (Array.isArray(r.folio_item_ids) && r.folio_item_ids.length > 0))
    if (locked.length) return NextResponse.json({ ok: false, error: (locked.length === 1 ? '"' + str(locked[0].item).slice(0, 60) + '" has' : locked.length + ' of these have') + ' a payment, a folio line or a delivery task — it cannot be deleted. Close it instead; nothing was deleted.' }, { status: 409 })
    const ts = (rows || []).map((r: any) => str(r.slack_ts)).filter(Boolean)
    await ignoreSlackTs(ts, who)
    const paths = (rows || []).flatMap((r: any) => [...(Array.isArray(r.photos) ? r.photos : []), ...(Array.isArray(r.receipts) ? r.receipts : [])]).filter((x: any) => typeof x === 'string' && !/^https?:/.test(x))
    if (paths.length) { try { await db.storage.from('lost-found-files').remove(paths) } catch { /* storage is best effort */ } }
    const { error } = await db.from('lost_found_items').delete().in('id', ids)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, deleted: ids.length })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
