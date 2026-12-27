// THE UNPAID WATCH — the rules, pure, so plain node can test them (lib/__tests__/unpaid-watch.test.mjs).
// The reading and the Slack posting are lib/unpaid-watch.ts.
//
// Jon, 2026-12-02: "unpaid reservations, we should send message in slack and tag CCS and Bernadette,
// we should collect payment in 48 hours or less. Please make this a new automation."
//
// WHICH RESERVATIONS. The same list as the Unpaid page (lib/unpaid): stays we collect for ourselves
// (direct, Vrbo, Google) with a balance on the folio. Owner stays, channel-paid stays and anything
// marked waived are never in it.
//
// WHEN A BALANCE IS OURS TO CHASE. Guesty keeps the payment schedule on the booking. A balance whose
// next payment is scheduled for a later day, on a booking that has already paid something, is on
// schedule and nobody is chased. Otherwise the 48-hour clock runs:
//   · nothing paid yet → from the moment it was booked (Jon, 2026-10-21: "guests have 48 hours to
//     pay, assuming it's more than 3 days away"; booked within 3 days of arrival = due at once);
//   · a later payment on the schedule whose day has come → from that day;
//   · a guest already in the unit, or arriving today, with money owed → due now.
// Inside the 48 hours it reads "collect by <when>"; after it, "overdue <how long>".
//
// WHEN IT SPEAKS, in the customer care room, tagging the CCS group and Bernadette:
//   · once each morning (the 9:41 run) while anything is still owed: new and newly overdue lines first,
//     group blocks on Mondays only (Jon 2026-12-13, Slack noise audit).
// A day with nothing owed says nothing. A balance that is paid simply drops off.

export const UNPAID_WATCH_KEY = 'unpaid_watch'
export const COLLECT_HOURS = 48
/** The morning list goes out on the first run at or after this hour (Eastern). */
export const MORNING_HOUR = 9
const HOUR = 3600_000

/** One line of Guesty's payment schedule. `hold` is the security-deposit authorisation: it is not part of the balance. */
export type Pay = { status: string; amount: number; dueAt: string | null; paidAt: string | null; hold?: boolean }
export type WatchRow = {
  id: string; unit: string; guest: string; source: string
  checkIn: string; balance: number; paid: number
  bookedAt: string | null
  bucket: 'in_house' | 'today' | 'week' | 'later'
  tracking: string
  payments: Pay[]
}
export type DueState = 'overdue' | 'collect' | 'scheduled' | 'skip'
export type Due = { state: DueState; deadline: string | null; hoursLate: number; why: string; nextPayment?: string | null }
export type WatchItem = WatchRow & { due: Due }

/**
 * WHERE AND HOW FAR AHEAD (Jon, 2026-12-15: "push to unpaid chat vs customer care and should show
 * next 7 days"). app_settings `unpaid_watch_config` = { channelId, days }. Unset keeps the old way:
 * the customer care room, every unpaid reservation. A bad channel id is ignored, never guessed.
 */
export const UNPAID_CONFIG_KEY = 'unpaid_watch_config'
export type UnpaidConfig = { channelId: string | null; days: number | null }
export function cleanUnpaidConfig(raw: unknown): UnpaidConfig {
  let o: any = raw
  if (typeof o === 'string') { try { o = JSON.parse(o) } catch { o = null } }
  if (!o || typeof o !== 'object') return { channelId: null, days: null }
  const ch = typeof o.channelId === 'string' && /^[CG][A-Z0-9]{6,15}$/.test(o.channelId.trim()) ? o.channelId.trim() : null
  const n = Number(o.days)
  return { channelId: ch, days: o.days != null && Number.isFinite(n) && n >= 1 && n <= 365 ? Math.round(n) : null }
}
/**
 * The list carries guest names and money, so a configured channel is used only if Slack says, at send
 * time, it is private and not shared outside (Vic, 2026-12-15). Never #vr-gm. Anything else, or no
 * answer, falls back to the customer care room.
 */
