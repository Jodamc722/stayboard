// WHAT IS BOTANICA (Jon, 2026-12-21: "Botanica is Airbnb"; "booking from Airbnb not hotel tonight").
// Pure, no imports, so the plain-node tests load it. Every report that splits Botanica from the Garden uses this.
//
//   Botanica  stays BOOKED THROUGH AIRBNB. In Cloudbeds that is source "Airbnb (API)", always on a virtual room.
//             HotelTonight is Airbnb-owned but is NOT Botanica. Every other channel is the hotel's (Garden).
//   History   until the Cloudbeds cutover (2026-12-08) Botanica was sold in Guesty: only nights BEFORE the cutover
//             are read from Guesty, and only its Airbnb stays. From the cutover on, Cloudbeds is the only source.
//   Matching  a Guesty stay Cloudbeds already holds is counted once, from Cloudbeds. Match by the channel's
//             confirmation code (Guesty confirmation_code = Cloudbeds thirdPartyIdentifier); guest name + check-in
//             is only the fallback (ported stays often carry "N/A N/A" in Cloudbeds, so the name missed 26 stays).
//   Money     one basis, labelled: Cloudbeds room revenue + the fee Cloudbeds adds (on Airbnb stays that is the
//             cleaning fee; Airbnb remits the tax) from the cutover on, Guesty accommodation + cleaning before it.
//             A Cloudbeds Airbnb stay with ~$0 room revenue is "rate missing": counted as nights, never averaged in.
//   Rooms     ONE HOTEL (Jon, 20:40Z: "Botanica is garden. They're the same property"). Botanica has no inventory of
//             its own (Cloudbeds' 155 virtual rooms mirror the 155 physical ones): the hotel's occupancy is split by
//             source, Botanica share + Garden share = hotel, all over the same rooms. No separate Botanica occupancy.

export const BOTANICA_CUTOVER = '2026-12-08'
// Cloudbeds "fees" is its taxes-and-fees field: on Airbnb stays that is the cleaning fee (Airbnb remits the tax). On other
// channels it holds real taxes, so this basis is Botanica's only; the Garden stays on room revenue.
export const BOTANICA_BASIS = 'Botanica: Cloudbeds room revenue + its fee (the cleaning fee; Airbnb remits the tax) from Dec 8 2026, Guesty accommodation + cleaning before, spread by night. Garden: Cloudbeds room revenue'
/** Under this much room revenue PER NIGHT a Cloudbeds stay has no real rate (the near-zero rate issue, e.g. $3.37 for a
 *  night, Dana 12-21), not a cheap one. */
export const RATE_MISSING_UNDER = 5

const s = (v: unknown) => (v == null ? '' : String(v))

/** Is a booking channel Botanica's? Airbnb, but never HotelTonight. Works on Cloudbeds and Guesty source names. */
export function isBotanicaSource(source: unknown): boolean {
  const x = s(source)
  return /airbnb/i.test(x) && !/hotel\s*tonight/i.test(x)
}

// THE CLEANING FEE IS ALWAYS IN (Jon, 2026-12-30: "make sure ADRs and gross revenue always includes the cleaning fee"; first
// said 2026-08-22: "It's just part of ADR and our management agreement").
// Botanica's cleaning fee is ROOM revenue. Every report that adds up Guesty money puts each stay's fee through
// splitCleaning() ONCE, after any Expedia split, and adds `rent` to accommodation and `cleaning` to the cleaning line.
// So a Botanica fee is in ADR, RevPAR and gross revenue on every basis (net, before channel fees, gross) and is never on a
// cleaning line as well, which would count it twice. No report takes an option that leaves it out. From the cutover on the
// same thing is done by segment-stays (total = rent + fee). A stay with no fee on it adds nothing: none is made up.

/** Is a Guesty listing Botanica's? By its building or its name, active or not. */
export function isBotanicaListing(l: { building?: unknown; nickname?: unknown; title?: unknown; name?: unknown } | null | undefined): boolean {
  return !!l && /botanica/i.test([l.building, l.nickname, l.title, l.name].map(s).join(' '))
}
/** Where a stay's cleaning fee is counted: `rent` = part of ADR and accommodation, `cleaning` = its own line. The two always add back to the fee. */
export function splitCleaning(fee: unknown, botanica: boolean): { rent: number; cleaning: number } {
  const n = Number(fee), f = Number.isFinite(n) ? n : 0
  return botanica ? { rent: f, cleaning: 0 } : { rent: 0, cleaning: f }
}

/** The night a Guesty stay must stop at (exclusive), or null when the whole stay is after the cutover. */
export function guestyUntil(checkIn: string, checkOut: string): string | null {
  if (!checkIn || checkIn >= BOTANICA_CUTOVER) return null
  return checkOut > BOTANICA_CUTOVER ? BOTANICA_CUTOVER : checkOut
}

/** Normalised confirmation code for matching ('' when there is none). */
export const codeKey = (v: unknown) => s(v).trim().toUpperCase()
/** Normalised guest + check-in key, the fallback match. */
export const nameKey = (guest: unknown, checkIn: string) => s(guest).trim().toLowerCase() + '|' + checkIn

/** Does Cloudbeds already hold this Guesty stay? Code first, then guest + check-in. */
export function heldInCloudbeds(g: { code?: unknown; guest?: unknown; checkIn: string }, held: { codes: Set<string>; names: Set<string> }): boolean {
  const c = codeKey(g.code)
  if (c && held.codes.has(c)) return true
  return held.names.has(nameKey(g.guest, g.checkIn))
}

/** A Cloudbeds stay whose room revenue is missing (about $0): shown, flagged, kept out of ADR. */
export const rateMissing = (roomRevenue: unknown, nights = 1) => roomRevenue != null && s(roomRevenue) !== '' && Number(roomRevenue) / Math.max(1, Number(nights) || 1) < RATE_MISSING_UNDER

/** Guesty portfolio reports drop Botanica from the cutover on: the stay as it should be read there, or null.
 *  The stay keeps its own night count, so money per night stays right; only the nights on or after the cutover go. */
export function clipBotanicaGuesty<T extends { check_in?: unknown; check_out?: unknown; nights?: unknown }>(r: T, isBotanicaListing: boolean): T | null {
  if (!isBotanicaListing) return r
  const ci = s(r.check_in).slice(0, 10), co = s(r.check_out).slice(0, 10)
  const until = guestyUntil(ci, co)
  if (!until) return null
  if (until === co) return r
  const whole = Number(r.nights) > 0 ? Number(r.nights) : Math.round((Date.parse(co) - Date.parse(ci)) / 86400000)
  return { ...r, check_out: until, nights: whole }
}
