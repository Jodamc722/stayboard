// BOTANICA DAILY PICKUP FOR PACER (Jon, 2026-12-21: "send a email with all new reservations and pick up for Botanica …
// send this to Pacer every morning with the link to the Botanica report … pretty format like my onboarding emails";
// card "Yes, daily at 7 AM from tomorrow"). Pure: the numbers and the HTML, so the plain-node tests load it.
// Layout = the approved draft (/mnt/project-files/cloudbeds/pacer-daily, Mia reviewed). Botanica = Airbnb bookings,
// never HotelTonight (lib/garden/botanica-rule). Money = Cloudbeds ROOM revenue, before cleaning and taxes, whole dollars.
// NEVER a guest name, phone, email or code: rows carry room, dates, nights and money only.
import { isBotanicaSource } from './garden/botanica-rule'
import { spDetailsRefusal } from './agent-ops-rules'
import { noCodes } from './briefs/field-recap'

export const PACER_KEY = 'botanica_pacer_daily'
export type PacerSettings = { on?: boolean; to?: string[]; cc?: string[]; greeting?: string; from?: string; linkCode?: string; passcodeSentAt?: string; lastSent?: string }
export const PACER_DEFAULT: PacerSettings = { on: false, to: [], cc: [], greeting: 'Hello,', from: 'jon@stay-hospitality.com' }
// Recipients and the greeting live in app_settings only (public repo: no partner addresses or names in code).
/** The Cloudbeds read must be this fresh to send (Adam 12-21: skip and alert when the sync is over 2 hours old). */
export const MAX_SYNC_AGE_MIN = 120
/** Under this a night is the known too-low Airbnb rate (rate issue with the Cloudbeds integration team). */
export const LOW_RATE = 50

export type Res = { id: string; status: string; source: string | null; check_in: string; check_out: string; nights?: number | null; room_revenue?: number | string | null; total?: number | string | null; room_names?: string[] | null; booked_at?: string | null; modified_at?: string | null }
/** A stay as lib/garden/segments gives it, just the fields the on-the-books rows need. */
export type BookStay = { status: string; checkIn: string; checkOut: string; nights: number; rent: number; parts: { segment: string; rent: number; from?: string; to?: string }[] }

const s = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const D = (x: string) => Date.parse(x + 'T00:00:00Z')
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => iso(D(d) + n * 86400000)
const days = (a: string, b: string) => Math.round((D(b) - D(a)) / 86400000)
const dead = (st: string) => /cancel|no.?show/i.test(st)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const md = (d: string) => MON[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10))
/** "Dec 20–23", "Dec 28–Jan 2" (check-in to check-out). */
export function span(a: string, b: string) { return a.slice(0, 7) === b.slice(0, 7) ? md(a) + '–' + Number(b.slice(8, 10)) : md(a) + '–' + md(b) }
export const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const pct = (n: number) => Math.round(n * 100) + '%'
const nightsOf = (r: Res) => Math.max(1, num(r.nights) || days(s(r.check_in).slice(0, 10), s(r.check_out).slice(0, 10)))
const etDay = (ts: string | null | undefined) => (ts ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ts)) : '')
const roomOf = (r: Res) => (Array.isArray(r.room_names) ? r.room_names.map(s).filter(Boolean) : []).join(', ') || 'Room not set'

export type NewRow = { room: string; dates: string; nights: number; nightly: number; total: number }
export type Pickup = { bookings: number; nights: number; revenue: number; adr: number | null; low: number; adrWithoutLow: number | null }

