// LIVE CARRIER QUOTE, the pure part (Jon 2026-12-17: "build a model that goes wherever it has to go to get an actual
// quoted price ... and add a 20% buffer"). lib/ship-quote.ts asks Shippo (USPS, UPS, FedEx in one call) for the real
// rates for this parcel, from our office to the guest's address; this file builds the request, picks the rate, and
// adds the markup. No imports, so the plain-node tests load it (lib/__tests__/ship-quote.test.mjs).

export type QuoteAddr = { name?: string; street: string; unit?: string; city: string; state: string; zip: string; country: string }
export type CarrierRate = { provider: string; service: string; amount: number; currency: string; days: number | null; rateId: string }
export type LiveQuote = {
  ok: true; live: true; provider: string; service: string; days: number | null; postage: number
  markupPct: number; markup: number; total: number; others: { provider: string; service: string; amount: number; days: number | null }[]
}
export type QuoteFail = { ok: false; reason: string; setup?: boolean }

// Where a parcel leaves from, by the item's market: the market supply hubs (supply_hubs; Miami = 17 West, Broward and
// North = Eden, Palm Beach = Capri), addresses as in Guesty. The setting lost_found_shipping.from[market] overrides one.
export const HUB_FROM: Record<string, QuoteAddr> = {
  Miami: { name: 'Stay Hospitality', street: '1220 17th Street', city: 'Miami Beach', state: 'FL', zip: '33139', country: 'US' },
  Broward: { name: 'Stay Hospitality', street: '3020 Seville Street', city: 'Fort Lauderdale', state: 'FL', zip: '33304', country: 'US' },
  North: { name: 'Stay Hospitality', street: '3020 Seville Street', city: 'Fort Lauderdale', state: 'FL', zip: '33304', country: 'US' },
  'Palm Beach': { name: 'Stay Hospitality', street: '905 North Federal Highway', city: 'Lake Worth Beach', state: 'FL', zip: '33460', country: 'US' },
}
/** The ship-from for an item's market: the saved override, else the hub, else Miami. */
export function shipFrom(market: string | null | undefined, overrides: Record<string, any> | null | undefined): QuoteAddr {
  const m = s(market)
  const o = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides[m] : null
  if (o && s(o.street)) return { name: s(o.name) || 'Stay Hospitality', street: s(o.street), unit: s(o.unit), city: s(o.city), state: s(o.state), zip: s(o.zip), country: s(o.country) || 'US' }
  return HUB_FROM[m] || HUB_FROM.Miami
}

const r2 = (n: number) => Math.round(n * 100) / 100
const s = (v: any) => (v == null ? '' : String(v)).trim()

/** Shippo wants a 2-letter country. Blank and the usual US spellings → US. */
export function countryCode(c: string): string {
  const t = s(c).toLowerCase().replace(/\./g, '')
  if (!t || /^(us|usa|united states( of america)?)$/.test(t)) return 'US'
  if (/^[a-z]{2}$/.test(t)) return t.toUpperCase()
  const MAP: Record<string, string> = { canada: 'CA', mexico: 'MX', 'united kingdom': 'GB', uk: 'GB', england: 'GB', germany: 'DE', france: 'FR', spain: 'ES', italy: 'IT', brazil: 'BR', colombia: 'CO', argentina: 'AR', 'puerto rico': 'PR', netherlands: 'NL', ireland: 'IE', australia: 'AU', israel: 'IL', venezuela: 'VE', peru: 'PE', chile: 'CL' }
  return MAP[t] || ''
}

/** Why an address can't be quoted yet, or '' when it can. */
export function addrProblem(a: QuoteAddr | null | undefined, who: 'from' | 'to'): string {
  if (!a) return who === 'from' ? 'The office address we ship from is not set yet.' : 'Add the ship-to address first.'
  const cc = countryCode(a.country)
  if (!cc) return 'The country "' + a.country + '" is not recognised — use the 2-letter code (for example CA, GB).'
  if (!s(a.street)) return who === 'from' ? 'The office address needs a street.' : 'The ship-to address needs a street.'
  if (cc === 'US' && !/^\d{5}(-\d{4})?$/.test(s(a.zip))) return who === 'from' ? 'The office address needs a ZIP.' : 'The ship-to address needs a ZIP.'
  if (!s(a.city)) return who === 'from' ? 'The office address needs a city.' : 'The ship-to address needs a city.'
  return ''
}

function shippoAddr(a: QuoteAddr, fallbackName: string) {
  return { name: s(a.name) || fallbackName, street1: s(a.street), street2: s(a.unit), city: s(a.city), state: s(a.state), zip: s(a.zip), country: countryCode(a.country) }
}

/** The body for Shippo's POST /shipments/ (async false → the rates come back in the answer). */
export function shippoShipment(o: { from: QuoteAddr; to: QuoteAddr; lbs: number; dims: [number, number, number] }) {
  const [l, w, h] = o.dims
  return {
    address_from: shippoAddr(o.from, 'Stay Hospitality'),
    address_to: shippoAddr(o.to, 'Guest'),
    parcels: [{ length: String(l), width: String(w), height: String(h), distance_unit: 'in', weight: String(r2(Math.max(0.1, o.lbs))), mass_unit: 'lb' }],
    async: false,
  }
}

/** Shippo's rates → our shape, USD only, real amounts only. */
export function readRates(j: any): CarrierRate[] {
  const rows: any[] = Array.isArray(j?.rates) ? j.rates : []
  const out: CarrierRate[] = []
  for (const r of rows) {
    const amount = Number(r?.amount)
    if (!Number.isFinite(amount) || amount <= 0) continue
    if (s(r?.currency).toUpperCase() !== 'USD') continue
    const days = Number(r?.estimated_days)
    out.push({ provider: s(r?.provider) || 'Carrier', service: s(r?.servicelevel?.name) || s(r?.servicelevel?.token) || 'Service', amount: r2(amount), currency: 'USD', days: Number.isFinite(days) && days > 0 ? days : null, rateId: s(r?.object_id) })
  }
  return out.sort((a, b) => a.amount - b.amount || (a.days ?? 99) - (b.days ?? 99))
}

/** The cheapest real rate + our markup = what the guest pays. The next two cheapest are kept to show. */
export function quoteFromRates(rates: CarrierRate[], markupPct: number): LiveQuote | QuoteFail {
  if (!rates.length) return { ok: false, reason: 'No carrier returned a price for this address and parcel — check the address, or use the USPS calculator.' }
  const best = rates[0]
  const pct = Number.isFinite(markupPct) && markupPct >= 0 ? markupPct : 20
  const markup = r2(best.amount * pct / 100)
  return {
    ok: true, live: true, provider: best.provider, service: best.service, days: best.days, postage: best.amount,
    markupPct: pct, markup, total: r2(best.amount + markup),
    others: rates.slice(1, 3).map(r => ({ provider: r.provider, service: r.service, amount: r.amount, days: r.days })),
  }
}

/** One history line for a live quote. No address, no ZIP (every login reads history). */
export function quoteHistoryLine(q: LiveQuote, pkgLabel: string, lbs: number): string {
  return '$' + q.postage.toFixed(2) + ' ' + q.provider + ' ' + q.service + ' (' + pkgLabel + ', ' + lbs + ' lb) + ' + q.markupPct + '% for our time $' + q.markup.toFixed(2) + ' = $' + q.total.toFixed(2) + ' — live carrier quote'
}
