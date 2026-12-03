// The pure half of lib/guest-stay-facts.ts (no imports, so plain node can test it): the clock and
// what a listing's calendar says around one stay. The reasons are in that file.
const str = (v: any) => (v == null ? '' : String(v))
export const day = (v: any) => str(v).slice(0, 10)

/** "16:00" → "4:00 PM". Anything else comes back as given. */
export function clock(hhmm: any): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(str(hhmm).trim())
  if (!m) return str(hhmm).trim()
  const h = Number(m[1]), ap = h >= 12 ? 'PM' : 'AM'
  return `${((h + 11) % 12) + 1}:${m[2]} ${ap}`
}
const pretty = (ymd: string) => { try { return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) } catch { return ymd } }
export const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10)

export type Neighbour = { check_in: string; check_out: string }
/** The calendar lines for one stay, given the other confirmed stays on the same listing. No I/O, so it can be tested. */
export function calendarLines(stay: { checkIn: string; checkOut: string }, others: Neighbour[], today: string): string[] {
  const ci = day(stay.checkIn), co = day(stay.checkOut)
  if (!ci || !co) return []
  const rest = others.map(o => ({ ci: day(o.check_in), co: day(o.check_out) })).filter(o => o.ci && o.co && !(o.ci === ci && o.co === co))
  const out: string[] = []
  if (ci >= today) {
    out.push(rest.some(o => o.co === ci)
      ? 'On this listing\'s calendar another guest checks out on the arrival day, so the unit is being cleaned that day (a same-day turn).'
      : 'On this listing\'s calendar nobody checks out on the arrival day.')
  }
  if (co >= today) {
    const next = rest.filter(o => o.ci >= co).sort((a, b) => a.ci.localeCompare(b.ci))[0]
    if (next && next.ci === co) out.push('On this listing\'s calendar another guest arrives on the checkout day, so the unit must be cleaned that day and the night after this stay is taken.')
    else if (next) {
      const nights = Math.round((Date.parse(next.ci) - Date.parse(co)) / 86400_000)
      out.push(`On this listing's calendar nobody arrives on the checkout day, and the ${nights === 1 ? 'night' : nights + ' nights'} after this stay (${pretty(co)} to ${pretty(next.ci)}) ${nights === 1 ? 'is' : 'are'} open.`)
    } else out.push(`On this listing's calendar nobody arrives on the checkout day, and the nights after this stay are open through at least ${pretty(addDays(co, 30))}.`)
  }
  return out
}

/** For someone asking before they book: whether the nights they asked about are open on this listing's calendar. */
export function inquiryLine(ask: { checkIn: string; checkOut: string }, others: Neighbour[], today: string): string | null {
  const ci = day(ask.checkIn), co = day(ask.checkOut)
  if (!ci || !co || co <= ci || ci < today) return null
  const clash = others.map(o => ({ ci: day(o.check_in), co: day(o.check_out) })).filter(o => o.ci && o.co && o.ci < co && o.co > ci)
  return clash.length
    ? `On this listing's calendar the nights asked about (${pretty(ci)} to ${pretty(co)}) are NOT all open: a confirmed stay overlaps them.`
    : `On this listing's calendar the nights asked about (${pretty(ci)} to ${pretty(co)}) are open as of now.`
}