/** Botanica bookings MADE on `day` (ET), live ones, as table rows, earliest arrival first. */
export function newRows(rows: Res[], day: string): NewRow[] {
  return rows.filter(r => isBotanicaSource(r.source) && etDay(r.booked_at) === day && !dead(s(r.status)))
    .map(r => { const n = nightsOf(r), t = num(r.room_revenue); return { room: roomOf(r), dates: span(s(r.check_in).slice(0, 10), s(r.check_out).slice(0, 10)), nights: n, nightly: t / n, total: t, ci: s(r.check_in) } })
    .sort((a, b) => a.ci.localeCompare(b.ci) || a.room.localeCompare(b.room, 'en', { numeric: true }))
    .map(({ ci, ...x }) => x)
}
/** Botanica bookings cancelled on `day` (ET; Cloudbeds' last change): count and nights. */
export function cancelled(rows: Res[], day: string): { bookings: number; nights: number } {
  const c = rows.filter(r => isBotanicaSource(r.source) && dead(s(r.status)) && /cancel/i.test(s(r.status)) && etDay(r.modified_at) === day)
  return { bookings: c.length, nights: c.reduce((a, r) => a + nightsOf(r), 0) }
}
/** Pickup over bookings made in [from, to] (ET days): bookings, nights, room revenue, ADR, and the too-low rates. */
export function pickup(rows: Res[], from: string, to: string): Pickup {
  const L = rows.filter(r => { const d = etDay(r.booked_at); return isBotanicaSource(r.source) && d >= from && d <= to && !dead(s(r.status)) })
  let nights = 0, revenue = 0, low = 0, okN = 0, okR = 0
  for (const r of L) { const n = nightsOf(r), t = num(r.room_revenue); nights += n; revenue += t; if (t / n < LOW_RATE) low++; else { okN += n; okR += t } }
  return { bookings: L.length, nights, revenue, adr: nights ? revenue / nights : null, low, adrWithoutLow: okN ? okR / okN : null }
}
/** On the books for nights [from, toExcl): Botanica nights, room revenue (each room's share), ADR, Botanica share of the
 *  hotel's sellable room nights, and the hotel's occupancy, all channels. Same counting as the Botanica report (PR 579). */
export function onTheBooks(stays: BookStay[], sellable: number, from: string, toExcl: string) {
  let bn = 0, br = 0, hn = 0
  const lo = D(from), hi = D(toExcl)
  for (const x of stays) {
    if (dead(x.status)) continue
    for (const p of x.parts) {
      const a = Math.max(lo, D(p.from || x.checkIn)), b = Math.min(hi, D(p.to || x.checkOut))
      const n = Math.max(0, Math.round((b - a) / 86400000)); if (!n) continue
      hn += n
      if (p.segment === 'botanica') { bn += n; const own = Math.max(1, days(p.from || x.checkIn, p.to || x.checkOut)); br += (p.rent / own) * n }
    }
  }
  const avail = sellable * days(from, toExcl)
  return { nights: bn, revenue: br, adr: bn ? br / bn : null, share: avail ? bn / avail : null, hotelOcc: avail ? hn / avail : null }
}
/** The three on-the-books periods from `today`: next 7 days, the rest of this month, next month. */
export function periods(today: string): { label: string; from: string; toExcl: string; short: string }[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  const next1 = (m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0')) + '-01'
  const ny = Number(next1.slice(0, 4)), nm = Number(next1.slice(5, 7))
  const next2 = (nm === 12 ? (ny + 1) + '-01' : ny + '-' + String(nm + 1).padStart(2, '0')) + '-01'
  const wk = addDays(today, 7)
  return [
    { label: span(today, addDays(wk, -1)), from: today, toExcl: wk, short: span(today, addDays(wk, -1)) },
    { label: span(today, addDays(next1, -1)), from: today, toExcl: next1, short: span(today, addDays(next1, -1)) },
    { label: MONTH[nm - 1], from: next1, toExcl: next2, short: MONTH[nm - 1] },
  ]
}
export const longDate = (d: string) => DAY[new Date(D(d)).getUTCDay()] + ', ' + MONTH[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10))
export const shortDay = (d: string) => DOW[new Date(D(d)).getUTCDay()] + ' ' + md(d)


// ── WHAT WE'RE WATCHING (Jon 2026-12-21 21:40Z: "genuinely smart insights … an agent reviewing each of these emails …
// making suggestions about rate and pricing"). Ray writes app_settings 'botanica_pacer_insights' {date, items, by} at 6:30 AM
// ET; the 7 AM email shows them only when date = today. At most 3, each cut to ~300 characters. An item that carries a
// phone, an email, a door code or a confirmation-code-like token is DROPPED (never masked into the email).
export const INSIGHTS_KEY = 'botanica_pacer_insights'
export const MAX_INSIGHTS = 3, INSIGHT_CHARS = 300
const CONF_RE = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8,14}\b/  // Airbnb HM…, Cloudbeds/Booking style codes
export function insightOk(x: string): boolean {
  const t = String(x || '')
  return !!t.trim() && !spDetailsRefusal(t, false) && noCodes(t) === t && !CONF_RE.test(t)
}
/** GUEST NAMES (Vic 12-21): the writing agent reads reservations, and this text leaves the company with no person
 *  reading it, so an item naming a guest is DROPPED. Names = first and last word (3+ letters) of each guest_name,
 *  minus words that are also ordinary calendar and hotel words. */
