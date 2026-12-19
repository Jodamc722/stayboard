// THE INBOX, COMPUTED ONCE (Jon, 2026-10-06: "revamp our inbox to be more live and more real raw
// data"). This was the body of app/messages/page.tsx; it moved here so the page's first render and
// /api/messages/live — which the open inbox polls — produce the identical list, waiting set and
// header numbers. Two copies of "who is waiting on us" would drift; one cannot.
import 'server-only'
import { createHash } from 'crypto'
import { plainText, isMachineName } from '@/lib/message-text'
import { pageRows } from '@/lib/db-page'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { listPhoneThreads, type PhoneThreadSummary } from '@/lib/phone-threads'
import { talkrouteConfigured } from '@/lib/talkroute'
import { awaitingSet, median, SLA_RULE_TEXT, AWAITING_HORIZON_H, freshenResponseStats } from '@/lib/response-times'
import type { InboxItem, WaitInfo, LastInfo, StayInfo } from '@/components/MessagesInbox'
import { cleanGuestName } from '@/lib/guest-name'
import { readInboxState } from '@/lib/inbox-state'
import { effectiveState, markTime, type InboxStateMap } from '@/lib/inbox-queue'
import { priorityByReservation, priorityFromCache } from '@/lib/booking-priority'

const HOUR_MS = 60 * 60 * 1000
const CONVO_COLS = 'id, reservation_id, listing_id, guest_name, channel, last_message_at, last_message_preview, unread_count'
/** Below this many threads a median or a percentage is an anecdote, not a number. */
const MIN_SAMPLE = 5
/** A row shows one clamped line of the newest message; 160 characters fills it on the widest list and still feeds the search box. */
const PREVIEW_CHARS = 160

type Tone = 'slate' | 'emerald' | 'amber' | 'rose'
export type InboxHeader = {
  reply: { label: string; tone: Tone; title: string }
  within1h: { label: string; tone: Tone; title: string }
  waiting: { label: string; tone: Tone; title: string }
  unread: { label: string; tone: Tone; title: string }
  syncedAt: string | null
  threadsTitle: string
}
export type InboxData = {
  items: InboxItem[]; unitById: Record<string, string>; waiting: Record<string, WaitInfo>; lastResponderById: Record<string, string>
  now: number; header: InboxHeader
  /** What people did to threads — handled, snoozed, whose it is (lib/inbox-queue). Shared by everyone with the inbox open. */
  state: InboxStateMap
}

// THE 30-DAY SPEED SAMPLE IS READ ONCE EVERY FIVE MINUTES, NOT EVERY POLL (inbox audit, 2026-11-09).
// Every open inbox asks for the whole list every 30 seconds, and each ask re-read up to 6,000
// conversation_response rows to redraw two header pills whose value moves by the hour. The list and
// the waiting set stay live; only this sample is held, per server instance.
const SPEED_TTL_MS = 5 * 60_000
let speedCache: { at: number; rows: any[]; truncated: boolean } | null = null
async function speedSample(sb: any, since30: string, now: number): Promise<{ rows: any[]; truncated: boolean }> {
  if (speedCache && now - speedCache.at < SPEED_TTL_MS) return speedCache
  const page = await pageRows<any>((a, b) => sb.from('conversation_response').select('conversation_id,first_ms,human_first_ms')
    .gte('last_guest_at', since30).order('conversation_id', { ascending: true }).range(a, b), 6)
  // A read that came back short is not worth holding on to.
  if (!page.truncated) speedCache = { at: now, rows: page.rows, truncated: false }
  return page
}

