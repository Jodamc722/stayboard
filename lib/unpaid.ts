// UNPAID BALANCES (Jon, 2026-10-01). Every live reservation in a date window whose folio still
// shows money owed, ordered by how soon it bites: a guest already in the unit, then today's
// arrivals, then the next seven days, then the rest of the range. Paid / not paid is Guesty's
// folio (money.isFullyPaid, balanceDue); what we did about it is ours (unpaid_tracking).
//
// WHAT COUNTS AS UNPAID (Jon, 2026-10-01: "unpaid is only for reservations for direct, VRBO and
// Google — any other channels are and will be paid"). balanceDue > $1 on a confirmed / reserved /
// checked-in stay booked DIRECT (website, manual, booking engine), on VRBO or on Google. Airbnb,
// Booking.com, Expedia and the rest collect the guest's money themselves and are never listed.
// Owner and friends-&-family stays are skipped (nothing to collect).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { isOwnerOrFriendsFamily } from './owner-audit'
import { isLiveStay } from './stay-status'

const TZ = 'America/New_York'
export const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
export const shiftDay = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00'); d.setDate(d.getDate() + n); return ymdET(d) }
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

export type UnpaidStatus = 'open' | 'contacted' | 'promised' | 'disputed' | 'waived'
export const UNPAID_STATUSES: UnpaidStatus[] = ['open', 'contacted', 'promised', 'disputed', 'waived']
export type UnpaidNote = { at: string; by: string; text: string }
export type UnpaidRow = {
  id: string; unit: string; listingId: string | null; building: string
  guest: string; phone: string | null; email: string | null
  checkIn: string; checkOut: string; nights: number; status: string
  source: string; channelPays: boolean
  total: number; paid: number; balance: number; currency: string
  daysUntil: number                      // negative = in house (arrived), 0 = today
  bucket: 'in_house' | 'today' | 'week' | 'later'
  guestyUrl: string
  tracking: { status: UnpaidStatus; notes: UnpaidNote[]; updatedAt: string | null; updatedBy: string | null }
  /** THE 48-HOUR RULE (Jon, 2026-10-21: "guests have 48 hours to pay, assuming it's more than 3 days
   *  away"). Booked more than 3 days before arrival: payment is due 48h after booking — until then the
   *  row is in grace, not overdue. Booked within 3 days of arrival: due at once. */
  bookedAt: string | null
  payBy: string | null
  inGrace: boolean
  /** Guesty's payment schedule on the booking (lib/unpaid-watch reads it: a balance whose next payment is still ahead is on schedule). */
  payments?: { status: string; amount: number; dueAt: string | null; paidAt: string | null; hold?: boolean }[]
  /** What the guest thread shows (Jon, 2026-10-21: "it should read threads to see if we followed up"). */
  thread?: { askedAt: string | null; askedBy: string | null; automated: boolean; snippet: string | null; guestRepliedAt: string | null; guestSnippet: string | null } | null
}
export type UnpaidReport = {
  from: string; to: string; today: string
  rows: UnpaidRow[]
  summary: { count: number; inGrace: number; balance: number; inHouse: number; today: number; week: number; later: number; channelPays: number; chased: number }
}

// The channels WE collect for. Everything else is paid by the channel and never listed.
export const WE_COLLECT = /^(manual|direct|website|be-?api|booking[_ -]?engine|guesty|vrbo|homeaway|google)/i
export const weCollect = (source: string) => WE_COLLECT.test(str(source).trim()) || /vrbo|homeaway|google/i.test(source)
const channelPaysFor = (source: string, _raw: any): boolean => !weCollect(source)

