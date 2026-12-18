// BOOKING LINKS — the rules that need no network, so plain node can test them
// (lib/__tests__/booking-rules.test.mjs). The calendar reading and the booking itself are lib/booking.ts.
//
// Jon, 2026-11-24, after an owner booked an onboarding call on Thanksgiving Day and the links offered
// the whole week he was off: "Why did you have Thanksgiving open. Also please make sure I get email of
// confirmation of a time booked."
//
// Three things, all here:
//  1. HOLIDAYS AND WEEKENDS. No booking link offers a time on a US holiday or a weekend, whatever its days and hours say
//     (weekends and every holiday: Jon, 2026-12-18).
//  2. DAYS OFF. An all-day "Out of office" on the host's calendar closes those days even when Google has
//     it marked Free. Google marks every new all-day event Free, so free/busy alone never sees it: that
//     is exactly how his week off (on the calendar since Nov 11) was still being offered.
//  3. THE HOST'S CONFIRMATION. One email to the host for every booking: who, what, when, where.

// ── 1. Holidays ─────────────────────────────────────────────────────────────────────────────────
const pad = (n: number) => String(n).padStart(2, '0')
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay()
/** The nth (1-based) given weekday of a month; n = -1 is the last one. */
function nth(y: number, m: number, weekday: number, n: number): number {
  if (n > 0) { const first = dow(y, m, 1); return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7 }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), ld = dow(y, m, last)
  return last - ((ld - weekday + 7) % 7)
}
/**
 * The name of the US holiday on this day (YYYY-MM-DD), or ''. ANY HOLIDAY (Jon, 2026-12-18: "make sure they can't pick
 * a date on the weekends or any holidays"): every federal holiday, plus Christmas Eve, New Year's Eve and the Friday
 * after Thanksgiving. A fixed-date holiday that falls on a weekend also closes the weekday it is observed on (the
 * Friday before a Saturday, the Monday after a Sunday), as the federal calendar does.
 */
export function usHoliday(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''))
  if (!m) return ''
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  const on = holidayOn(y, mo, d)
  if (on) return on
  // observed: Friday for a Saturday holiday, Monday for a Sunday one (New Year's Day of next year included)
  const w = dow(y, mo, d)
  const fixedAt = (n: number) => { const t = new Date(Date.UTC(y, mo - 1, d + n)); return FIXED(t.getUTCMonth() + 1, t.getUTCDate()) }
  const obs = w === 5 ? fixedAt(1) : w === 1 ? fixedAt(-1) : ''
  if (obs) return obs + ' (observed)'
  return ''
}
/** The fixed-date holidays (they move to a weekday when they fall on a weekend). */
function FIXED(mo: number, d: number): string {
  if (mo === 1 && d === 1) return "New Year's Day"
  if (mo === 6 && d === 19) return 'Juneteenth'
  if (mo === 7 && d === 4) return 'Independence Day'
  if (mo === 11 && d === 11) return 'Veterans Day'
  if (mo === 12 && d === 25) return 'Christmas Day'
  return ''
}
function holidayOn(y: number, mo: number, d: number): string {
  const f = FIXED(mo, d)
  if (f) return f
  if (mo === 1 && d === nth(y, 1, 1, 3)) return 'Martin Luther King Jr. Day'
  if (mo === 2 && d === nth(y, 2, 1, 3)) return "Presidents' Day"
  if (mo === 5 && d === nth(y, 5, 1, -1)) return 'Memorial Day'
  if (mo === 9 && d === nth(y, 9, 1, 1)) return 'Labor Day'
  if (mo === 10 && d === nth(y, 10, 1, 2)) return 'Columbus Day'
  if (mo === 11 && d === nth(y, 11, 4, 4)) return 'Thanksgiving'
  if (mo === 11 && d === nth(y, 11, 4, 4) + 1) return 'Day after Thanksgiving'
  if (mo === 12 && d === 24) return 'Christmas Eve'
  if (mo === 12 && d === 31) return "New Year's Eve"
  return ''
}
/** NO WEEKENDS (Jon, 2026-12-18): no booking link offers a Saturday or Sunday, whatever its days say. */
export const isWeekend = (day: string) => { const t = new Date(String(day) + 'T12:00:00Z'); const w = t.getUTCDay(); return Number.isFinite(t.getTime()) && (w === 0 || w === 6) }