// NOT EVERY "GUEST" MESSAGE IS A GUEST (CLEAN-UP, Jon, 2026-11-20: "a badge that never reaches zero is noise").
// Guesty marks who really sent a post in `sentBy`: guest, host, or `channel` — Airbnb's own notices
// ("Your reservation with Justin has been updated", Resolution Center emails). Our copy files every post
// without a host type as the guest's, so on 2026-11-20 seventeen of the twenty threads "waiting on us"
// were Airbnb reporting something already settled, or a reply we had typed in the Airbnb app.
//
// A thread stays waiting when, inside its unanswered run, any of these is still open:
//   · a real guest message with nothing from us after it;
//   · a change request the channel relayed ("alteration … has been requested", a Vrbo cancellation
//     request) with no "updated / canceled / declined / accepted" after it;
//   · a Resolution Center email that says the next move is ours ("You have 64 hours to respond",
//     "Airbnb Support is involved");
//   · a channel notice of a kind not listed here (unknown stays visible).
// It leaves when all that is left is a settled notice. Read once per (thread, guest's newest message):
// the verdict cannot change until that side of the thread moves again.
const realWaitCache = new Map<string, boolean>()
/** The one-line preview of a message and who Guesty says sent it, by message id (per server instance). */
const previewCache = new Map<string, { text: string | null; by: string }>()
const SETTLED = /has been (updated|cancell?ed|declined|accepted)\b/i
const ASKED = /has been requested\b|cancellation request/i
const RESOLUTION = /resolutions? status\s*:/i
const OUR_MOVE = /resolutions? status\s*:\s*you have \d+ \w+ to respond|airbnb support is involved/i
async function dropChannelNotices<T extends { conversation_id: string; last_guest_at: string | null; awaiting_since: string | null }>(sb: any, rows: T[]): Promise<{ rows: T[]; dropped: number }> {
  const keyOf = (r: T) => String(r.conversation_id) + '|' + String(r.last_guest_at || '')
  const ask = rows.filter(r => r.last_guest_at && !realWaitCache.has(keyOf(r)))
  if (ask.length) {
    const sinceOf = (r: T) => { const t = Date.parse(String(r.awaiting_since || r.last_guest_at)); return Number.isFinite(t) ? t - 60_000 : NaN }
    const floor = ask.reduce((m, r) => { const t = sinceOf(r); return Number.isFinite(t) && t < m ? t : m }, Date.now())
    // `plainTextBody` is the channel's own short text of a notice (under 1 KB); a message a guest typed has none.
    const msgs = await inChunks(ask.map(r => String(r.conversation_id)), ids => sb.from('guesty_messages')
      .select('conversation_id,sent_at,sent_by:raw->>sentBy,plain:raw->>plainTextBody').in('conversation_id', ids).eq('sender', 'guest')
      .gte('sent_at', new Date(floor).toISOString()).order('sent_at', { ascending: true }).limit(1000), 40, true).catch(() => [] as any[])
    const by: Record<string, any[]> = {}
    for (const m of msgs) (by[String(m.conversation_id)] = by[String(m.conversation_id)] || []).push(m)
    for (const r of ask) {
      const from = sinceOf(r)
      const run = (by[String(r.conversation_id)] || []).filter(m => !Number.isFinite(from) || Date.parse(String(m.sent_at)) >= from)
      // Nothing read back (a failed or short read): leave the thread waiting and ask again next time.
      if (!run.length) continue
      let guest = false, change = false, resolution = false, unknown = false
      for (const m of run) {
        const who = String(m.sent_by || '').toLowerCase()
        if (who === 'host') { guest = false; continue }                       // our own reply, typed in the channel's app
        if (who !== 'channel' && who !== 'guesty') { guest = true; continue }  // the guest (or a sender Guesty does not name)
        const text = String(m.plain || '').replace(/\s+/g, ' ')
        if (RESOLUTION.test(text)) resolution = OUR_MOVE.test(text)
        else if (SETTLED.test(text)) change = false
        else if (ASKED.test(text)) change = true
        else unknown = true
      }
      realWaitCache.set(keyOf(r), guest || change || resolution || unknown)
      if (realWaitCache.size > 2000) { const first = realWaitCache.keys().next().value; if (first) realWaitCache.delete(first) }
    }
  }
  const kept = rows.filter(r => realWaitCache.get(keyOf(r)) !== false)
  return { rows: kept, dropped: rows.length - kept.length }
}

/**
 * A fingerprint of everything the list draws. The clock and the header pills are left out: they move on
 * their own and always travel. The page sends it down with its first render, so the first poll of an
 * unchanged inbox is one line instead of the whole list again.
 */
export function inboxVersion(data: InboxData): string {
  return createHash('sha1').update(JSON.stringify([data.items, data.unitById, data.waiting, data.lastResponderById, data.state])).digest('hex').slice(0, 16)
}

/**
 * THE BADGE COUNT, WITHOUT THE INBOX (inbox plan, Phase 0, 2026-12-09). The floating inbox asks every two minutes
 * in every open tab, and it used to run the whole loadInbox (newest messages, bookings, listings, previews) to
 * return two numbers. The same two numbers come from four small reads: the waiting set (the same awaitingSet
 * and channel-notice filter the page uses), the marks, the newest 100 threads' unread counts, and phone threads.
 * Same rules as the full count: archived never counts, and a done or snoozed thread does not count as waiting.
 */