export async function loadUnpaid(opts: { from?: string; to?: string } = {}): Promise<UnpaidReport> {
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const from = /^\d{4}-\d{2}-\d{2}$/.test(str(opts.from)) ? str(opts.from) : today
  // LOOK AHEAD 30 DAYS (Jon, 2026-10-21: "unpaid should look ahead"). Chasing a balance a month out
  // is today's work too; the buckets keep the near ones on top.
  const to = /^\d{4}-\d{2}-\d{2}$/.test(str(opts.to)) ? str(opts.to) : shiftDay(today, 30)
  // Stays touching the window: arriving inside it, or already in house during it.
  const { data: res } = await db.from('guesty_reservations')
    // Sub-fields only (2026-10-01, load time): the full raw blob for 3,000 stays was ~1.5s of the read.
    .select('id, listing_id, listing_name, guest_name, guest_email, guest_phone, check_in, check_out, nights, status, source, confirmation_code, created_at, money_total, money_paid, money_balance, money_currency, custom_fields, money:raw->money, tags:raw->tags')
    .lte('check_in', to).gte('check_out', from)
    // Only the channels we collect for (WE_COLLECT, as a database filter): a few dozen rows, not every stay.
    .or('source.ilike.manual%,source.ilike.direct%,source.ilike.website%,source.ilike.be-api%,source.ilike.beapi%,source.ilike.booking_engine%,source.ilike.booking-engine%,source.ilike.booking engine%,source.ilike.guesty%,source.ilike.%vrbo%,source.ilike.%homeaway%,source.ilike.%google%')
    .limit(3000)
  const rows0 = (res || []) as any[]
  const lids = Array.from(new Set(rows0.map(r => str(r.listing_id)).filter(Boolean)))
  const names: Record<string, { name: string; building: string }> = {}
  for (let i = 0; i < lids.length; i += 200) {
    const { data: ls } = await db.from('guesty_listings').select('id, nickname, title, building').in('id', lids.slice(i, i + 200))
    for (const l of ls || []) names[str(l.id)] = { name: str(l.nickname || l.title || l.id), building: str(l.building) }
  }
  const ids = rows0.map(r => str(r.id))
  const tracking: Record<string, any> = {}
  for (let i = 0; i < ids.length; i += 200) {
    const { data: tr } = await db.from('unpaid_tracking').select('*').in('reservation_id', ids.slice(i, i + 200))
    for (const t of tr || []) tracking[str(t.reservation_id)] = t
  }

  const out: UnpaidRow[] = []
  for (const r of rows0) {
    if (!isLiveStay(r.status)) continue
    if (!weCollect(str(r.source))) continue
    const m: any = r.money && typeof r.money === 'object' ? r.money : {}
    const raw: any = { money: m, tags: r.tags }
    const tagBlob = JSON.stringify(r.tags || '') + ' ' + JSON.stringify(r.custom_fields || '')
    if (isOwnerOrFriendsFamily(str(r.source), tagBlob, str(r.guest_name))) continue
    const balance = typeof m.balanceDue === 'number' ? m.balanceDue : num(r.money_balance)
    const fullyPaid = m.isFullyPaid === true
    if (fullyPaid || balance <= 1) continue
    const total = num(m.hostPayout ?? m.totalPrice ?? m.fareAccommodation) || num(r.money_total)
    const paid = typeof m.totalPaid === 'number' ? m.totalPaid : num(r.money_paid)
    const ci = str(r.check_in).slice(0, 10), co = str(r.check_out).slice(0, 10)
    const daysUntil = Math.round((Date.parse(ci + 'T12:00:00') - Date.parse(today + 'T12:00:00')) / 86400000)
    // Arrived before today = in the unit, including a guest checking out today (collect before they go).
    const inHouse = ci < today && co >= today
    const bucket: UnpaidRow['bucket'] = inHouse ? 'in_house' : daysUntil <= 0 ? 'today' : daysUntil <= 7 ? 'week' : 'later'
    const t = tracking[str(r.id)]
    const li = names[str(r.listing_id)]
    const bookedAt = r.created_at ? new Date(str(r.created_at)).toISOString() : null
    const bookedDaysAhead = bookedAt ? Math.round((Date.parse(ci + 'T16:00:00') - Date.parse(bookedAt)) / 86400000) : null
    const payBy = bookedAt ? (bookedDaysAhead != null && bookedDaysAhead > 3 ? new Date(Date.parse(bookedAt) + 48 * 3600_000).toISOString() : bookedAt) : null
    const inGrace = !!payBy && Date.now() < Date.parse(payBy) && daysUntil > 0
    out.push({
      id: str(r.id), unit: li?.name || str(r.listing_name) || 'Unit', listingId: r.listing_id ? str(r.listing_id) : null, building: li?.building || '',
      guest: str(r.guest_name) || 'Guest', phone: r.guest_phone ? str(r.guest_phone) : null, email: r.guest_email ? str(r.guest_email) : null,
      checkIn: ci, checkOut: co, nights: num(r.nights), status: str(r.status),
      source: str(r.source), channelPays: channelPaysFor(str(r.source), raw),
      total: Math.round(total * 100) / 100, paid: Math.round(paid * 100) / 100, balance: Math.round(balance * 100) / 100, currency: str(r.money_currency) || 'USD',
      daysUntil, bucket, bookedAt, payBy, inGrace,
      payments: (Array.isArray(m.payments) ? m.payments : []).slice(0, 24).map((p: any) => ({ status: str(p?.status), amount: num(p?.amount), dueAt: p?.shouldBePaidAt ? str(p.shouldBePaidAt) : null, paidAt: p?.paidAt ? str(p.paidAt) : null, hold: p?.isAuthorizationHold === true || p?.isSecurityDeposit === true })),
      guestyUrl: `https://app.guesty.com/reservations/${encodeURIComponent(str(r.id))}`,
      tracking: { status: (UNPAID_STATUSES as string[]).includes(str(t?.status)) ? t.status : 'open', notes: Array.isArray(t?.notes) ? t.notes : [], updatedAt: t?.updated_at ? str(t.updated_at) : null, updatedBy: t?.updated_by ? str(t.updated_by) : null },
    })
  }
  // ── DID WE ASK IN THE THREAD? ────────────────────────────────────────────────────────────────
  // Until 2026-10-21 "contacted" only meant someone pressed a button here, so a balance chased in the
  // Guesty inbox (by a person or by an automated payment reminder) still read "not contacted". Now
  // the thread is read: our latest message about the money, and whether the guest answered after it.
  // A row nobody marked is shown as contacted when the thread proves it — the note says so.
  try { await readThreads(out) } catch { /* the board still stands on the manual tracking */ }

  const ORDER: Record<UnpaidRow['bucket'], number> = { in_house: 0, today: 1, week: 2, later: 3 }
  out.sort((a, b) => ORDER[a.bucket] - ORDER[b.bucket] || a.checkIn.localeCompare(b.checkIn) || b.balance - a.balance)
  const sum = (f: (r: UnpaidRow) => boolean) => out.filter(f).length
  return {
    from, to, today, rows: out,
    summary: {
      count: out.length, balance: Math.round(out.reduce((a, r) => a + r.balance, 0)), inGrace: out.filter(r => r.inGrace).length,
      inHouse: sum(r => r.bucket === 'in_house'), today: sum(r => r.bucket === 'today'), week: sum(r => r.bucket === 'week'), later: sum(r => r.bucket === 'later'),
      channelPays: sum(r => r.channelPays), chased: sum(r => r.tracking.status !== 'open'),
    },
  }
}

