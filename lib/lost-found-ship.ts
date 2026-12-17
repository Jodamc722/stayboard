// THE SHIPPING ESTIMATE WITH OUR MARKUP (Jon, 2026-12-16: "Can you help get estimated cost with 20% markup for our
// time."). Lighthouse has no shipping-rate account (no Shippo, EasyPost or carrier API key; the page only links to the
// USPS calculator), so this is a BUILT-IN ESTIMATE, and the page says so: USPS Ground Advantage retail prices, rounded,
// by weight and zone. The zone comes from the distance between South Florida (where every item is held) and the
// destination ZIP's area. The team picks the package (envelope, small / medium / large box), can change the weight,
// and the markup for our time (a setting, 20% unless changed) goes on top: postage + markup = what the guest pays.
// The exact price is still on postcalc.usps.com — the page keeps that link.
// Pure, no imports, so the plain-node tests load it (lib/__tests__/lost-found-ship.test.mjs).

export const DEFAULT_MARKUP_PCT = 20
export const MARKUP_SETTING_KEY = 'lost_found_shipping'

export type PackageKey = 'envelope' | 'small' | 'medium' | 'large'
export const PACKAGES: { key: PackageKey; label: string; hint: string; lbs: number; dims: [number, number, number] }[] = [
  { key: 'envelope', label: 'Small envelope', hint: 'padded mailer — glasses, chargers, jewellery, cards', lbs: 0.5, dims: [10, 7, 1] },
  { key: 'small', label: 'Small box', hint: 'shoebox size — a phone, a toiletry bag, a pair of shoes', lbs: 2, dims: [9, 6, 4] },
  { key: 'medium', label: 'Medium box', hint: 'a jacket, a few clothes, a laptop', lbs: 5, dims: [12, 10, 6] },
  { key: 'large', label: 'Large box', hint: 'bulky — a coat, boots, a small bag', lbs: 10, dims: [18, 14, 8] },
]

// Where the parcel leaves from: South Florida (Miami / Broward, the Lost and Found office).
const ORIGIN = { lat: 26.0, lng: -80.2 }