export const NEVER_UNPAID_CHANNELS = ['C04JB4FG6JD']
export function safeUnpaidChannel(info: any, id: string): boolean {
  const c = info && info.ok && info.channel
  if (!c || String(c.id || '') !== id || NEVER_UNPAID_CHANNELS.indexOf(id) >= 0) return false
  return c.is_private === true && !c.is_shared && !c.is_ext_shared && !c.is_org_shared && !c.is_pending_ext_shared && !c.is_archived
}
/** The reservations arriving within `days` of today (in-house and today included), and how many arrive later. */
export function withinDays<T extends { checkIn: string }>(items: T[], today: string, days: number | null): { near: T[]; later: number; until: string } {
  if (!days || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return { near: items, later: 0, until: '' }
  const until = new Date(Date.parse(today + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10)
  const near = items.filter(i => !/^\d{4}-\d{2}-\d{2}/.test(String(i.checkIn || '')) || String(i.checkIn).slice(0, 10) <= until)
  return { near, later: items.length - near.length, until }
}
export type SeenRow = { first: string; overdueSaid: boolean }
export type WatchState = { seen: Record<string, SeenRow>; lastDay: string; lastRun: string | null; lastError: string | null }

const str = (v: any) => (v == null ? '' : String(v)).trim()
const ms = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null }
const PAID_RE = /^(succeeded|success|paid|captured|completed|settled)$/i
// A failed line is the record of an attempt, not a payment still scheduled: the retry is its own line.
const DEAD_RE = /^(cancel+ed|voided|refunded|failed|declined|expired)$/i
const FAILED_RE = /^(failed|declined)$/i

/**
 * The scheduled payments still to be made, earliest first. Not one: a payment with a paid date or a
 * paid status, a cancelled or failed attempt, and the deposit hold (an authorisation, not money owed).
 */
export function openPayments(payments: Pay[]): Pay[] {
  return (payments || []).filter(p => p && !p.hold && !p.paidAt && !PAID_RE.test(str(p.status)) && !DEAD_RE.test(str(p.status)) && p.amount > 0)
    .slice().sort((a, b) => (ms(a.dueAt) ?? Infinity) - (ms(b.dueAt) ?? Infinity))
}
/** A charge was tried and refused, and nothing paid has replaced it. */
const paymentFailed = (r: WatchRow) => (r.payments || []).some(p => !p.hold && FAILED_RE.test(str(p.status))) && !(r.paid > 1)

/** Where one unpaid reservation stands right now. */
export function dueOf(r: WatchRow, nowIso: string): Due {
  const now = Date.parse(nowIso)
  if (/^waived$/i.test(r.tracking)) return { state: 'skip', deadline: null, hoursLate: 0, why: 'waived' }
  if (!(r.balance > 1)) return { state: 'skip', deadline: null, hoursLate: 0, why: 'nothing owed' }
  const late = (deadline: number, why: string): Due => {
    const h = (now - deadline) / HOUR
    return h > 0 ? { state: 'overdue', deadline: new Date(deadline).toISOString(), hoursLate: Math.floor(h), why } : { state: 'collect', deadline: new Date(deadline).toISOString(), hoursLate: 0, why }
  }
  // In the unit, or arriving today, and money is owed: there is no window left.
  if (r.bucket === 'in_house') return { state: 'overdue', deadline: nowIso, hoursLate: 0, why: 'guest is in the unit' }
  if (r.bucket === 'today') return { state: 'overdue', deadline: nowIso, hoursLate: 0, why: 'arrives today' }
  const open = openPayments(r.payments)
  const next = open.find(p => { const t = ms(p.dueAt); return t != null && t > now }) || null
  const ahead = open.filter(p => { const t = ms(p.dueAt); return t != null && t > now }).reduce((a, p) => a + p.amount, 0)
  // Something is paid and what is left is scheduled for later days: on schedule.
  if (r.paid > 1 && next && ahead >= r.balance - 1) return { state: 'scheduled', deadline: null, hoursLate: 0, why: 'on schedule', nextPayment: next.dueAt }
  // A scheduled payment whose day has come, on a booking that has paid before: 48 hours from that day.
  const pastDue = open.filter(p => { const t = ms(p.dueAt); return t != null && t <= now })
  if (r.paid > 1 && pastDue.length) return late((ms(pastDue[pastDue.length - 1].dueAt) as number) + COLLECT_HOURS * HOUR, 'a scheduled payment is past its day')
  // Nothing paid yet, or a part payment with nothing scheduled for the rest: 48 hours from the
  // booking, or at once when it was booked inside three days of arrival.
  const why = paymentFailed(r) ? 'the payment failed' : r.paid > 1 ? 'balance with no payment scheduled' : 'nothing paid'
  const booked = ms(r.bookedAt)
  if (booked == null) return { state: 'overdue', deadline: nowIso, hoursLate: 0, why }
  const arrive = Date.parse(r.checkIn + 'T16:00:00-05:00')
  const closeIn = Number.isFinite(arrive) && (arrive - booked) / (24 * HOUR) <= 3
  return late(closeIn ? booked : booked + COLLECT_HOURS * HOUR, why)
}

/** The reservations to chase: a guest in the unit, then arriving today, then overdue by how soon they arrive, then the ones inside their 48 hours by deadline. */
export function watchItems(rows: WatchRow[], nowIso: string): WatchItem[] {
  const items = rows.map(r => ({ ...r, due: dueOf(r, nowIso) })).filter(i => i.due.state === 'overdue' || i.due.state === 'collect')
  return items.sort((a, b) => rankOf(a) - rankOf(b)
    || (a.due.state === 'collect' ? str(a.due.deadline).localeCompare(str(b.due.deadline)) : 0)
    || a.checkIn.localeCompare(b.checkIn) || b.balance - a.balance)
}
const rankOf = (i: { bucket: string; due: Due }) => (i.bucket === 'in_house' ? 0 : i.bucket === 'today' ? 1 : i.due.state === 'overdue' ? 2 : 3)

export function cleanWatchState(v: unknown): WatchState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const seen: Record<string, SeenRow> = {}
  if (x.seen && typeof x.seen === 'object') for (const k of Object.keys(x.seen)) seen[k] = { first: str(x.seen[k]?.first), overdueSaid: !!x.seen[k]?.overdueSaid }
  return { seen, lastDay: str(x.lastDay), lastRun: x.lastRun || null, lastError: x.lastError || null }
}