// ── 2. Days off on the calendar ─────────────────────────────────────────────────────────────────
/** The few fields of a Google Calendar event this reads. */
export type CalEvent = { summary?: string; status?: string; eventType?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } }
const OFF_WORDS = /\b(out of (the )?office|ooo|vacation|pto|time off|days? off|off work|on leave|not bookable|no bookings?|office closed)\b/i
/** Does this title say the host is away? "Google Meet", "Send out expenses" and the like do not. */
export const saysOff = (summary: string) => OFF_WORDS.test(String(summary || ''))
const addDay = (ymd: string, n: number) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) }
/**
 * The days (YYYY-MM-DD) the host is off, from the events on the calendar: every day of an all-day
 * event whose title says so, and every day an Out-of-office event (Google's own type) covers from
 * start to finish. Whether Google has it marked Free or Busy makes no difference.
 */
export function offDays(events: CalEvent[]): Set<string> {
  const out = new Set<string>()
  for (const e of events || []) {
    if (!e || e.status === 'cancelled') continue
    const s = e.start?.date, en = e.end?.date
    if (s && en && /^\d{4}-\d{2}-\d{2}$/.test(s) && /^\d{4}-\d{2}-\d{2}$/.test(en)) {
      if (!saysOff(e.summary || '') && e.eventType !== 'outOfOffice') continue
      // an all-day event's end date is the morning after its last day
      for (let d = s, i = 0; d < en && i < 120; d = addDay(d, 1), i++) out.add(d)
    }
  }
  return out
}

// ── 3. The host's confirmation ──────────────────────────────────────────────────────────────────
export type BookedMail = { title: string; guest: string; email: string; phone?: string; note?: string; day: string; time: string; minutes: number; where: 'meet' | 'phone' | 'in-person'; link?: string; place?: string; eventUrl?: string; moved?: boolean; ownerUrl?: string
  /** THE PRE-CALL BRIEF (Jon, 2026-12-14): for an owner's booking, what is done, what is still open and the contract's
   *  terms. Only in the host's own email, never in the calendar event the owner is invited to. */
  brief?: PreCallBrief }
/** What the host reads before an owner call. Lines are plain text (escaped when drawn). */
export type PreCallBrief = { done: string[]; open: string[]; terms: [string, string][]; notes?: string }

/**
 * THE BRIEF, FROM THE ONBOARDING RECORD (Jon, 2026-12-14: "once it's scheduled ... there should be a brief on what's
 * been completed, what needs to be completed, anything that's in the contract"). Pure; takes the record loosely so this
 * file needs no import of the server record type. The guest cleaning fee is never named here (owner-facing rule kept
 * even in a team email, so it is not copied onward).
 */
