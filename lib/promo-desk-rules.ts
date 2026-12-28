// NEW BOOKINGS ON A PROMOTION — the rules, pure, so plain node can test them (lib/__tests__/promo-desk.test.mjs).
// The reading and the saving are lib/promo-desk.ts; the Listing desk draws it (components/PromoDesk.tsx).
//
// Jon, 2026-12-22, on the admin desk: "promotions that are being applied to bookings in the future that
// are new … to flag it so that we can make sure to capture these promotions." And on 2026-12-28 he picked
// this board to be built first.
//
// WHAT IS ON IT. Every confirmed booking made in the last PROMO_DAYS days, on any booking site, that has
// not arrived yet and carries a promotion: Expedia's from its booking notes, everyone else's from the
// discount lines on the booking (lib/expedia-watch-rules). It waits until a person answers it:
//   keep     we want this promotion
//   optout   we do not. That is a job on the booking site, not in Guesty, so it moves to "To opt out"
//            with the listings it was seen on, and stays there until somebody marks it done.
// Nothing here changes a booking, a price or a promotion anywhere. An answer is a note to the team.
//
// ONE ANSWER PER PROMOTION, OR PER BOOKING. The bookings are grouped by site and promotion name, so forty
// "Early bird" bookings are one press; a single booking can be answered on its own, because a promotion
// can be right on one listing and wrong on another. The NEXT booking on a kept promotion still shows: Jon
// asked for every new one to be flagged. It carries what was said last time.

export const PROMO_DAYS = 30
/** A promotion first seen inside this many days reads "new promotion". */
export const NEW_DAYS = 7
/** Answers are remembered this long. An open opt-out is never dropped. */
export const ANSWER_DAYS = 120
export const MAX_IDS = 300

export type PromoRow = {
  id: string; listingId: string; unit: string; building: string
  channel: string; promo: string
  /** Dollars off, and the share of the rent before the promotion. Null where the site does not say (Expedia). */
  off: number | null; pct: number | null
  nights: number; booked: string; checkIn: string
}
export type Answer = 'keep' | 'optout'
/** What a person said about one booking. `done` is the day an opt-out was made on the booking site. */
export type PromoAnswer = { v: Answer; by: string; at: string; key: string; channel: string; promo: string; listingId: string; unit: string; done?: string; doneBy?: string }
export type PromoAnswers = Record<string, PromoAnswer>
export type PromoSaved = { at: string | null; rows: PromoRow[]; /** promotion key → the first day it was seen on a booking */ first: Record<string, string>; error: string | null }

export type PromoLine = PromoRow & { /** Opted out on this listing before this booking was made, and it is still landing. */ back: boolean }
export type PromoGroup = {
  key: string; channel: string; promo: string
  lines: PromoLine[]; off: number; isNew: boolean; back: number
  /** The last answer anyone gave this promotion. */
  said: { v: Answer; by: string; day: string } | null
}
export type OptOut = { key: string; channel: string; promo: string; units: string[]; ids: string[]; by: string; day: string }
export type PromoView = { at: string | null; error: string | null; waiting: number; off: number; groups: PromoGroup[]; optouts: OptOut[] }

const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const YMD = /^\d{4}-\d{2}-\d{2}$/
export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
/** One promotion on one site, whatever its capitals or spacing. */
export const promoKey = (channel: string, promo: string) => (str(channel) + '|' + str(promo)).toLowerCase().replace(/\s+/g, ' ')

/** The share of the rent the promotion took: `adjusted` is the rent after it. */
export function pctOff(off: number | null, adjusted: number): number | null {
  if (off == null || !(off > 0) || !(adjusted > 0)) return null
  return Math.round((off / (adjusted + off)) * 100)
}

/** Not arrived yet, and made inside the window. */
export const inWindow = (r: { booked: string; checkIn: string }, today: string) =>
  YMD.test(r.checkIn) && r.checkIn >= today && YMD.test(r.booked) && r.booked >= addDays(today, -PROMO_DAYS)

/** The first day each promotion was seen: what was known, moved earlier by anything older in these rows. */
export function firstSeen(known: Record<string, string>, rows: { channel: string; promo: string; booked: string }[]): Record<string, string> {
  const out = { ...known }
  for (const r of rows) {
    if (!r.promo || !YMD.test(r.booked)) continue
    const k = promoKey(r.channel, r.promo)
    if (!out[k] || r.booked < out[k]) out[k] = r.booked
  }
  return out
}

export function cleanSaved(v: unknown): PromoSaved {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const first: Record<string, string> = {}
  if (x.first && typeof x.first === 'object') for (const k of Object.keys(x.first)) if (YMD.test(str(x.first[k]))) first[k] = str(x.first[k])
  const rows: PromoRow[] = (Array.isArray(x.rows) ? x.rows : []).filter((r: any) => r && str(r.id) && str(r.promo))
  return { at: x.at ? str(x.at) : null, rows, first, error: x.error ? str(x.error) : null }
}
export function cleanAnswers(v: unknown): PromoAnswers {
  const out: PromoAnswers = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [id, a] of Object.entries(v as Record<string, any>)) {
    if (!a || (a.v !== 'keep' && a.v !== 'optout')) continue
    out[id] = { v: a.v, by: str(a.by), at: str(a.at), key: str(a.key), channel: str(a.channel), promo: str(a.promo), listingId: str(a.listingId), unit: str(a.unit), ...(a.done ? { done: str(a.done), doneBy: str(a.doneBy) } : {}) }
  }
  return out
}