// Asking for money we are owed — not a confirmation that mentions "payment", not house rules that
// mention a deposit. Matched against the plain text (HTML emails stripped first).
const PAY_RE = /\b(balance (due|remaining|of|is)|remaining balance|outstanding( balance)?|amount due|(complete|make|finish|process) (the |your )?payment|payment (link|is (still )?(due|pending|outstanding)|failed|was declined|did not go through|reminder)|(card|payment) (was )?declined|update (your|the) (card|payment)|pay (the|your) (balance|remaining)|still (owe|owed|unpaid|pending)|unpaid|saldo pendiente|pago pendiente)\b/i
const plain = (t: any) => str(t).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

async function readThreads(rows: UnpaidRow[]): Promise<void> {
  if (!rows.length) return
  const db = supabaseAdmin()
  const ids = rows.map(r => r.id)
  const { data: convs } = await db.from('guesty_conversations').select('id,reservation_id').in('reservation_id', ids).limit(400)
  const convOf: Record<string, string[]> = {}
  for (const c of ((convs || []) as any[])) (convOf[str(c.reservation_id)] = convOf[str(c.reservation_id)] || []).push(str(c.id))
  const convIds = Object.values(convOf).flat()
  if (!convIds.length) return
  const since = new Date(Date.now() - 45 * 86400_000).toISOString()
  const { data: msgs } = await db.from('guesty_messages').select('conversation_id,sender,sender_name,body,sent_at,is_automated')
    .in('conversation_id', convIds).gte('sent_at', since).order('sent_at', { ascending: true }).limit(4000)
  const byConv: Record<string, any[]> = {}
  for (const m of ((msgs || []) as any[])) (byConv[str(m.conversation_id)] = byConv[str(m.conversation_id)] || []).push(m)
  const clip = (t: string) => plain(t).slice(0, 140)
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' })
  for (const r of rows) {
    const ms = (convOf[r.id] || []).flatMap(id => byConv[id] || []).sort((a, b) => str(a.sent_at).localeCompare(str(b.sent_at)))
    const asks = ms.filter(m => m.sender === 'host' && PAY_RE.test(plain(m.body)))
    const ask = asks[asks.length - 1] || null
    const reply = ask ? ms.find(m => m.sender === 'guest' && str(m.sent_at) > str(ask.sent_at)) || null : null
    r.thread = ask ? {
      askedAt: str(ask.sent_at), askedBy: ask.is_automated === false ? (str(ask.sender_name) || 'us') : 'automated message', automated: ask.is_automated !== false,
      snippet: clip(ask.body), guestRepliedAt: reply ? str(reply.sent_at) : null, guestSnippet: reply ? clip(reply.body) : null,
    } : null
    // A PERSON asking flips the row to contacted. An automated template (welcome, policy text) that
    // merely mentions a deposit is shown as a note but does not count as a follow-up.
    if (ask) {
      const note = { at: str(ask.sent_at), by: r.thread!.askedBy || 'thread', text: `${ask.is_automated === false ? 'Asked in the guest thread' : 'Automated message in the thread'} ${day(str(ask.sent_at))}: "${r.thread!.snippet}"${reply ? ` — guest replied ${day(str(reply.sent_at))}: "${r.thread!.guestSnippet}"` : ' — no reply yet'}` }
      r.tracking = { ...r.tracking, notes: [...r.tracking.notes, note] }
    }
    if (ask && ask.is_automated === false && r.tracking.status === 'open') {
      r.tracking = {
        ...r.tracking, status: 'contacted',
      }
    }
  }
}