export function preCallBrief(r: any, today: string): PreCallBrief {
  const steps: any[] = Array.isArray(r?.steps) ? r.steps : []
  const LABEL: Record<string, string> = { details: 'Home details', supplies: 'Supplies check', paperwork: 'W-9 and payout details', photos: 'Photos', listing: 'Listing', guesty: 'Booking system', call: 'Onboarding call', live: 'Live' }
  const st = (k: string) => steps.find(x => x?.key === k)?.status || 'todo'
  const done: string[] = [], open: string[] = []
  const put = (ok: boolean, label: string, openText = label) => (ok ? done : open).push(ok ? label : openText)
  const homes = [r?.home, ...(Array.isArray(r?.more) ? r.more : [])].filter(Boolean)
  const beds = (h: any) => Object.entries(h?.beds || {}).filter(([, n]) => Number(n) > 0).map(([b, n]) => n + ' ' + b.toLowerCase()).join(', ')
  put(!!r?.intro?.at, 'Welcome email sent' + (r?.intro?.at ? ' ' + shortDay(String(r.intro.at).slice(0, 10)) : ''), 'Welcome email not sent yet')
  const signed = !!(r?.auth?.activatedAt || r?.auth?.pass || (r?.owners || []).some((o: any) => o?.auth?.activatedAt))
  put(signed, 'Signed in to the owner portal', 'Has not signed in to the owner portal yet')
  if (!r?.custom?.paperworkOnly) {
    const filled = homes.filter(h => String(h?.unit || '').trim() && beds(h))
    put(st('details') === 'done' || (homes.length > 0 && filled.length === homes.length), 'Home details in' + (homes.length > 1 ? ' for all ' + homes.length + ' units' : '') + (homes[0] && beds(homes[0]) ? ' (' + (homes.length > 1 ? 'first unit: ' : '') + [homes[0].bedrooms === 0 ? 'studio' : homes[0].bedrooms + ' bed', homes[0].bathrooms + ' bath', beds(homes[0])].join(', ') + ')' : ''),
      homes.length > 1 ? 'Home details: ' + filled.length + ' of ' + homes.length + ' units filled in' : 'Home details not filled in yet')
    put(st('supplies') === 'done' || !!r?.submittedAt, 'Supplies check done', 'Supplies check not done')
  }
  const ents: any[] = Array.isArray(r?.entities) && r.entities.length >= 2 ? r.entities : []
  const paid = ents.length ? ents.filter((e, i) => (i === 0 ? r?.payout : e?.payout)).length : r?.payout ? 1 : 0
  if (r?.custom?.askPayout !== false) put(ents.length ? paid === ents.length : paid === 1, 'W-9 and payout details in', ents.length ? 'W-9 and payout details: ' + paid + ' of ' + ents.length + ' LLCs' : 'W-9 and payout details not sent yet')
  put(!!r?.agreement, 'Signed agreement on file', 'No signed agreement on file')
  if (!r?.custom?.paperworkOnly) for (const k of ['photos', 'listing', 'guesty']) put(st(k) === 'done', LABEL[k] + ' done', LABEL[k] + ': ' + (st(k) === 'doing' ? 'in progress' : 'not started'))
  const d = r?.deal || {}
  const terms: [string, string][] = []
  if (typeof d.fee === 'number') terms.push(['Management fee', String(d.fee).replace(/\.0+$/, '') + '%'])
  terms.push(['Live date', d.liveDate ? shortDay(d.liveDate) + (d.liveDate < today ? ' (passed)' : '') : d.liveTbd ? 'Not decided yet' : 'Not set'])
  if (d.llc) terms.push(['Owner LLC', String(d.llc)])
  if (homes.length > 1) terms.push(['Units', String(homes.length)])
  if (r?.agreement?.name) terms.push(['Agreement', String(r.agreement.name) + (r.agreement.at ? ', on file ' + shortDay(String(r.agreement.at).slice(0, 10)) : '')])
  if (d.terms) terms.push(['Special terms', String(d.terms).replace(/[^\n]*cleaning fee[^\n]*/gi, '').trim().slice(0, 600)])
  const notes = String(r?.teamNotes || '').trim().slice(0, 600)
  return { done, open, terms: terms.filter(([, v]) => v), ...(notes ? { notes } : {}) }
}
const esc = (v: unknown) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const safeUrl = (u?: string) => (u && /^https:\/\//.test(u) ? u : '')
const clock = (hm: string) => { const [h, m] = hm.split(':').map(Number); return ((h % 12) || 12) + ':' + pad(m) + (h < 12 ? ' AM' : ' PM') }
/** "Thursday, November 26" */
export const longDay = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const shortDay = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
/** "11:00 AM to 12:00 PM" */
export function span(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number), end = h * 60 + m + minutes
  return clock(time) + ' to ' + clock(pad(Math.floor(end / 60) % 24) + ':' + pad(end % 60))
}
export const bookedSubject = (b: BookedMail) => `${b.moved ? 'Moved' : 'Booked'}: ${b.title} with ${b.guest} · ${shortDay(b.day)}, ${clock(b.time)}`
const F = `-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`
const INK = '#161614', MUTED = '#6f6d66', LINE = '#e7e4dc', SOFT = '#f6f4ee'
/** The email the host gets. Everything a guest typed is escaped: it is text, never markup. */
function briefHtml(br: PreCallBrief): string {
  const list = (h: string, xs: string[], mark: string) => xs.length ? `<div style="font:700 12.5px/1.5 ${F};color:${INK};margin:12px 0 4px">${h}</div>` + xs.map(x => `<div style="font:14px/1.5 ${F};color:${INK};padding:1px 0">${mark} ${esc(x)}</div>`).join('') : ''
  const terms = br.terms.length ? `<div style="font:700 12.5px/1.5 ${F};color:${INK};margin:12px 0 4px">In the contract</div><table role="presentation" cellpadding="0" cellspacing="0" width="100%">` + br.terms.map(([k, v]) => `<tr><td valign="top" width="120" style="padding:2px 8px 2px 0;font:12.5px/1.5 ${F};color:${MUTED}">${esc(k)}</td><td valign="top" style="padding:2px 0;font:14px/1.5 ${F};color:${INK};white-space:pre-line">${esc(v)}</td></tr>`).join('') + `</table>` : ''
  const notes = br.notes ? `<div style="font:700 12.5px/1.5 ${F};color:${INK};margin:12px 0 4px">Team notes</div><div style="font:14px/1.5 ${F};color:${INK};white-space:pre-line">${esc(br.notes)}</div>` : ''
  return `<tr><td style="padding:6px 24px 0"><div style="border-top:1px solid ${LINE};padding-top:12px"><div style="font:700 11px/1.3 ${F};letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">Before the call</div>`
    + list('Done', br.done, '&#10003;') + list('Still open', br.open, '&#9675;') + terms + notes + `</div></td></tr>`
}
export function bookedHtml(b: BookedMail): string {
  const where = b.where === 'meet' ? (safeUrl(b.link) ? `<a href="${esc(b.link)}" style="color:${INK}">Google Meet</a>` : 'Google Meet') : b.where === 'phone' ? 'By phone' + (b.phone ? ', ' + esc(b.phone) : '') : esc(b.place || 'At the home')
  const row = (k: string, v: string) => v ? `<tr><td valign="top" width="72" style="padding:0 0 8px;font:12.5px/1.5 ${F};color:${MUTED}">${k}</td><td valign="top" style="padding:0 0 8px;font:14.5px/1.5 ${F};color:${INK}">${v}</td></tr>` : ''
  const links = [safeUrl(b.eventUrl) ? `<a href="${esc(b.eventUrl)}" style="color:${INK}">Open in Google Calendar</a>` : '', safeUrl(b.ownerUrl) ? `<a href="${esc(b.ownerUrl)}" style="color:${INK}">Open their onboarding</a>` : ''].filter(Boolean).join(' &middot; ')
  return `<div style="background:#f1efe8;padding:24px 10px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid ${LINE};border-radius:14px;border-collapse:separate">`
    + `<tr><td style="padding:24px 24px 0"><div style="font:700 11px/1.3 ${F};letter-spacing:.08em;text-transform:uppercase;color:${MUTED};margin:0 0 10px">${b.moved ? 'Booking moved' : 'New booking'}</div>`
    + `<div style="font:700 21px/1.25 ${F};color:${INK}">${esc(b.title)} with ${esc(b.guest)}</div></td></tr>`
    + `<tr><td style="padding:16px 24px 0"><div style="background:${SOFT};border-radius:12px;padding:16px 18px"><div style="font:700 17px/1.3 ${F};color:${INK}">${esc(longDay(b.day))}</div><div style="font:15px/1.5 ${F};color:${INK};margin-top:2px">${esc(span(b.time, b.minutes))} Eastern</div></div></td></tr>`
    + `<tr><td style="padding:18px 24px 0"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">`
    + row('Who', `${esc(b.guest)}<br><span style="color:${MUTED}">${esc(b.email)}${b.phone && b.where !== 'phone' ? ' &middot; ' + esc(b.phone) : ''}</span>`)
    + row('Where', where)
    + row('Note', b.note ? esc(b.note) : '')
    + `</table></td></tr>`
    + (b.brief ? briefHtml(b.brief) : '')
    + `<tr><td style="padding:14px 24px 24px"><div style="border-top:1px solid ${LINE};padding-top:14px;font:12.5px/1.5 ${F};color:${MUTED}">${links ? links + '<br>' : ''}It is on your calendar and ${esc(b.guest)} has the invitation from Google. Sent by Lighthouse when someone books through one of your links.</div></td></tr>`
    + `</table></div>`
}