/** Should the room hear about it now? `hourET` is the hour of this run; the morning list goes out once a day. */
export function decide(items: WatchItem[], st: WatchState, today: string, hourET: number): { post: boolean; fresh: string[]; crossed: string[]; why: string } {
  if (!items.length) return { post: false, fresh: [], crossed: [], why: 'nothing to collect' }
  const fresh = items.filter(i => !st.seen[i.id]).map(i => i.id)
  const crossed = items.filter(i => i.due.state === 'overdue' && st.seen[i.id] && !st.seen[i.id].overdueSaid).map(i => i.id)
  // ONCE A DAY (Jon 2026-12-13, Slack noise audit: the same 7 lines three times a day, no replies). The morning list
  // only; what is new or newly overdue since yesterday leads it and is marked, instead of its own post.
  if (st.lastDay === today) return { post: false, fresh, crossed, why: 'already said today' }
  if (hourET < MORNING_HOUR) return { post: false, fresh, crossed, why: 'before the morning list' }
  const what = [fresh.length ? fresh.length + ' new' : '', crossed.length ? crossed.length + ' now overdue' : ''].filter(Boolean).join(', ')
  return { post: true, fresh, crossed, why: 'morning list' + (what ? ' (' + what + ')' : '') }
}

/** GROUP BLOCKS WEEKLY (Jon 2026-12-13): a block of GROUP_MIN or more reservations for one guest, booked the same day,
 *  is one line on Mondays only (one Feb-Mar group hold was most of the money, the same every day). It still shows
 *  any day it is new or newly overdue. Returns the items for today's message and the blocks held back. */
export const GROUP_MIN = 3
export function dailyItems(items: WatchItem[], d: { fresh: string[]; crossed: string[] }, today: string): { shown: WatchItem[]; held: WatchLine[] } {
  const monday = /^\d{4}-\d{2}-\d{2}$/.test(today) && new Date(today + 'T12:00:00Z').getUTCDay() === 1
  if (monday) return { shown: items, held: [] }
  const changed = new Set(d.fresh.concat(d.crossed))
  const held = watchLines(items).filter(L => L.ids.length >= GROUP_MIN && L.bucket !== 'in_house' && L.bucket !== 'today' && !L.ids.some(id => changed.has(id)))
  const out = new Set(held.flatMap(L => L.ids))
  return { shown: items.filter(i => !out.has(i.id)), held }
}