const NAME_STOP = new Set(('the and for with from guest guests group family party airbnb booking hotel garden botanica room rooms new year eve day '
  + 'christmas easter holiday holidays weekend week month rate rates night nights january february march april may june july august '
  + 'september october november december monday tuesday wednesday thursday friday saturday sunday n/a none unknown test mr mrs ms').split(' '))
export function guestNameSet(names: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>()
  for (const n of names) {
    const w = String(n || '').toLowerCase().split(/[^a-z\u00c0-\u024f'-]+/).filter(Boolean)
    for (const x of [w[0], w[w.length - 1]]) if (x && x.length >= 3 && !NAME_STOP.has(x)) out.add(x)
  }
  return out
}
const namesIn = (text: string, names: Set<string>) => String(text || '').toLowerCase().split(/[^a-z\u00c0-\u024f'-]+/).some(w => w && names.has(w))
/** The notes are the agent's, never Jon's (Jon 12-21 22:41Z: "Please mention your name as this is your recommendation"). */
export function insightCredit(by?: string | null): string {
  // Agent names only (Vic 12-21): a person's name in `by` must never print as the author.
  const name = ({ ray: 'Ray', eve: 'Eve' } as Record<string, string>)[String(by || '').trim().toLowerCase()] || 'Ray'
  return 'From ' + name + ", Stay Hospitality's AI revenue assistant"
}
export function pickInsights(v: unknown, today: string, names: Set<string> = new Set()): string[] {
  const o = (v && typeof v === 'object' ? v : {}) as { date?: unknown; items?: unknown }
  if (String(o.date || '') !== today || !Array.isArray(o.items)) return []
  const out: string[] = []
  for (const raw of o.items) {
    const s1 = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim()
    if (!insightOk(s1) || namesIn(s1, names)) continue
    out.push(s1.length > INSIGHT_CHARS ? s1.slice(0, INSIGHT_CHARS - 1).replace(/\s+\S*$/, '') + '…' : s1)
    if (out.length >= MAX_INSIGHTS) break
  }
  return out
}

// ── HTML (ported from the approved draft builder) ──────────────────────────────────────────────────────────────────
const NAVY = '#0A175F', BUTTON = '#07185F', SAND = '#F3EADB', ON_NAVY = '#C9CFE6', PAPER = '#FBF7F4', RULE = '#E6E1D6', COAL = '#142143', SLATE = '#6D7480', INK = '#142143'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
const P = `margin:0 0 16px 0;${FONT}font-size:15px;line-height:1.6;color:${COAL};`
export const esc = (x: unknown) => s(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const para = (h: string) => `<p style="${P}">${h}</p>`
const label = (t: string) => `<p style="margin:0 0 10px 0;${FONT}font-size:15px;line-height:20px;font-weight:bold;color:${NAVY};">${esc(t)}</p>`
const small = (h: string) => `<p style="margin:-14px 0 24px 0;${FONT}font-size:13px;line-height:1.5;color:${SLATE};">${h}</p>`
const btn = (l: string, u: string) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr><td bgcolor="${BUTTON}" style="background:${BUTTON};border-radius:6px;"><a href="${esc(u)}" style="display:inline-block;padding:12px 22px;${FONT}font-size:15px;font-weight:bold;color:#ffffff;letter-spacing:.5px;text-decoration:none;">${esc(l)}</a></td></tr></table>`
function tiles(items: [string, string][]) {
  const w = Math.floor(100 / items.length)
  const cells = items.map(([k, v]) => `<td width="${w}%" valign="top" style="padding:0 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${SAND}" style="background:${SAND};border-radius:6px;padding:12px 10px;text-align:center;"><div style="${FONT}font-size:22px;line-height:26px;font-weight:bold;color:${NAVY};">${esc(v)}</div><div style="${FONT}font-size:12px;line-height:15px;color:${SLATE};padding-top:4px;">${esc(k)}</div></td></tr></table></td>`).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 -4px;"><tr>${cells}</tr></table></td></tr></table>`
}
function table(head: string[], rows: string[][], align: string[]) {
  const th = head.map((h, i) => `<td align="${align[i]}" style="padding:8px 6px;border-bottom:2px solid ${NAVY};${FONT}font-size:13px;font-weight:bold;color:${SLATE};">${esc(h)}</td>`).join('')
  const tr = rows.map(r => '<tr>' + r.map((c, i) => `<td align="${align[i]}" style="padding:8px 6px;border-bottom:1px solid ${RULE};${FONT}font-size:14px;line-height:20px;color:${INK};${i === 0 ? 'font-weight:bold;' : ''}">${esc(c)}</td>`).join('') + '</tr>').join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr>${th}</tr>${tr}</table>`
}

export type PacerData = {
  today: string; yday: string; site: string; link: string; greeting?: string; insights?: string[]; insightsBy?: string
  yRows: NewRow[]; yPick: Pickup; cxl: { bookings: number; nights: number }
  week: Pickup; weekFrom: string
  otb: { label: string; nights: number; adr: number | null; revenue: number; share: number | null; hotelOcc: number | null }[]
}
const tileSet = (p: Pickup): [string, string][] => [['Bookings', String(p.bookings)], ['Nights', String(p.nights)], ['Revenue', usd(p.revenue)], ['ADR', p.adr == null ? '—' : usd(p.adr)]]
const plural = (n: number, w: string) => n + ' ' + w + (n === 1 ? '' : 's')

export function buildPacerEmail(d: PacerData): { subject: string; html: string; text: string } {
  const SITE = d.site
  const sig = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:14px 0 4px 0;border-top:1px solid ${RULE};"><tr><td style="padding-top:20px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td valign="top" width="68" style="padding:2px 14px 0 0;"><img src="${SITE}/sig-jon-mcgill.png" width="68" height="68" alt="Jon McGill" style="display:block;width:68px;height:68px;border:0;border-radius:50%;"></td>`
    + `<td valign="top" style="padding:0 0 0 14px;border-left:2px solid ${NAVY};"><div style="${FONT}font-size:17px;line-height:22px;font-weight:bold;color:${INK};">Jon McGill</div>`
    + `<div style="${FONT}font-size:13px;line-height:18px;color:${SLATE};">General Manager</div>`
    + `<div style="${FONT}font-size:13px;line-height:20px;padding-top:6px;"><a href="tel:+19543912116" style="color:${INK};text-decoration:none;">(954)&nbsp;391-2116</a></div>`
    + `<div style="${FONT}font-size:13px;line-height:20px;"><a href="mailto:jon@stay-hospitality.com" style="color:${INK};text-decoration:none;">jon@stay-hospitality.com</a></div>`
    + `<div style="${FONT}font-size:13px;line-height:20px;"><a href="https://www.stay-hospitality.com/" style="color:${INK};text-decoration:none;font-weight:bold;">stay-hospitality.com</a></div></td></tr></table></td></tr></table>`
  const notes = ['Rates are Cloudbeds room revenue, before cleaning and taxes.', 'Some Airbnb rates are coming through too low; we are fixing this with the Cloudbeds integration team.', 'The report opens with the passcode we sent separately.']
  const note = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px 0;"><tr><td bgcolor="${SAND}" style="background:${SAND};border-left:3px solid ${NAVY};border-radius:4px;padding:12px 16px;">${notes.map(x => `<p style="margin:0 0 4px 0;${FONT}font-size:13px;line-height:1.5;color:${COAL};">${esc(x)}</p>`).join('')}</td></tr></table>`
  const cxlLine = d.cxl.bookings ? `<strong>Cancellations:</strong> ${plural(d.cxl.bookings, 'booking')}, ${plural(d.cxl.nights, 'night')} (${esc(md(d.yday))}).` : '<strong>Cancellations:</strong> none.'
  const weekNote = d.week.low > 0 ? `${d.week.low} of the ${d.week.bookings} bookings came in under $${LOW_RATE} a night (rate issue under review).${d.week.adrWithoutLow != null ? ' Without them, ADR is ' + usd(d.week.adrWithoutLow) + '.' : ''}` : ''
  const occ = d.otb.filter(o => o.hotelOcc != null).map(o => pct(o.hotelOcc as number) + ' ' + o.label).join(' · ')
  const body = para(esc(d.greeting || 'Hello,')) + para("Here's Botanica's pickup from yesterday and what's on the books.")
    + label('Yesterday, ' + shortDay(d.yday)) + tiles(tileSet(d.yPick))
    + (d.yRows.length ? label('New reservations') + table(['Room', 'Dates', 'Nights', 'Nightly', 'Total'], d.yRows.map(r => [r.room, r.dates, String(r.nights), usd(r.nightly), usd(r.total)]), ['left', 'left', 'center', 'right', 'right']) : para('No new Botanica reservations yesterday.'))
    + para(cxlLine)
    + label('Last 7 days, ' + span(d.weekFrom, d.yday)) + tiles(tileSet(d.week))
    + (weekNote ? small(esc(weekNote)) : '')
    + label('On the books') + table(['Period', 'Nights', 'ADR', 'Revenue', 'Share'], d.otb.map(o => [o.label, String(o.nights), o.adr == null ? '—' : usd(o.adr), usd(o.revenue), o.share == null ? '—' : pct(o.share)]), ['left', 'center', 'right', 'right', 'right'])
    + small('Share = Botanica nights as a share of the hotel&#39;s sellable rooms.' + (occ ? ' Hotel occupancy, all channels: ' + esc(occ) + '.' : ''))
    + (d.insights && d.insights.length ? label("What we're watching") + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px 0;"><tr><td bgcolor="${SAND}" style="background:${SAND};border-left:3px solid ${NAVY};border-radius:4px;padding:12px 16px;"><p style="margin:0 0 8px 0;${FONT}font-size:13px;line-height:1.5;color:${SLATE};">${esc(insightCredit(d.insightsBy))}</p>${d.insights.map(x => `<p style="margin:0 0 6px 0;${FONT}font-size:14px;line-height:1.5;color:${COAL};">${esc(x)}</p>`).join('')}</td></tr></table>` : '')
    + btn('Open the Botanica report', d.link) + note
    + `<p style="margin:0 0 4px 0;${FONT}font-size:15px;line-height:1.6;color:${COAL};">Thanks,</p>` + sig
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + `<body bgcolor="${PAPER}" style="margin:0;background:${PAPER};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAPER}" style="background:${PAPER};"><tr><td align="center" style="padding:24px 12px;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid ${RULE};">`
    + `<tr><td bgcolor="${NAVY}" style="background:${NAVY};padding:22px 32px 22px 32px;"><img src="${SITE}/stay-logo-white.png" width="120" height="50" alt="Stay Hospitality" style="display:block;width:120px;height:auto;border:0;color:#ffffff;${FONT}font-size:14px;letter-spacing:3px;font-weight:bold;">`
    + `<div style="${FONT}font-size:22px;line-height:28px;font-weight:bold;color:#ffffff;padding-top:16px;">Botanica daily pickup</div><div style="${FONT}font-size:15px;line-height:20px;color:${ON_NAVY};padding-top:2px;">${esc(longDate(d.today))}</div></td></tr>`
    + `<tr><td style="padding:30px 32px 28px 32px;">${body}</td></tr>`
    + `<tr><td bgcolor="${NAVY}" align="center" style="background:${NAVY};padding:22px 32px;"><div style="${FONT}font-size:13px;font-weight:bold;color:#ffffff;">Stay Hospitality</div>`
    + `<div style="${FONT}font-size:12px;line-height:18px;padding-top:6px;"><a href="https://www.stay-hospitality.com/" style="color:${ON_NAVY};text-decoration:none;">stay-hospitality.com</a></div></td></tr>`
    + '</table></td></tr></table></body></html>'
  const text = [`Botanica daily pickup, ${longDate(d.today)}`, '', `Yesterday (${shortDay(d.yday)}): ${d.yPick.bookings} bookings, ${d.yPick.nights} nights, ${usd(d.yPick.revenue)}, ADR ${d.yPick.adr == null ? '—' : usd(d.yPick.adr)}`]
    .concat(d.yRows.map(r => `  ${r.room}  ${r.dates}  ${r.nights} nights  ${usd(r.nightly)}/night  ${usd(r.total)}`))
    .concat([`Cancellations: ${d.cxl.bookings} bookings, ${d.cxl.nights} nights`, '', `Last 7 days: ${d.week.bookings} bookings, ${d.week.nights} nights, ${usd(d.week.revenue)}, ADR ${d.week.adr == null ? '—' : usd(d.week.adr)}`].concat(weekNote ? [weekNote] : []))
    .concat(['', 'On the books:'], d.otb.map(o => `  ${o.label}: ${o.nights} nights, ADR ${o.adr == null ? '—' : usd(o.adr)}, ${usd(o.revenue)}, share ${o.share == null ? '—' : pct(o.share)}`))
    .concat(d.insights && d.insights.length ? ['', "What we're watching:", insightCredit(d.insightsBy), ...d.insights.map(x => '  - ' + x)] : [])
    .concat(['', 'Botanica report: ' + d.link, '', ...notes, '', 'Jon McGill · Stay Hospitality']).join('\n')
  return { subject: `Botanica daily pickup · ${shortDay(d.today).replace(/^\w+ /, '')}`, html, text }
}