/** The checklist number: unpaid stays in house, arriving today or in the next 7 days, that the guest (not a channel) owes. */
export async function countUnpaidDue(): Promise<number | null> {
  try { const rep = await loadUnpaid(); return rep.rows.filter(r => r.bucket !== 'later' && !r.inGrace && r.tracking.status !== 'waived').length } catch { return null }
}

export async function updateTracking(reservationId: string, by: string, patch: { status?: UnpaidStatus; note?: string }): Promise<{ ok: boolean; error?: string; tracking?: any }> {
  const db = supabaseAdmin()
  const { data: cur } = await db.from('unpaid_tracking').select('*').eq('reservation_id', reservationId).maybeSingle()
  const notes: UnpaidNote[] = Array.isArray(cur?.notes) ? cur!.notes : []
  const text = str(patch.note).trim().slice(0, 600)
  if (text) notes.push({ at: new Date().toISOString(), by, text })
  const status: UnpaidStatus = patch.status && (UNPAID_STATUSES as string[]).includes(patch.status) ? patch.status : (cur?.status || 'open')
  if (!text && !patch.status) return { ok: false, error: 'nothing to save' }
  const row = { reservation_id: reservationId, status, notes: notes.slice(-40), updated_at: new Date().toISOString(), updated_by: by }
  const { error } = await db.from('unpaid_tracking').upsert(row, { onConflict: 'reservation_id' })
  if (error) return { ok: false, error: error.message }
  return { ok: true, tracking: { status, notes: row.notes, updatedAt: row.updated_at, updatedBy: by } }
}