/** What is remembered after a run. A reservation that is paid (or no longer owed) is forgotten. Only a message that went out marks anything as said. */
export function nextWatchState(items: WatchItem[], st: WatchState, today: string, nowIso: string, posted: boolean): WatchState {
  const seen: Record<string, SeenRow> = {}
  for (const i of items) {
    const was = st.seen[i.id]
    if (was) seen[i.id] = { first: was.first, overdueSaid: was.overdueSaid || (posted && i.due.state === 'overdue') }
    else if (posted) seen[i.id] = { first: nowIso, overdueSaid: i.due.state === 'overdue' }
  }
  return { seen, lastDay: posted ? today : st.lastDay, lastRun: nowIso, lastError: null }
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────
const esc = (v: string) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const dayOf = (ymd: string) => /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
const whenET = (iso: string | null) => { const t = ms(iso); return t == null ? '' : new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) }
/** "Maria Gonzalez" → "Maria G." — enough to find the booking, no more of the guest than that. */
export const shortGuest = (name: string) => { const p = str(name).split(/\s+/).filter(Boolean); const first = p.length ? p[0].charAt(0).toUpperCase() + p[0].slice(1) : ''; return !p.length ? 'Guest' : p.length === 1 ? first : first + ' ' + p[p.length - 1].charAt(0).toUpperCase() + '.' }
const CHANNEL: [RegExp, string][] = [[/vrbo|homeaway/i, 'Vrbo'], [/google/i, 'Google'], [/./, 'Direct']]
export const channelWord = (source: string) => (CHANNEL.find(([re]) => re.test(str(source))) as [RegExp, string])[1]
export function lateWord(hours: number): string {
  if (hours < 1) return 'overdue'
  if (hours < 48) return 'overdue ' + hours + ' hour' + (hours === 1 ? '' : 's')
  const d = Math.floor(hours / 24)
  return 'overdue ' + d + ' days'
}
const MAX_LINES = 12

/**
 * One line of the message. Usually one reservation; a GROUP when the same guest booked several units
 * the same day and they stand the same way (twenty units held for one group read as one line with
 * the count and the total, not twenty lines).
 */
export type WatchLine = { ids: string[]; unit: string; guest: string; source: string; firstIn: string; lastIn: string; balance: number; bucket: WatchRow['bucket']; due: Due; tracking: string }
const bookedDay = (iso: string | null) => { const t = ms(iso); return t == null ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t)) }
const placeWord = (unit: string) => str(unit).split(/\s+-\s+|\s+/)[0] || ''
export function watchLines(items: WatchItem[]): WatchLine[] {
  const out: WatchLine[] = [], at = new Map<string, number>()
  for (const i of items) {
    const g = str(i.guest).toLowerCase(), day = bookedDay(i.bookedAt)
    const key = g && g !== 'guest' && day ? [g, day, i.due.state, i.bucket === 'in_house' || i.bucket === 'today' ? i.bucket : 'ahead'].join('|') : ''
    const k = key ? at.get(key) : undefined
    if (k == null) {
      if (key) at.set(key, out.length)
      out.push({ ids: [i.id], unit: i.unit, guest: i.guest, source: i.source, firstIn: i.checkIn, lastIn: i.checkIn, balance: i.balance, bucket: i.bucket, due: i.due, tracking: i.tracking })
      continue
    }
    const L = out[k]
    // Same place for all of them → "17WEST · 3 reservations"; otherwise just the count.
    const place = L.ids.length === 1 ? placeWord(L.unit) : (L.unit.indexOf(' · ') >= 0 ? L.unit.split(' · ')[0] : '')
    L.ids.push(i.id)
    L.unit = (place && place === placeWord(i.unit) ? place + ' · ' : '') + L.ids.length + ' reservations'
    L.balance += i.balance
    if (i.checkIn < L.firstIn) L.firstIn = i.checkIn
    if (i.checkIn > L.lastIn) L.lastIn = i.checkIn
    if (i.due.hoursLate > L.due.hoursLate || (i.due.state === 'collect' && str(i.due.deadline) < str(L.due.deadline))) L.due = i.due
  }
  return out
}