export async function inboxCount(): Promise<{ reply: number; unread: number }> {
  const sb = supabaseAdmin(), now = Date.now()
  const [{ data: convos }, waitingAll, phone, state] = await Promise.all([
    sb.from('guesty_conversations').select('id,last_message_at,unread_count').order('last_message_at', { ascending: false }).limit(100),
    awaitingSet({ db: sb, now, includeParked: true }),
    phoneThreads(sb),
    readInboxState(),
  ])
  const real = await dropChannelNotices(sb, waitingAll.rows).catch(() => ({ rows: waitingAll.rows, dropped: 0 }))
  const atOf: Record<string, string> = {}
  for (const c of ((convos || []) as any[])) atOf[String(c.id)] = String(c.last_message_at || '')
  let reply = 0, unread = 0
  for (const r of real.rows) {
    const id = String(r.conversation_id), e = effectiveState(state['g:' + id], markTime(atOf[id] || String(r.last_guest_at || ''), r.last_guest_at), now)
    if (!e.archived && !e.done && !e.snoozed) reply++
  }
  for (const c of ((convos || []) as any[])) {
    if (!((Number(c.unread_count) || 0) > 0)) continue
    const id = String(c.id), w = real.rows.find(r => String(r.conversation_id) === id)
    if (!effectiveState(state['g:' + id], markTime(String(c.last_message_at || ''), w?.last_guest_at), now).archived) unread++
  }
  for (const t of phone.list) {
    const e = effectiveState(state['p:' + t.number], markTime(t.lastAt), now)
    if (e.archived) continue
    if (t.awaiting && !e.done && !e.snoozed) reply++
    if (t.unread) unread++
  }
  return { reply, unread }
}

/**
 * WHO IS WAITING ON US, ROW BY ROW (Today v2, Jon 2026-12-10: "add unanswered message threads"). Today's
 * "Messages waiting" tile and the "still waiting" count in "How we're doing today" both read this, so the two
 * can never disagree (today audit, Jon 2026-12-19: "it needs to be exact"):
 *   · Guesty threads: awaitingSet minus settled channel notices, then done / snoozed / archived marks — the
 *     Inbox's own set — read after freshenResponseStats, so a reply sent a minute ago is not still "waiting"
 *     and a guest who wrote a minute ago is not missing.
 *   · Talkroute texts from a guest (a number matched to a booking) whose last word is theirs, inside the same
 *     72-hour horizon. Airbnb alerts, verification codes and vendor texts are not a guest waiting.
 *   · Missed calls and voicemails are NOT messages: they are the Missed calls tile (lib/today-waiting). They
 *     used to be counted here too, back to the newest 100 numbers (three days), so the same callers showed twice.
 * `awaitingSince` is when the wait began (the first unanswered message), the clock for "past 1 hour" and for
 * "from today"; `since` is the guest's latest message.
 */
export type WaitingThread = { key: string; kind: 'guesty' | 'phone'; href: string; since: string; awaitingSince: string; reservationId: string; listingId: string; name: string; channel: string }
export async function inboxWaiting(): Promise<WaitingThread[]> {
  const sb = supabaseAdmin(), now = Date.now()
  await freshenResponseStats(sb, now).catch(() => null)
  const [{ data: convos }, waitingAll, phone, state] = await Promise.all([
    sb.from('guesty_conversations').select('id,last_message_at').order('last_message_at', { ascending: false }).limit(100),
    awaitingSet({ db: sb, now, includeParked: true }),
    phoneThreads(sb),
    readInboxState(),
  ])
  if (waitingAll.error) throw new Error(waitingAll.error)
  const real = await dropChannelNotices(sb, waitingAll.rows).catch(() => ({ rows: waitingAll.rows, dropped: 0 }))
  const atOf: Record<string, string> = {}
  for (const c of ((convos || []) as any[])) atOf[String(c.id)] = String(c.last_message_at || '')
  const out: WaitingThread[] = []
  for (const r of real.rows as any[]) {
    const id = String(r.conversation_id), e = effectiveState(state['g:' + id], markTime(atOf[id] || String(r.last_guest_at || ''), r.last_guest_at), now)
    if (e.archived || e.done || e.snoozed) continue
    const last = String(r.last_guest_at || '')
    out.push({ key: 'g:' + id, kind: 'guesty', href: '/inbox/' + id, since: last, awaitingSince: String(r.awaiting_since || last), reservationId: String(r.reservation_id || ''), listingId: String(r.listing_id || ''), name: '', channel: String(r.channel || '') })
  }
  const horizon = now - AWAITING_HORIZON_H * 3600_000
  const texts = phone.list.filter(t => t.lastKind === 'sms' && t.awaiting && !!t.reservationId && Date.parse(t.lastAt) >= horizon)
  const startOf = await textRunStarts(sb, texts.map(t => t.number), horizon).catch(() => ({} as Record<string, string>))
  for (const t of texts) {
    const e = effectiveState(state['p:' + t.number], markTime(t.lastAt), now)
    if (e.archived || e.done || e.snoozed) continue
    out.push({ key: 'p:' + t.number, kind: 'phone', href: '/inbox/phone/' + t.number, since: t.lastAt, awaitingSince: startOf[t.number] || t.lastAt, reservationId: t.reservationId, listingId: t.listingId, name: t.guestName || t.display, channel: 'Text' })
  }
  return out.sort((a, b) => Date.parse(a.awaitingSince || '') - Date.parse(b.awaitingSince || ''))
}

