// Which double bookings get an email, and what it says (pure, tested). See lib/garden/double-mail.
// PRIVACY (Hospitality, 2026-12-09): the email is built from its own fields only: channel, FIRST name,
// confirmation code, stay dates. Never a surname, a phone number or an email address.
export type Party = { channel: string; first: string; code: string; checkIn: string; checkOut: string }
export type Double = { room: string; from: string; to: string; guesty?: Party[]; cloudbeds?: Party[] }

export const DOUBLE_MAIL_TO = ['lwilliams@thegardenftl.com', 'margaux@stay-hospitality.com', 'bernadette@stay-hospitality.com']
export const DOUBLE_MAIL_CC = ['jon@stay-hospitality.com']
export const WITHIN_DAYS = 60
export const TODAY_DAYS = 3

/** One key per stay overlap: the same room and first night is the same double even if it grows by a night. */
export const doubleKey = (d: Pick<Double, 'room' | 'from'>) => `${d.room}|${d.from}`

const DAY = 86400000
const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
const daysTo = (ymd: string, today: string) => Math.round((ms(ymd) - ms(today)) / DAY)
/** Doubles not mailed before, starting within 60 days of today and not already over. */
export function toMail(items: Double[], sent: string[], today: string): Double[] {
  const done = new Set(sent), seen = new Set<string>()
  return items.filter(d => {
    const k = doubleKey(d)
    if (done.has(k) || seen.has(k)) return false
    seen.add(k)
    return d.to >= today && daysTo(d.from, today) <= WITHIN_DAYS
  })
}

const mon = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
const day = (ymd: string) => String(new Date(ymd + 'T12:00:00Z').getUTCDate())
/** "Dec 11", "Dec 11-12", "Dec 30-Jan 2". */
export function range(a: string, b: string): string {
  if (!a) return ''
  if (!b || a === b) return `${mon(a)} ${day(a)}`
  return mon(a) === mon(b) ? `${mon(a)} ${day(a)}-${day(b)}` : `${mon(a)} ${day(a)}-${mon(b)} ${day(b)}`
}
/** "2 nights, Dec 11-12" (the nights both systems hold; `to` is the last night). */
export function nightsText(d: Pick<Double, 'from' | 'to'>): string {
  const n = Math.round((ms(d.to) - ms(d.from)) / DAY) + 1
  return `${n} night${n === 1 ? '' : 's'}, ${range(d.from, d.to)}`
}

export function subjectFor(d: Double, today: string): string {
  return `${daysTo(d.from, today) <= TODAY_DAYS ? 'Action today' : 'Action needed'}: Room ${d.room} double booked: ${nightsText(d)}`
}

const first = (x: string) => String(x || '').trim().split(/\s+/)[0]?.slice(0, 30) || ''
const PHONEISH = /\+?\d[\d\s().-]{6,}\d/g, EMAILISH = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
/** One side's line: "Airbnb · Ana · HMYTDAAAZK · stay Dec 10-13". Only these four fields, ever. */
export function partyLine(p: Party): string {
  const safe = (x: string) => String(x || '').replace(EMAILISH, '').replace(PHONEISH, '').replace(/\s+/g, ' ').trim()
  const stay = p.checkIn && p.checkOut ? 'stay ' + range(p.checkIn, p.checkOut) : ''
  return [safe(p.channel).slice(0, 40), first(safe(p.first)), safe(p.code).slice(0, 40), stay].filter(Boolean).join(' · ')
}

const esc = (x: string) => x.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
export function bodyFor(d: Double, link: string): string {
  const side = (ps?: Party[]) => (ps && ps.length ? ps.map(partyLine).join('; ') : 'a booking')
  return [
    `<p>Room <b>${esc(d.room)}</b> has two different guests booked for ${esc(nightsText(d))}: one in Guesty and one in Cloudbeds.</p>`,
    `<ul><li><b>Guesty:</b> ${esc(side(d.guesty))}</li><li><b>Cloudbeds:</b> ${esc(side(d.cloudbeds))}</li></ul>`,
    `<p>Nothing has been changed in either system. What to do: confirm in both systems, decide which guest moves, and reply-all so the team knows it is handled. If both lines are actually the same guest, reply and we will correct the record.</p>`,
    `<p><a href="${esc(link)}">See this room's calendar in Lighthouse (Stay team)</a></p>`,
    `<p style="color:#888;font-size:12px">You'll get one email per double booking. Lighthouse checks the Guesty and Cloudbeds calendars automatically.</p>`,
  ].join('\n')
}