const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
const many = (n: number): string => NUM[n] || String(n)
/** One guest, the way a person would say it. `name` says a unit the way the team does (lib/eve/teammate-voice sayUnit): "• *Eden 1101*: Maria G. (Vrbo) owes $412, arrives Dec 20, 3 days late." */
export function lineText(L: WatchLine, isNew: boolean, name: (unit: string) => string = u => u): string {
  const arrives = L.bucket === 'in_house' ? 'and is in the unit now' : L.bucket === 'today' ? 'arrives today' : 'arrives ' + dayOf(L.firstIn) + (L.lastIn !== L.firstIn ? ' to ' + dayOf(L.lastIn) : '')
  const bits = [esc(shortGuest(L.guest)) + ' (' + channelWord(L.source) + ') owes *' + money(L.balance) + '*', arrives]
  if (L.due.state !== 'overdue') bits.push('to collect by ' + whenET(L.due.deadline))
  else if (L.bucket !== 'in_house' && L.bucket !== 'today') bits.push(lateWord(L.due.hoursLate))
  if (L.due.why === 'the payment failed') bits.push('the payment failed')
  if (/^(contacted|promised|disputed)$/i.test(L.tracking)) bits.push(({ contacted: 'already contacted', promised: 'promised to pay', disputed: 'disputes it' } as Record<string, string>)[L.tracking.toLowerCase()])
  return '• *' + esc(name(L.unit)) + '*: ' + bits.join(', ').replace(', and is', ' and is') + '.' + (isNew ? ' New today.' : '')
}

/**
 * The message. `tags` is the line of mentions it ends with (the CCS group and Bernadette); it is on
 * every message, because every one of them is a request to collect.
 */
export function watchMessage(items: WatchItem[], d: { fresh: string[]; crossed: string[] }, appUrl: string, tags = '', held: WatchLine[] = [], later: { count: number; until: string } = { count: 0, until: '' }, name: (unit: string) => string = u => u): { body: string; summary: string } {
  const over = items.filter(i => i.due.state === 'overdue').length, soon = items.length - over
  const changed = new Set(d.fresh.concat(d.crossed)), fresh = new Set(d.fresh)
  const counts = [over ? over + ' overdue' : '', soon ? soon + ' to collect within ' + COLLECT_HOURS + ' hours' : ''].filter(Boolean).join(', ')
  const total = items.reduce((a, i) => a + i.balance, 0)
  const now = items.filter(i => i.bucket === 'in_house' || i.bucket === 'today').length
  const n = items.length
  // The first line is the news: how many, how much, and how many are at the door.
  const head = many(n) + (n === 1 ? ' reservation still has' : ' reservations still have') + ' a balance, ' + money(total) + ' in all.'
    + (now ? ' ' + (now === n ? (n === 1 ? 'The guest is here or arrives today.' : 'All of them are here or arrive today.') : many(now) + (now === 1 ? ' is here or arrives today.' : ' are here or arrive today.')) : '')
  // What changed leads, so the reason for the message is its first line.
  const has = (L: WatchLine, set: Set<string>) => L.ids.some(id => set.has(id))
  const all = watchLines(items)
  const sorted = all.slice().sort((a, b) => Number(has(b, changed)) - Number(has(a, changed)))
  const lines = sorted.slice(0, MAX_LINES).map(L => lineText(L, has(L, fresh) && d.fresh.length < items.length, name))
  if (sorted.length > MAX_LINES) lines.push('…and ' + (sorted.length - MAX_LINES) + ' more on the Unpaid page')
  const body = [head, ...lines,
    held.length ? (held.length === 1 ? 'One group block' : many(held.length) + ' group blocks') + ' (' + held.map(L => esc(name(L.unit))).join('; ') + ') I only list on Mondays.' : '',
    later.count > 0 && later.until ? (later.count === 1 ? '1 more unpaid reservation arrives' : later.count + ' more unpaid reservations arrive') + ' after ' + dayOf(later.until) + '.' : '',
    (tags ? tags + ' can' : 'Can') + ' you collect ' + (n === 1 ? 'it' : 'these') + ' and mark ' + (n === 1 ? 'it' : 'each one') + ' on <' + appUrl + '/reservations/unpaid|the Unpaid page>?'].filter(Boolean).join('\n')
  return { body, summary: items.length + ' unpaid reservation' + (items.length === 1 ? '' : 's') + ': ' + counts }
}