// Rough population centres per state, and the Florida ZIP areas on their own (a ZIP in Jacksonville is a different
// zone from one in Fort Lauderdale).
const CENTER: Record<string, [number, number]> = {
  AL: [33.0, -86.8], AK: [61.2, -149.9], AZ: [33.5, -112.0], AR: [34.8, -92.3], CA: [35.5, -119.5], CO: [39.7, -105.0], CT: [41.6, -72.7], DE: [39.4, -75.6],
  DC: [38.9, -77.0], GA: [33.7, -84.4], HI: [21.3, -157.9], ID: [43.6, -116.2], IL: [41.6, -88.2], IN: [39.8, -86.2], IA: [41.8, -93.1], KS: [38.5, -97.0],
  KY: [38.0, -85.3], LA: [30.4, -91.2], ME: [44.0, -70.0], MD: [39.1, -76.7], MA: [42.3, -71.4], MI: [42.7, -84.0], MN: [44.9, -93.3], MS: [32.3, -90.0],
  MO: [38.6, -91.8], MT: [46.3, -110.0], NE: [41.0, -97.0], NV: [36.6, -115.5], NH: [43.0, -71.5], NJ: [40.3, -74.5], NM: [35.1, -106.6], NY: [41.5, -74.5],
  NC: [35.6, -79.4], ND: [47.0, -98.5], OH: [40.2, -82.8], OK: [35.6, -97.0], OR: [44.9, -122.8], PA: [40.4, -77.0], RI: [41.8, -71.4], SC: [34.0, -81.0],
  SD: [44.0, -99.0], TN: [35.9, -86.5], TX: [31.0, -97.3], UT: [40.6, -111.9], VT: [44.3, -72.8], VA: [37.8, -77.5], WA: [47.4, -122.0], WV: [38.6, -80.9],
  WI: [43.6, -89.0], WY: [42.5, -106.5], PR: [18.4, -66.1], VI: [18.3, -64.9],
}
const FL: [number, number, [number, number]][] = [
  [320, 322, [30.3, -81.7]], [323, 323, [30.4, -84.3]], [324, 325, [30.4, -86.9]], [326, 326, [29.6, -82.3]], [327, 329, [28.5, -81.4]],
  [330, 333, [26.0, -80.2]], [334, 334, [26.7, -80.1]], [335, 338, [27.9, -82.4]], [339, 339, [26.6, -81.9]], [341, 341, [26.2, -81.8]],
  [342, 342, [27.3, -82.5]], [344, 344, [29.2, -82.1]], [346, 346, [28.3, -82.7]], [347, 347, [28.5, -81.4]], [349, 349, [27.4, -80.3]],
]
// ZIP3 → state (USPS prefix ranges), the subset the zone needs. [from, to, state]
const ZIP3: [number, number, string][] = [
  [5, 5, 'NY'], [6, 7, 'PR'], [8, 8, 'VI'], [9, 9, 'PR'], [10, 27, 'MA'], [28, 29, 'RI'], [30, 38, 'NH'], [39, 49, 'ME'], [50, 54, 'VT'], [55, 55, 'MA'],
  [56, 59, 'VT'], [60, 69, 'CT'], [70, 89, 'NJ'], [100, 149, 'NY'], [150, 196, 'PA'], [197, 199, 'DE'], [200, 200, 'DC'], [201, 201, 'VA'], [202, 205, 'DC'],
  [206, 219, 'MD'], [220, 246, 'VA'], [247, 268, 'WV'], [270, 289, 'NC'], [290, 299, 'SC'], [300, 319, 'GA'], [320, 339, 'FL'], [341, 349, 'FL'],
  [350, 369, 'AL'], [370, 385, 'TN'], [386, 397, 'MS'], [398, 399, 'GA'], [400, 427, 'KY'], [430, 459, 'OH'], [460, 479, 'IN'], [480, 499, 'MI'],
  [500, 528, 'IA'], [530, 549, 'WI'], [550, 567, 'MN'], [569, 569, 'DC'], [570, 577, 'SD'], [580, 588, 'ND'], [590, 599, 'MT'], [600, 629, 'IL'],
  [630, 658, 'MO'], [660, 679, 'KS'], [680, 693, 'NE'], [700, 714, 'LA'], [716, 729, 'AR'], [730, 749, 'OK'], [750, 799, 'TX'], [800, 816, 'CO'],
  [820, 831, 'WY'], [832, 838, 'ID'], [840, 847, 'UT'], [850, 865, 'AZ'], [870, 884, 'NM'], [885, 885, 'TX'], [889, 898, 'NV'], [900, 961, 'CA'],
  [967, 968, 'HI'], [970, 979, 'OR'], [980, 994, 'WA'], [995, 999, 'AK'],
]

/** Where a US ZIP is, roughly: its state and a point to measure the distance to. Null for a ZIP we cannot place. */
export function zipPlace(zip: string): { state: string; lat: number; lng: number } | null {
  const m = /^(\d{3})\d{2}(?:-\d{4})?$/.exec(String(zip || '').trim())
  if (!m) return null
  const n = Number(m[1])
  const fl = FL.find(([a, b]) => n >= a && n <= b)
  if (fl) return { state: 'FL', lat: fl[2][0], lng: fl[2][1] }
  const z = ZIP3.find(([a, b]) => n >= a && n <= b)
  const c = z ? CENTER[z[2]] : null
  return z && c ? { state: z[2], lat: c[0], lng: c[1] } : null
}

export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** USPS zone by distance (1 ≤50 mi … 8 >1800 mi); Alaska, Hawaii and the territories are zone 9. */
export function zoneFor(miles: number, state = ''): number {
  if (/^(AK|HI|PR|VI|GU|AS|MP)$/.test(state)) return 9
  return miles <= 50 ? 1 : miles <= 150 ? 2 : miles <= 300 ? 3 : miles <= 600 ? 4 : miles <= 1000 ? 5 : miles <= 1400 ? 6 : miles <= 1800 ? 7 : 8
}