/** What the desk draws: the bookings nobody has answered, grouped by promotion, and the opt-outs still to do. */
export function promoView(saved: PromoSaved, answers: PromoAnswers, today: string): PromoView {
  const all = Object.values(answers)
  const groups = new Map<string, PromoGroup>()
  for (const r of saved.rows) {
    if (answers[r.id] || !inWindow(r, today)) continue
    const key = promoKey(r.channel, r.promo)
    let g = groups.get(key)
    if (!g) {
      const last = all.filter(a => a.key === key).sort((a, b) => b.at.localeCompare(a.at))[0]
      const first = saved.first[key] || ''
      g = { key, channel: r.channel, promo: r.promo, lines: [], off: 0, isNew: !!first && first >= addDays(today, -NEW_DAYS), back: 0, said: last ? { v: last.v, by: last.by, day: last.at.slice(0, 10) } : null }
      groups.set(key, g)
    }
    // Opted out on this listing on an earlier day, and a booking made after that still has it.
    const back = all.some(a => a.v === 'optout' && !!a.done && a.key === key && a.listingId === r.listingId && r.booked > str(a.done).slice(0, 10))
    g.lines.push({ ...r, back }); if (back) g.back++
    g.off += r.off || 0
  }
  const list = Array.from(groups.values())
  for (const g of list) { g.off = Math.round(g.off); g.lines.sort((a, b) => Number(b.back) - Number(a.back) || b.booked.localeCompare(a.booked) || a.unit.localeCompare(b.unit, undefined, { numeric: true })) }
  // Still landing after an opt-out first, then a promotion never seen before, then the most dollars.
  list.sort((a, b) => Number(b.back > 0) - Number(a.back > 0) || Number(b.isNew) - Number(a.isNew) || b.off - a.off || b.lines.length - a.lines.length || a.key.localeCompare(b.key))

  const outs = new Map<string, OptOut>()
  for (const [id, a] of Object.entries(answers)) {
    if (a.v !== 'optout' || a.done) continue
    let o = outs.get(a.key)
    if (!o) { o = { key: a.key, channel: a.channel, promo: a.promo, units: [], ids: [], by: a.by, day: a.at.slice(0, 10) }; outs.set(a.key, o) }
    o.ids.push(id)
    if (a.unit && !o.units.includes(a.unit)) o.units.push(a.unit)
    if (a.at.slice(0, 10) < o.day) { o.day = a.at.slice(0, 10); o.by = a.by }
  }
  const optouts = Array.from(outs.values())
  for (const o of optouts) o.units.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  optouts.sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key))
  return { at: saved.at, error: saved.error, waiting: list.reduce((n, g) => n + g.lines.length, 0), off: list.reduce((n, g) => n + g.off, 0), groups: list, optouts }
}

/** Save an answer on these bookings. Only bookings on the desk can be answered; `null` takes an answer back. */
export function answer(answers: PromoAnswers, rows: PromoRow[], ids: string[], v: Answer | null, by: string, nowIso: string): { next: PromoAnswers; changed: number } {
  const next = { ...answers }
  let changed = 0
  const byId = new Map(rows.map(r => [r.id, r]))
  for (const id of ids.slice(0, MAX_IDS)) {
    if (v === null) { if (next[id]) { delete next[id]; changed++ } continue }
    const r = byId.get(id); if (!r) continue
    next[id] = { v, by, at: nowIso, key: promoKey(r.channel, r.promo), channel: r.channel, promo: r.promo, listingId: r.listingId, unit: r.unit }
    changed++
  }
  return { next: prune(next, nowIso), changed }
}
/** The opt-out was made on the booking site: these bookings leave "To opt out". */
export function optOutDone(answers: PromoAnswers, ids: string[], by: string, nowIso: string): { next: PromoAnswers; changed: number } {
  const next = { ...answers }
  let changed = 0
  for (const id of ids.slice(0, MAX_IDS)) {
    const a = next[id]; if (!a || a.v !== 'optout' || a.done) continue
    next[id] = { ...a, done: nowIso, doneBy: by }; changed++
  }
  return { next: prune(next, nowIso), changed }
}
/** Old answers go; an opt-out nobody has done yet stays however old it is. */
export function prune(answers: PromoAnswers, nowIso: string): PromoAnswers {
  const from = addDays(nowIso.slice(0, 10), -ANSWER_DAYS)
  const out: PromoAnswers = {}
  for (const [id, a] of Object.entries(answers)) if (a.at.slice(0, 10) >= from || (a.v === 'optout' && !a.done)) out[id] = a
  return out
}

/** Where a promotion is switched off. Lighthouse cannot do it: no site hands its promotions to Guesty. */
export function whereToOptOut(channel: string): string {
  if (channel === 'Expedia') return 'in Expedia Partner Central'
  if (channel === 'Booking.com') return 'in the Booking.com extranet'
  return 'on ' + channel
}