/** For each number: when its current run of unanswered texts began (the first incoming text after our last outgoing one). */
async function textRunStarts(sb: any, numbers: string[], horizon: number): Promise<Record<string, string>> {
  if (!numbers.length) return {}
  const { data: cs } = await sb.from('talkroute_conversations').select('id,contact_number').in('contact_number', numbers)
  const numOf: Record<string, string> = {}
  for (const c of ((cs as any[]) || [])) numOf[String(c.id)] = String(c.contact_number || '')
  const ids = Object.keys(numOf)
  if (!ids.length) return {}
  const { data: ts } = await sb.from('talkroute_texts').select('conversation_id,direction,sent_at').in('conversation_id', ids)
    .gte('sent_at', new Date(horizon - AWAITING_HORIZON_H * 3600_000).toISOString()).order('sent_at', { ascending: true }).limit(2000)
  const out: Record<string, string> = {}
  for (const m of ((ts as any[]) || [])) {
    const n = numOf[String(m.conversation_id)]; if (!n) continue
    if (m.direction === 'outgoing') delete out[n]
    else if (m.direction === 'incoming' && !out[n]) out[n] = String(m.sent_at)
  }
  return out
}

export async function loadInbox(): Promise<InboxData> {
  const supabase = createClient()
  const sb = supabaseAdmin()
  const now = Date.now()
  const since30 = new Date(now - 30 * 86400_000).toISOString().slice(0, 19) + 'Z'

  // ONE ROUND for everything independent (the phone read used to wait on its own, after the rest).
  //
  // THE HEADER READS conversation_response (2026-09-28 audit, D4). It used to recompute "Reply" and
  // "Score" on every visit from the newest 4,000 messages (four sequential 1,000-row pages), taking
  // the mean of every guest→host gap — Guesty's automated templates and log/note rows included, so
  // a template firing in 40 seconds counted as us answering in 40 seconds. lib/response-times has
  // measured every thread properly since 2026-08-26 and nothing here read it.
  const [{ data: convos }, { data: sync }, waitingAll, speed, phone, state] = await Promise.all([
    supabase.from('guesty_conversations').select(CONVO_COLS).order('last_message_at', { ascending: false }).limit(100),
    supabase.from('guesty_sync_status').select('entity,last_sync_at,last_error').in('entity', ['conversations', 'conversations_live']),
    // THE ONE "WAITING ON US" SET (D3/D5): the pill and the Needs-reply tab both come from this.
    // includeParked: the inbox lists handled / snoozed threads in its own tab and applies the marks below.
    awaitingSet({ db: sb, now, includeParked: true }),
    // Every thread the guest wrote in during the last 30 days, as already measured (held 5 minutes).
    speedSample(sb, since30, now),
    phoneThreads(sb),
    readInboxState(),
  ])

  // CLEAN-UP (Jon, 2026-11-20): a settled channel notice, or our own reply typed in the channel's app, is not a guest waiting.
  const real = await dropChannelNotices(sb, waitingAll.rows).catch(() => ({ rows: waitingAll.rows, dropped: 0 }))
  const waiting = { ...waitingAll, rows: real.rows, ids: real.rows.map(r => r.conversation_id) }

  const list: any[] = (convos ?? []).slice()
  const listed = new Set(list.map(c => String(c.id)))
  // EVERY WAITING GUEST IS ON THE LIST. The first page is the 100 most recent threads; a guest who
  // has been waiting while 100 newer threads moved would drop off it, and the tab would disagree
  // with the pill again. Those threads are fetched by id and merged in, newest first like the rest.
  const missing = waiting.ids.filter(id => !listed.has(id))
  const lids = Array.from(new Set(list.map(c => String(c.listing_id || ''))
    .concat(waiting.rows.map(r => String(r.listing_id || '')), phone.list.map(t => t.listingId)).filter(Boolean)))
  // FEWER ROUND TRIPS (2026-11-10: this endpoint took 1.8s). The waiting threads that fell off the
  // first page are the only read the rest depends on, and most polls there are none — so it is its
  // own step only when needed, and the listing names and last responders now travel with the
  // newest-message and booking reads below instead of in a round of their own.
  const more = missing.length ? await inChunks(missing, ids => supabase.from('guesty_conversations').select(CONVO_COLS).in('id', ids)) : []
  for (const c of more) list.push(c)

  // WHO SAID THE LAST THING, AND WHOSE STAY IS IT (Jon, 2026-09-30: "it's hard to know who's sending
  // what message… who's saying what, when"). Guesty's preview is only the text. The newest message
  // of every listed thread comes from our copy of the messages — guest, a named teammate, a Guesty
  // template or an internal note — and the booking behind each thread gives the stay dates.
  // Threads in order of their newest message, so each read below covers neighbours in time and can
  // ask for a narrow window. It used to ask every chunk for everything since the OLDEST thread on
  // the whole list — one guest waiting since Friday meant three days of messages for all of them.
  const atOf: Record<string, string> = {}
  for (const c of list) atOf[String(c.id)] = String(c.last_message_at || '')
  const convIds = list.map(c => String(c.id)).sort((a, b) => atOf[b].localeCompare(atOf[a]))
  const windowStart = (ids: string[]) => {
    const oldest = ids.reduce((m, id) => { const t = atOf[id]; return t && (!m || t < m) ? t : m }, '')
    const ms = oldest ? Date.parse(oldest) : NaN
    return Number.isFinite(ms) ? new Date(ms - 60_000).toISOString() : '2000-01-01'
  }
  const resIds = Array.from(new Set(list.map(c => String(c.reservation_id || '')).filter(Boolean)))
  const [lastMsgs, stays, ls, cr] = await Promise.all([
    // 40 THREADS A READ, ALL AT ONCE. This was 200 threads a read with `.limit(4000)` — PostgREST
    // stops at 1,000 rows, so on a busy day the quieter threads of each chunk came back with no
    // newest message at all and their row fell back to "Last: (no text)". Smaller chunks keep every
    // thread's newest message inside the 1,000, and running them together costs no extra time.
    inChunks(convIds, ids => sb.from('guesty_messages').select('id,conversation_id,sender,sender_name,is_automated,module,sent_at')
      .in('conversation_id', ids).gte('sent_at', windowStart(ids)).order('sent_at', { ascending: false }).limit(1000), 40, true),
    inChunks(resIds, ids => sb.from('guesty_reservations').select('id,guest_name,check_in,check_out,status').in('id', ids), 200, true),
    inChunks(lids, ids => supabase.from('guesty_listings').select('id, nickname, title').in('id', ids), 200, true),
    inChunks(convIds, ids => sb.from('conversation_response').select('conversation_id,last_responder').in('conversation_id', ids), 200, true),
  ])
  const lastById: Record<string, LastInfo> = {}
  const newestId: Record<string, string> = {}
  for (const m of lastMsgs.slice().sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')))) {
    const k = String(m.conversation_id)
    if (lastById[k]) continue
    const who: LastInfo['who'] = m.sender === 'guest' ? 'guest' : m.sender === 'system' ? 'note' : (m.is_automated === true || isMachineName(m.sender_name as string | null)) ? 'auto' : 'team'
    // `module` is not sent: the list never showed it.
    lastById[k] = { who, name: m.sender_name ? String(m.sender_name) : null, module: null, text: null }
    newestId[String(m.id)] = k
  }
  // The words of that newest message. Guesty's own preview is empty on most older threads, so the
  // list read "(no text)"; only the ~100 newest bodies are fetched, never the whole history.
  // READ ONCE, NOT EVERY POLL (CLEAN-UP, Jon, 2026-11-20, speed). A sent message never changes, yet every poll — each
  // open inbox every 10 seconds, the floating badge every 2 minutes — fetched these ~100 bodies again, some of them
  // 39 KB Airbnb emails, to cut one line from each. Only the messages not seen before are asked for now.
  const need = Object.keys(newestId).filter(id => !previewCache.has(id))
  const bodies = need.length ? await inChunks(need, ids => sb.from('guesty_messages').select('id,body,sent_by:raw->>sentBy').in('id', ids)) : []
  for (const b of bodies) {
    previewCache.set(String(b.id), { text: b.body ? previewText(String(b.body)) : null, by: String(b.sent_by || '').toLowerCase() })
    if (previewCache.size > 4000) { const first = previewCache.keys().next().value; if (first) previewCache.delete(first) }
  }
  for (const id of Object.keys(newestId)) {
    const k = newestId[id], hit = previewCache.get(id)
    if (!hit || !lastById[k]) continue
    if (hit.text) lastById[k].text = hit.text
    // CLEAN-UP (Jon, 2026-11-20): an Airbnb notice is not the guest speaking, and a reply typed in the channel's app is ours.
    if (lastById[k].who === 'guest' && (hit.by === 'channel' || hit.by === 'guesty')) lastById[k] = { ...lastById[k], who: 'auto', name: null }
    else if (lastById[k].who === 'guest' && hit.by === 'host') lastById[k] = { ...lastById[k], who: 'team', name: null }
  }
  const stayById: Record<string, StayInfo> = {}
  // The booking's copy of the guest's name: a second spelling to repair a damaged one from (lib/guest-name).
  const resNameById: Record<string, string> = {}
  for (const r of stays) if (r.guest_name) resNameById[String(r.id)] = String(r.guest_name)
  for (const r of stays) stayById[String(r.id)] = { checkIn: r.check_in ? String(r.check_in).slice(0, 10) : null, checkOut: r.check_out ? String(r.check_out).slice(0, 10) : null, status: r.status ? String(r.status) : null }
  // SIGNAL (Jon, 2026-11-20: "the most important things that need to be completed vs busy work"; "delineate a low-income property versus a high-income property, priority bookings versus non-priority").
  // Which of these stays is a priority booking — kept fifteen minutes per reservation, so a poll
  // reads only the bookings it has not seen. Stays that are over are not asked about. Capped at four
  // seconds: a slow lookup never holds the inbox — it falls back to what is already known, and the
  // tag arrives on the next poll.
  try {
    const todayEt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const liveIds = Object.keys(stayById).filter(id => { const s = stayById[id]; return !!s.checkIn && (!s.checkOut || s.checkOut >= todayEt) && !/cancel|declin|expired/i.test(String(s.status || '')) })
    const pri = await Promise.race([priorityByReservation(liveIds), new Promise<Record<string, { priority: boolean; why: string }>>(res => setTimeout(() => res(priorityFromCache(liveIds)), 4000))])
    for (const id of Object.keys(pri)) if (pri[id].priority && stayById[id]) { stayById[id].priority = true; stayById[id].priorityWhy = pri[id].why }
  } catch { /* rows read without the tag */ }

  const unitById: Record<string, string> = {}
  // The listing's own nickname ("Arya 1002", "17WEST 1203") — a bare number said nothing about which building.
  for (const l of ls) { const n = String(l.nickname || l.title || '').trim(); unitById[l.id] = n.length > 28 ? n.slice(0, 28) + '…' : n }
  const lastResponderById: Record<string, string> = {}
  // Only where the row has no newest message of its own to name — the one place the list reads it.
  for (const r of cr) if (r.last_responder && !lastById[String(r.conversation_id)]) lastResponderById[String(r.conversation_id)] = String(r.last_responder)
  const waitById: Record<string, WaitInfo> = {}
  for (const r of waiting.rows) waitById[r.conversation_id] = { since: r.awaiting_since || r.last_guest_at, due: r.sla_due_at, lastGuest: r.last_guest_at }

  // One list, two sources, newest first. Only the fields the inbox shows cross to the client.
  const items: InboxItem[] = (list.map((c: any) => ({
    kind: 'guesty' as const, at: String(c.last_message_at || ''),
    // THE NAME AS A PERSON WRITES IT: Expedia's "MAR??A GABRIELA" reads "María Gabriela" (lib/guest-name).
    // Guesty's preview is sent only when we have no newest-message text of our own — the row shows one of them.
    c: { id: c.id, guest_name: cleanGuestName(c.guest_name, c.reservation_id ? resNameById[String(c.reservation_id)] : null, lastById[String(c.id)]?.who === 'guest' ? lastById[String(c.id)].name : null) || c.guest_name, channel: c.channel, listing_id: c.listing_id, last_message_at: c.last_message_at,
      last_message_preview: lastById[String(c.id)]?.text ? null : (c.last_message_preview ? plainText(c.last_message_preview).replace(/\s+/g, ' ').slice(0, PREVIEW_CHARS) : c.last_message_preview), unread_count: c.unread_count,
      last: lastById[String(c.id)] || null, stay: c.reservation_id ? stayById[String(c.reservation_id)] || null : null },
  })) as InboxItem[])
    .concat(phone.list.map(t => ({ kind: 'phone' as const, at: t.lastAt, t: { ...t, guestName: cleanGuestName(t.guestName) || t.guestName, preview: String(t.preview || '').slice(0, PREVIEW_CHARS) } })))
    .sort((a, b) => b.at.localeCompare(a.at))

  const listedState: InboxStateMap = {}
  for (const it of items) { const k = it.kind === 'phone' ? 'p:' + it.t.number : 'g:' + it.c.id; if (state[k]) listedState[k] = state[k] }

  // The pill counts exactly what the Needs-reply tab lists: the waiting threads that are on the page.
  // A THREAD SOMEONE MARKED "NO REPLY NEEDED" OR SNOOZED IS NOT WAITING (2026-11-09) — until the guest
  // writes again, which lifts the mark by itself (lib/inbox-queue effectiveState).
  const parked = (key: string, at: any) => { const e = effectiveState(state[key], String(at || ''), now); return e.done || e.snoozed }
  const inQueue = list.filter(c => waitById[String(c.id)] && !parked('g:' + c.id, markTime(c.last_message_at, waitById[String(c.id)].lastGuest)))
  const parkedN = list.filter(c => waitById[String(c.id)]).length - inQueue.length
  const gWaiting = inQueue.length
  const late = inQueue.filter(c => { const w = waitById[String(c.id)]; return !!(w && w.due && Date.parse(w.due) <= now) }).length
  const phoneAwaiting = phone.list.filter(t => t.awaiting && !parked('p:' + t.number, t.lastAt)).length
  const waitingN = gWaiting + phoneAwaiting
  const unread = list.reduce((s, c) => s + (Number(c.unread_count) || 0), 0)

  // Response speed over 30 days. human_first_ms is null where we cannot tell a person from a
  // template, so its coverage is part of the hover rather than assumed.
  const num = (v: any) => (v == null || v === '' ? NaN : Number(v))
  const firsts = speed.rows.map(r => num(r.first_ms)).filter(n => Number.isFinite(n) && n >= 0)
  const humans = speed.rows.map(r => num(r.human_first_ms)).filter(n => Number.isFinite(n) && n >= 0)
  const enough = humans.length >= MIN_SAMPLE
  const humanMed = enough ? median(humans) : null
  // A GUEST STILL WAITING IS A MISS (2026-09-29 review, nb-9). The share counted only threads a
  // person had already answered, so the longer a guest went unanswered the less they counted
  // against it. Every thread in the waiting set with no reply from a person yet, waiting over an
  // hour, now joins the denominator as a miss.
  const humanByConv: Record<string, number> = {}
  for (const r of speed.rows) { const h = num(r.human_first_ms); if (Number.isFinite(h) && h >= 0) humanByConv[String(r.conversation_id)] = h }
  const waitingPastHour = waiting.rows.filter(r => {
    if (humanByConv[r.conversation_id] != null) return false   // a person answered its first question: counted above
    const t = Date.parse(String(r.awaiting_since || r.last_guest_at || ''))
    return Number.isFinite(t) && now - t > HOUR_MS
  }).length
  const in1hBase = humans.length + waitingPastHour
  const within1h = in1hBase >= MIN_SAMPLE ? Math.round((humans.filter(n => n <= HOUR_MS).length / in1hBase) * 100) : null
  const anyMed = firsts.length >= MIN_SAMPLE ? median(firsts) : null
  const n = humans.length
  const sample = `${n} thread${n === 1 ? '' : 's'} the guest wrote in during the last 30 days`
  const replyTitle = `Median time to the first reply a person typed, across ${sample} (Guesty templates don't count)`
    + (anyMed != null ? ` · any first reply, templates included: ${fmtDur(anyMed)}` : '')
    + (enough ? '' : ' · too few to call')
    + (speed.truncated ? ' · partial sample' : '')
    + (speed.rows.length > n ? ` · ${speed.rows.length - n} more had no reply yet, or none we could attribute to a person` : '')
  const within1hTitle = within1h != null
    ? `Share of ${sample} whose first reply from a person came within an hour — the benchmark the OTAs reward`
      + (waitingPastHour ? ` · ${waitingPastHour} guest${waitingPastHour === 1 ? '' : 's'} still waiting over an hour with no reply from a person count${waitingPastHour === 1 ? 's' : ''} as ${waitingPastHour === 1 ? 'a miss' : 'misses'}` : '')
    : `Too few threads to call (${in1hBase}) — needs ${MIN_SAMPLE}`
  const waitingTitle = waiting.error ? `Could not read the waiting list: ${waiting.error}`
    : `Guests who wrote in the last ${AWAITING_HORIZON_H}h with no reply from a person since (Guesty templates don't count)`
      + (waiting.slaKnown ? ` · ${late} past their reply-by time — ${SLA_RULE_TEXT}` : ' · reply-by times appear once migration 134 has run')
      + (phone.on ? ` · ${gWaiting} Guesty · ${phoneAwaiting} phone` : '')
      + (waiting.truncated ? ' · first 1,000 only' : '')
      + (parkedN ? ` · ${parkedN} more marked handled or snoozed by the desk` : '')
      + (real.dropped ? ` · ${real.dropped} left out: settled channel notices (reservation updated, a closed resolution) or already answered in the channel's app` : '')


  return {
    // Only the marks for threads on the list cross to the client.
    items, unitById, waiting: waitById, lastResponderById, now, state: listedState,
    header: {
      reply: { label: 'Reply ' + fmtDur(humanMed), tone: humanMed == null ? 'slate' : humanMed <= HOUR_MS ? 'emerald' : humanMed <= 4 * HOUR_MS ? 'amber' : 'rose', title: replyTitle },
      within1h: { label: (within1h == null ? '—' : within1h + '%') + ' in 1h', tone: within1h == null ? 'slate' : within1h >= 80 ? 'emerald' : within1h >= 60 ? 'amber' : 'rose', title: within1hTitle },
      waiting: { label: (waiting.error ? '—' : String(waitingN)) + ' waiting' + (late > 0 ? ` · ${late} late` : ''), tone: waiting.error ? 'slate' : late > 0 ? 'rose' : waitingN > 0 ? 'amber' : 'emerald', title: waitingTitle },
      unread: { label: unread + ' unread', tone: unread === 0 ? 'emerald' : unread <= 10 ? 'amber' : 'rose', title: "Unread Guesty messages — Guesty's own read flag, not the same as unanswered" },
      // Whichever is newer: the half-hourly cron, or the live pull the open inbox makes.
      syncedAt: ((sync || []) as any[]).filter(r => !(r.entity === 'conversations_live' && r.last_error)).map(r => String(r.last_sync_at || '')).sort().pop() || null,
      threadsTitle: `${list.length} Guesty threads${phone.on ? ` · ${phone.list.length} phone threads` : ''}`,
    },
  }
}