// ── 4. A short call that holds a longer time (Jon, 2026-12-10: "change onboarding calls to be 30 mins but block my
// calendar 1 hour"). The guest's invitation is `minutes` long; the host's calendar is held for `blockMin` (when it is
// longer) by a private hold right after the call, and the next slot offered starts after the whole block.
/** How long the host's calendar is held for a booking. */
export const holdMinutes = (t: { minutes: number; blockMin?: number }) => Math.max(t.minutes, Number(t.blockMin) || 0)
/** The onboarding call as it was stored before 12-10 (60 minutes, no block length) becomes 30 minutes held for 60.
 *  A type saved since carries blockMin, so this changes nothing the host has set since. */
export function upgradeCall<T extends { slug: string; minutes: number; blockMin?: number }>(t: T): T {
  if (t.slug === 'onboarding-call' && t.blockMin == null && t.minutes === 60) return { ...t, minutes: 30, blockMin: 60 }
  return t
}

// ── 5. A phone call is a phone call (Jon, 2026-12-14: "this should just be a phone call for owners") ──────────────
// A phone-type booking needs a number we can actually dial: a US/Canada number with a real area code and exchange
// (first digit 2-9 in both; "+1 158…" was accepted before and is not a number), or an international one written with
// its "+" country code. The event has no Meet link and says who calls whom.

