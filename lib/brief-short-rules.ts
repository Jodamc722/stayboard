// THE SHORT BRIEF — rules (pure, tested by lib/__tests__/brief-short.test.mjs). The data is lib/brief-short.ts.
//
// Jon, 2026-12-17: "a very condensed version of the brief … simple and clean for each team … review Slack any
// urgent or pending issues. Should share if there's any claims that are unassigned … if there's any guests that
// are requesting extension … any VIP or owner arrivals."
//
// So the short brief is four sections and nothing else, each one filtered to the team's market:
//   1. Urgent and pending in Slack   open items the Slack watch is tracking, urgent first, oldest first
//   2. Claims with nobody on them    open claims with no assignee (Customer Care only: CCS manages claims)
//   3. Guests asking to extend       a guest ask in Slack about more nights, or a guest leaving today or tomorrow
//                                    who wrote asking to stay on
//   4. VIP and owner arrivals        the same rows the full plan's VIP section has, arrivals only
// Customer Care and Ops see every market.

export type ShortTeam = 'ops' | 'care' | 'broward' | 'miami' | 'north'
export type Mkt = 'Miami' | 'Broward' | 'North'
export const TEAM_MARKET: Record<ShortTeam, Mkt | null> = { ops: null, care: null, broward: 'Broward', miami: 'Miami', north: 'North' }

/** Slack rooms → market, for a Slack item that names no unit we can place (the routing groups' channels). */
export const CHANNEL_MARKET: Record<string, Mkt> = {
  C09PGAX5ARL: 'Miami', C09T9T65VGU: 'Miami', C094TA92QGM: 'Miami', // 17West HK / maint, Miami HK
  C04BE7CL90W: 'Broward', C02S24UE1EZ: 'Broward',                   // Broward HK / maint
  C08HW9XBZ8U: 'North',                                              // Capri / Lucerne / Amrit
}

/** Whether a row belongs to the team: no market filter for Ops and Care; a row with no market only goes to them. */
export function forTeam(team: ShortTeam, market: Mkt | null | undefined): boolean {
  const want = TEAM_MARKET[team]
  return !want || market === want
}

export type SlackItem = { id: string; kind: string; summary: string; urgent: boolean; owner: string; channelName: string; firstSeen: string; market: Mkt | null }
/** Urgent first, then the oldest: what has waited longest is what a team lead asks about first. */
export function rankSlack(items: SlackItem[]): SlackItem[] {
  return items.slice().sort((a, b) => (a.urgent === b.urgent ? 0 : a.urgent ? -1 : 1) || a.firstSeen.localeCompare(b.firstSeen))
}

/** "3 days", "5 hours", "just now". */
export function ageText(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime()
  if (!(ms > 0)) return 'just now'
  const h = Math.floor(ms / 3600000)
  if (h < 1) return 'just now'
  if (h < 24) return h + (h === 1 ? ' hour' : ' hours')
  const d = Math.floor(h / 24)
  return d + (d === 1 ? ' day' : ' days')
}

/** A guest's own words asking to stay longer (late checkout is a different ask). */
export const EXTEND_WORDS = /\b(extend|extending|extension|stay longer|stay (?:an?|one) (?:more|extra) (?:night|day)|another (?:night|day|week)|extra (?:night|day)|one more (?:night|day)|more nights|add (?:more )?(?:days|nights)|quedarme (?:m[aá]s|otra)|extender|otra noche)\b/i
export const isExtendAsk = (text: string) => EXTEND_WORDS.test(String(text || ''))