// USPS Ground Advantage retail, rounded (2025–26 price list). Columns: zones 1–2, 3, 4, 5, 6, 7, 8, 9.
const RATES: [number, number[]][] = [
  [0.5, [6.20, 6.30, 6.45, 6.60, 6.75, 6.90, 7.20, 7.20]],
  [1, [7.75, 7.95, 8.25, 8.75, 9.25, 9.85, 10.50, 10.50]],
  [2, [9.25, 9.65, 10.25, 11.40, 12.65, 13.85, 15.10, 15.10]],
  [3, [10.05, 10.55, 11.40, 13.10, 15.10, 16.85, 18.85, 18.85]],
  [5, [11.95, 12.75, 14.20, 17.10, 20.65, 23.65, 26.80, 26.80]],
  [10, [16.10, 18.25, 21.90, 28.10, 35.35, 41.50, 47.70, 47.70]],
  [15, [21.10, 24.40, 29.75, 39.15, 49.95, 59.10, 68.30, 68.30]],
  [20, [25.30, 29.65, 36.65, 48.90, 63.20, 75.10, 87.15, 87.15]],
  [30, [32.75, 39.10, 49.35, 66.80, 87.40, 104.45, 121.60, 121.60]],
  [70, [60.00, 75.00, 98.00, 135.00, 180.00, 215.00, 250.00, 250.00]],
]
/** Postage for a weight (lb) and zone, from the table. Null above 70 lb. */
export function postageFor(lbs: number, zone: number): number | null {
  const row = RATES.find(([w]) => lbs <= w + 1e-9)
  if (!row) return null
  const col = Math.max(0, Math.min(7, (zone <= 2 ? 0 : zone - 2)))
  return row[1][col]
}

/** A box over one cubic foot is charged by its size (L×W×H / 166) when that is more than it weighs. */
export function billableLbs(lbs: number, dims: [number, number, number] | null | undefined): number {
  const w = Math.max(0.1, Number(lbs) || 0)
  if (!dims) return w
  const vol = dims[0] * dims[1] * dims[2]
  return vol > 1728 ? Math.max(w, Math.ceil(vol / 166)) : w
}

const r2 = (n: number) => Math.round(n * 100) / 100
export function cleanMarkup(v: any): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 && n <= 200 ? r2(n) : DEFAULT_MARKUP_PCT
}

export type ShipEstimate = {
  ok: true; zip: string; state: string; miles: number; zone: number; pkg: PackageKey; lbs: number; billable: number
  postage: number; markupPct: number; markup: number; total: number; source: 'built-in USPS Ground Advantage estimate'
}
export type EstimateFail = { ok: false; reason: string }

/** The estimate for one item: postage by package and destination, our markup, and the total to charge the guest. */
export function estimateShipping(o: { zip: string; country?: string; pkg: PackageKey; lbs?: number | null; markupPct?: number | null }): ShipEstimate | EstimateFail {
  const country = String(o.country || '').trim().toLowerCase().replace(/\./g, '')
  if (country && !/^(us|usa|united states( of america)?)$/.test(country)) return { ok: false, reason: 'Shipping abroad is not in the built-in estimate — get the price on the USPS calculator.' }
  const zip = String(o.zip || '').trim()
  if (!/^\d{5}(-\d{4})?$/.test(zip)) return { ok: false, reason: 'Add the ship-to ZIP code to estimate.' }
  const place = zipPlace(zip)
  if (!place) return { ok: false, reason: 'ZIP ' + zip + ' is not in the estimate table (military or an unusual ZIP) — use the USPS calculator.' }
  const p = PACKAGES.find(x => x.key === o.pkg) || PACKAGES[1]
  const lbs = o.lbs != null && Number(o.lbs) > 0 ? r2(Number(o.lbs)) : p.lbs
  const billable = billableLbs(lbs, p.dims)
  const miles = Math.round(milesBetween(ORIGIN, place))
  const zone = zoneFor(miles, place.state)
  const postage = postageFor(billable, zone)
  if (postage == null) return { ok: false, reason: 'Over 70 lb — too heavy for the estimate; get a freight quote.' }
  const markupPct = o.markupPct == null ? DEFAULT_MARKUP_PCT : cleanMarkup(o.markupPct)
  const markup = r2(postage * markupPct / 100)
  return { ok: true, zip, state: place.state, miles, zone, pkg: p.key, lbs, billable, postage, markupPct, markup, total: r2(postage + markup), source: 'built-in USPS Ground Advantage estimate' }
}

/** The destination ZIP at the end of a ship_to line ("…, Austin, TX 78701" → "78701"). */
export function zipFromShipTo(line: string | null | undefined): string {
  const m = String(line || '').match(/\b\d{5}(?:-\d{4})?\b(?!.*\b\d{5}\b)/)
  return m ? m[0] : ''
}