/** A dialable phone number, formatted, or null. US/Canada: 10 digits (or 1 + 10). International: "+" and 8-15 digits. */
export function cleanPhone(raw: unknown): string | null {
  const s = String(raw == null ? '' : raw).trim()
  if (!s || s.length > 40 || /[a-z]/i.test(s.replace(/\b(ext|x)\.?\s*\d+$/i, ''))) return null
  const digits = s.replace(/\D/g, '')
  const intl = s.startsWith('+') && !s.startsWith('+1')
  if (intl) return digits.length >= 8 && digits.length <= 15 ? '+' + digits : null
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  if (ten.length !== 10 || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null
  if (/^\d11/.test(ten)) return null                        // N11 codes (411, 911) are not area codes
  return `+1 (${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
}

/** "Jon" from "Jon McGill"; "We" when there is no host name. */
export const hostFirst = (hostName?: string) => String(hostName || '').trim().split(/\s+/)[0] || ''

/** The calendar event's title. A phone booking reads "Intro call (phone) · <name>". */
export function eventSummary(t: { slug: string; title: string; where: string }, name: string): string {
  if (t.where === 'phone') return `${t.slug === 'intro-call' ? 'Intro call' : t.title} (phone) · ${name}`
  return `Stay Hospitality · ${t.title} · ${name}`
}

/** The line that says who calls whom, for the invite, the confirmation page and the emails. */
export function phoneLine(hostName: string | undefined, phone: string): string {
  const who = hostFirst(hostName)
  return `${who || 'We'} will call you at ${phone}.`
}

/** The last 4 digits of a dialable number on file, for "leave blank to use the number ending 0123". Never the number. */
export function phoneEnds(raw: unknown): string {
  const c = cleanPhone(raw)
  return c ? c.replace(/\D/g, '').slice(-4) : ''
}

/** A calendar file for "Add to my calendar" (RFC 5545). Times in UTC; text escaped. */
export function icsFor(e: { uid: string; startISO: string; minutes: number; title: string; description?: string; location?: string }): string {
  const t = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const esc = (v: string) => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n')
  // Lines over 75 octets fold onto a continuation line that starts with a space (RFC 5545 3.1).
  const fold = (line: string) => { const out: string[] = []; let cur = '', n = 0; for (const ch of line) { const b = new TextEncoder().encode(ch).length; if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0 } cur += ch; n += b } out.push(cur); return out.join('\r\n ') }
  const start = new Date(e.startISO), end = new Date(start.getTime() + e.minutes * 60_000)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Stay Hospitality//Booking//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + esc(e.uid), 'DTSTAMP:' + t(new Date()), 'DTSTART:' + t(start), 'DTEND:' + t(end), 'SUMMARY:' + esc(e.title),
    ...(e.description ? ['DESCRIPTION:' + esc(e.description)] : []), ...(e.location ? ['LOCATION:' + esc(e.location)] : []),
    'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}