/* ---------- Reads ---------- */

/** THE PHONE SIDE (Talkroute, 2026-09-21): texts, voicemails and calls keyed by guest number. */
async function phoneThreads(sb: any): Promise<{ on: boolean; list: PhoneThreadSummary[] }> {
  const on = await talkrouteConfigured().catch(() => false)
  if (!on) return { on: false, list: [] }
  return { on: true, list: await listPhoneThreads(sb, 100).catch(() => [] as PhoneThreadSummary[]) }
}

/** `.in()` over a long id list, `size` at a time (one after another, or together); the rows of every chunk that answered. */
async function inChunks(ids: string[], q: (ids: string[]) => PromiseLike<any>, size = 200, together = false): Promise<any[]> {
  const out: any[] = []
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size))
  if (together) {
    const all = await Promise.all(chunks.map(c => Promise.resolve(q(c)).catch(() => null)))
    for (const res of all) for (const r of (((res as any)?.data as any[]) || [])) out.push(r)
    return out
  }
  for (const c of chunks) {
    const res: any = await q(c)
    for (const r of ((res?.data as any[]) || [])) out.push(r)
  }
  return out
}

/* ---------- Formatting ---------- */

/** One line of a message for the list. An Airbnb email is 39 KB of tags, image placeholders and tracking links: those come off. */
function previewText(body: string): string {
  const t = plainText(body)
  // A message a person typed is shown as typed; only an HTML email is tidied.
  if (!/<(!doctype|html|table|div)\b/i.test(body)) return t.replace(/\s+/g, ' ').slice(0, PREVIEW_CHARS)
  return t.replace(/\[image[^\]]*\]/gi, ' ').replace(/\[?https?:\/\/\S+\]?/gi, ' ').replace(/-{4,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS)
}

function fmtDur(ms: number | null) {
  if (ms == null) return '—'
  const totalMin = Math.round(ms / 60_000)
  if (totalMin < 1) return '<1m'
  if (totalMin < 60) return `${totalMin}m`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h < 24) return m ? `${h}h ${m}m` : `${h}h`
  const d = Math.floor(h / 24)
  const rh = h % 24
  return rh ? `${d}d ${rh}h` : `${d}d`
}

export function timeAgo(d: Date) {
  const m = Math.floor((Date.now() - d.getTime()) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}
