// Which double bookings get an email (pure, tested). See lib/garden/double-mail.
export type Double = { room: string; from: string; to: string; detail: string }

export const DOUBLE_MAIL_TO = ['lwilliams@thegardenftl.com', 'margaux@stay-hospitality.com', 'bernadette@stay-hospitality.com']
export const DOUBLE_MAIL_CC = ['jon@stay-hospitality.com']
export const WITHIN_DAYS = 60

/** One key per stay overlap: the same room and first night is the same double even if it grows by a night. */
export const doubleKey = (d: Pick<Double, 'room' | 'from'>) => `${d.room}|${d.from}`

const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
/** Doubles not mailed before, starting within 60 days of today and not already over. */
export function toMail(items: Double[], sent: string[], today: string): Double[] {
  const done = new Set(sent), seen = new Set<string>()
  return items.filter(d => {
    const k = doubleKey(d)
    if (done.has(k) || seen.has(k)) return false
    seen.add(k)
    return d.to >= today && (ms(d.from) - ms(today)) / 86400000 <= WITHIN_DAYS
  })
}

const md = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }
/** "Dec 11" or "Dec 11 to Dec 12" (nights, as the audit counts them). */
export const nightsText = (d: Pick<Double, 'from' | 'to'>) => d.from === d.to ? `night of ${md(d.from)}` : `nights of ${md(d.from)} to ${md(d.to)}`

export function subjectFor(d: Double): string { return `Action today: Room ${d.room} double booked ${nightsText(d)}` }

const esc = (x: string) => x.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
export function bodyFor(d: Double, link: string): string {
  const [, g = '', c = ''] = /Guesty: (.*)\. Cloudbeds: (.*)$/.exec(d.detail) || []
  return [
    `<p>Room <b>${esc(d.room)}</b> has two different guests booked for the ${esc(nightsText(d))}: one in Guesty and one in Cloudbeds.</p>`,
    g || c ? `<ul><li><b>Guesty:</b> ${esc(g || 'a booking')}</li><li><b>Cloudbeds:</b> ${esc(c || 'a booking')}</li></ul>` : '',
    `<p>Lighthouse has not changed either booking. Please confirm in both systems and move one guest today.</p>`,
    `<p><a href="${esc(link)}">Open the Garden settings in Lighthouse</a></p>`,
    `<p style="color:#888;font-size:12px">Sent once per double booking by the Botanica calendar audit.</p>`,
  ].filter(Boolean).join('\n')
}
