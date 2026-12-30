// CLEAN ORDER PER CLEANER (Jon 12-30: "it's a good option by default shouldn't have an order, but you should be able to
// order cleans if you want"; earlier "based on the cleaner ... some sort of number order"). Off by default: a cleaner's
// cleans show with no numbers. A supervisor turns ordering on for one cleaner and one day, starts from the suggested
// order (Hazel's tiers below) and moves cleans up or down by hand. What is saved is what shows; reset = back to off.
// Pure, no imports: lib/__tests__/clean-order.test.mjs. Store: app_settings clean_order (API /api/schedule/clean-order).
//
// Suggested order (Hazel 12-30):
//   0 in progress (pinned on top)
//   1 empty now (moved or carried over) with a guest arriving today, by arrival time
//   2 empty now, no arrival today (fills the time before checkouts)
//   3 same-day turns with the guest still in, by arrival, then the earlier checkout
//   4 no arrival today, by next check-in
//   5 late checkouts last
//   9 done (greyed, at the bottom)
// Same building stays together inside a tier.

export const CLEAN_ORDER_KEY = 'clean_order'
export type OrderClean = {
  listingId: string; unit: string; hub?: string | null
  sameDayTurn?: boolean; checkInTime?: string | null; checkOutTime?: string | null
  nextArrival?: string | null; movedFrom?: string | null; taskStatus?: string | null
}
const STD_OUT = '11:00', STD_IN = '16:00'
const hhmm = (x: unknown) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(x ?? '')); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null }
const t12 = (x: string) => { const [h, m] = x.split(':').map(Number); const hr = h % 12 || 12; return `${hr}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}` }
const dow = (iso: string) => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); return isNaN(+d) ? '' : d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) }
const dowEs = (iso: string) => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); return isNaN(+d) ? '' : d.toLocaleDateString('es-US', { weekday: 'long', timeZone: 'UTC' }) }
const isLate = (c: OrderClean) => { const o = hhmm(c.checkOutTime); return !!o && o > STD_OUT }

export function tierOf(c: OrderClean): number {
  if (c.taskStatus === 'completed') return 9
  if (c.taskStatus === 'in_progress') return 0
  const vacant = !!c.movedFrom
  if (vacant) return c.sameDayTurn ? 1 : 2
  if (isLate(c)) return 5
  return c.sameDayTurn ? 3 : 4
}
/** The plain reason shown next to the number (English, Spanish). */
export function reasonOf(c: OrderClean): { en: string; es: string } {
  const inT = hhmm(c.checkInTime) || STD_IN
  const arr = inT === STD_IN ? '4 PM (standard)' : t12(inT)
  const arrEs = inT === STD_IN ? '4 PM (normal)' : t12(inT)
  switch (tierOf(c)) {
    case 0: return { en: 'in progress', es: 'en curso' }
    case 1: return { en: `empty now${c.movedFrom ? ` (moved from ${dow(c.movedFrom)})` : ''}, guest arrives ${arr}`, es: `vacía${c.movedFrom ? ` (movida del ${dowEs(c.movedFrom)})` : ''}, llega huésped ${arrEs}` }
    case 2: return { en: `empty now${c.movedFrom ? ` (moved from ${dow(c.movedFrom)})` : ''}, no arrival today`, es: `vacía${c.movedFrom ? ` (movida del ${dowEs(c.movedFrom)})` : ''}, sin llegada hoy` }
    case 3: return { en: `same-day turn, guest arrives ${arr}`, es: `entrada el mismo día, llega huésped ${arrEs}` }
    case 4: return c.nextArrival ? { en: `no arrival today, next check-in ${dow(c.nextArrival)}`, es: `sin llegada hoy, próxima entrada el ${dowEs(c.nextArrival)}` } : { en: 'no arrival today', es: 'sin llegada hoy' }
    case 5: return { en: `late checkout ${t12(hhmm(c.checkOutTime) as string)}`, es: `salida tarde ${t12(hhmm(c.checkOutTime) as string)}` }
    default: return { en: 'done', es: 'lista' }
  }
}
/** The suggested order (Hazel's tiers), building kept together inside a tier. */
export function suggestOrder<T extends OrderClean>(cleans: T[]): T[] {
  const key = (c: T): (string | number)[] => {
    const t = tierOf(c)
    const arrival = hhmm(c.checkInTime) || STD_IN
    const out = hhmm(c.checkOutTime) || STD_OUT
    const next = String(c.nextArrival || '9999-12-31').slice(0, 10)
    const k1 = t === 1 || t === 3 ? arrival : t === 4 ? next : t === 5 ? out : ''
    const k2 = t === 3 ? out : ''
    return [t, k1, k2, String(c.hub || ''), c.unit]
  }
  return [...cleans].sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1 } return 0 })
}
/** A saved order applied to today's cleans: saved ones in their saved order, then any clean added since (suggested
 *  order), so a new clean is never lost. Done cleans keep their number but show greyed. */
export function applyOrder<T extends OrderClean>(cleans: T[], saved: string[] | null | undefined): { list: T[]; byHand: boolean } {
  if (!saved || !saved.length) return { list: cleans, byHand: false }
  const pos = new Map(saved.map((id, i) => [id, i]))
  const known = cleans.filter(c => pos.has(c.listingId)).sort((a, b) => (pos.get(a.listingId) as number) - (pos.get(b.listingId) as number))
  const added = suggestOrder(cleans.filter(c => !pos.has(c.listingId)))
  return { list: [...known, ...added], byHand: true }
}
/** Move one clean up (-1) or down (+1). */
export function moveIn(ids: string[], id: string, by: -1 | 1): string[] {
  const i = ids.indexOf(id), j = i + by
  if (i < 0 || j < 0 || j >= ids.length) return ids
  const out = ids.slice(); [out[i], out[j]] = [out[j], out[i]]
  return out
}

// ---- the store: { "YYYY-MM-DD": { "<Market>|<cleaner name>": { ids, by, at } } } ---------------------------------------
export type OrderEntry = { ids: string[]; by: string; at: string }
export type OrderStore = Record<string, Record<string, OrderEntry>>
export const MARKETS = ['Miami', 'Broward', 'North'] as const
export const entryKey = (market: string, cleaner: string) => `${market}|${String(cleaner || '').trim().replace(/\s+/g, ' ')}`
export const okCleaner = (n: unknown) => typeof n === 'string' && /^[A-Za-zÀ-ÿ' .-]{2,60}$/.test(n.trim())
export const okIds = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.length > 0 && ids.length <= 30 && ids.every(x => typeof x === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(x)) && new Set(ids).size === ids.length
export function readStore(raw: unknown): OrderStore {
  const out: OrderStore = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [d, v] of Object.entries(raw as any)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !v || typeof v !== 'object') continue
    for (const [k, e] of Object.entries(v as any)) if (e && okIds((e as any).ids)) (out[d] ||= {})[k] = { ids: (e as any).ids, by: String((e as any).by || ''), at: String((e as any).at || '') }
  }
  return out
}
/** Set (ids) or clear (null) one cleaner's order for one day; days before keepFrom are dropped. */
export function setEntry(store: OrderStore, date: string, key: string, ids: string[] | null, by: string, at: string, keepFrom: string): OrderStore {
  const out: OrderStore = {}
  for (const [d, v] of Object.entries(store)) if (d >= keepFrom) out[d] = { ...v }
  if (ids) (out[date] ||= {})[key] = { ids, by, at }
  else if (out[date]) { delete out[date][key]; if (!Object.keys(out[date]).length) delete out[date] }
  return out
}
