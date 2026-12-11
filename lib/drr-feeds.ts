// THE DRR'S LIVE API, TURNED INTO LIGHTHOUSE'S REV_* ROWS (Data Analyst + Eric's walkthrough, 2026-12-10).
//
// Eric's DRR serves JSON from sync-csv, not CSV. Reservation exports ('current', 'official-prior', 'eom') wrap
// the CSV as {csv:[string]}; 'snapshots' is {snapshots:[...]}; budgets and the pace log are documents.
// Pure, no imports, so the plain-node tests load it (lib/__tests__/drr-feeds.test.mjs). Read-only: nothing here
// ever writes to the DRR.
//
// THE DRR'S RULES (walkthrough Part C), followed when unit-month is computed from a reservation export:
//   - accommodation lands on the night stayed: a stay crossing a month is split by night
//   - cleaning and fees go whole to the check-in month, never split
//   - a closed month's actual is that month's 'eom' export; current and future months come from 'current'
// Occupancy needs the unit roster as its denominator, so it is NOT computed per unit here.

export type Row = Record<string, string>

/** The CSV string inside {csv:[string]}, if that is what the response is. */
export function csvOf(j: any): string | null {
  return j && Array.isArray(j.csv) && typeof j.csv[0] === 'string' ? j.csv[0] : null
}

/** An array of records inside a JSON document: {snapshots:[...]}, {rows:[...]}, or the only array of objects. */
export function recordsOf(j: any): any[] | null {
  if (Array.isArray(j)) return j
  if (!j || typeof j !== 'object') return null
  for (const k of ['snapshots', 'rows', 'data', 'results', 'history', 'units', 'roster', 'listings']) if (Array.isArray(j[k])) return j[k]
  const arrays = Object.keys(j).filter(k => Array.isArray(j[k]) && j[k].length && typeof j[k][0] === 'object')
  return arrays.length === 1 ? j[arrays[0]] : null
}

// ---- dates (ET calendar days, as the DRR writes them) ----

/** "2026-12-03", "2026-12-03T15:00:00Z", "12/03/2026" → "2026-12-03" */
export function dayOf(v: string): string | null {
  const s = String(v || '').trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return null
}
const addDay = (d: string) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10) }
/** Each night of a stay, by its date: check-in 12-30, check-out 01-02 → 12-30, 12-31, 01-01. At most 400. */
export function nightsOf(checkIn: string, checkOut: string): string[] {
  const a = dayOf(checkIn), b = dayOf(checkOut)
  if (!a || !b || b <= a) return []
  const out: string[] = []
  for (let d = a; d < b && out.length < 400; d = addDay(d)) out.push(d)
  return out
}
export const money = (v: string | undefined): number => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'))
  return Number.isFinite(n) ? n : 0
}
const r2 = (n: number) => Math.round(n * 100) / 100

export type UnitMonth = {
  listing: string; month: string
  nights_sold: number; check_ins: number; reservations: number
  gross_accom: number; net_accom: number; gross_cleaning: number
  gross_adr: number | null; net_adr: number | null
  fees: Record<string, number>
}

/**
 * Unit-month from a reservation export (rows keyed by normKey: listing, check_in, check_out, accommodation_fare,
 * net_accommodation_fare, cleaning_fare, fee_*). `keep(month)` says which months to return.
 */
export function unitMonthsFromReservations(rows: Row[], keep: (month: string) => boolean): UnitMonth[] {
  const by = new Map<string, UnitMonth>()
  const cell = (listing: string, month: string) => {
    const k = listing + '|' + month
    let u = by.get(k)
    if (!u) { u = { listing, month, nights_sold: 0, check_ins: 0, reservations: 0, gross_accom: 0, net_accom: 0, gross_cleaning: 0, gross_adr: null, net_adr: null, fees: {} }; by.set(k, u) }
    return u
  }
  for (const r of rows) {
    const listing = String(r.listing || '').trim()
    if (!listing) continue
    const nights = nightsOf(r.check_in, r.check_out)
    if (!nights.length) continue
    const gross = money(r.accommodation_fare), net = money(r.net_accommodation_fare)
    for (const d of nights) {
      const m = d.slice(0, 7); if (!keep(m)) continue
      const u = cell(listing, m)
      u.nights_sold += 1; u.gross_accom += gross / nights.length; u.net_accom += net / nights.length
    }
    const inMonth = nights[0].slice(0, 7)
    if (keep(inMonth)) {
      const u = cell(listing, inMonth)
      u.check_ins += 1; u.reservations += 1; u.gross_cleaning += money(r.cleaning_fare)
      for (const k of Object.keys(r)) if (/^fee_/.test(k) && k !== 'fee_detail') u.fees[k] = r2((u.fees[k] || 0) + money(r[k]))
    }
  }
  const out = Array.from(by.values())
  for (const u of out) {
    u.gross_accom = r2(u.gross_accom); u.net_accom = r2(u.net_accom); u.gross_cleaning = r2(u.gross_cleaning)
    u.gross_adr = u.nights_sold ? r2(u.gross_accom / u.nights_sold) : null
    u.net_adr = u.nights_sold ? r2(u.net_accom / u.nights_sold) : null
  }
  return out.sort((a, b) => (a.listing + a.month).localeCompare(b.listing + b.month))
}

// ---- budget (pnl-baseline) ----

const YM = /^\d{4}-\d{2}$/
/** The first object, searched depth-first, whose keys are mostly YYYY-MM months. */
export function monthsMap(j: any, depth = 0): Record<string, any> | null {
  if (!j || typeof j !== 'object' || Array.isArray(j) || depth > 4) return null
  const ks = Object.keys(j)
  if (ks.length && ks.filter(k => YM.test(k)).length >= Math.max(1, ks.length / 2)) return j
  if (j.months && typeof j.months === 'object') { const m = monthsMap(j.months, depth + 1); if (m) return m }
  for (const k of ks) { const m = monthsMap(j[k], depth + 1); if (m) return m }
  return null
}
const n = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

export type BudgetRow = { month: string; scope: string; version: string; nights_sold: number | null; occupancy: number | null; adr: number | null; net_accom: number | null; mgmt_fee: number | null; net_cleaning: number | null; other_revenue: number | null; total: number | null }
/** A locked budget: one portfolio row per month (dash + income), and one row per building from drivers. */
export function budgetRows(doc: any, version: string): BudgetRow[] {
  const months = monthsMap(doc); if (!months) return []
  const out: BudgetRow[] = []
  for (const m of Object.keys(months).filter(k => YM.test(k)).sort()) {
    const x = months[m] || {}
    const dash = x.dash || {}, sec = x.sec || {}
    out.push({ month: m, scope: 'portfolio', version, nights_sold: null, occupancy: null, adr: null, net_accom: n(dash.net), mgmt_fee: n(dash.mgmtFee), net_cleaning: n(dash.netClean), other_revenue: n(dash.other), total: n(sec.income) })
    const drivers = x.drivers && typeof x.drivers === 'object' ? x.drivers : {}
    for (const b of Object.keys(drivers)) {
      const d = drivers[b] || {}
      out.push({ month: m, scope: 'building:' + b, version, nights_sold: n(d.nights), occupancy: n(d.occ), adr: n(d.adr), net_accom: n(d.net), mgmt_fee: null, net_cleaning: n(d.clean), other_revenue: null, total: null })
    }
  }
  return out
}

export type PnlLine = { month: string; account: string; kind: string; amount: number }
/** Dollars by account per month: from a budget's months[m].accts, or a QuickBooks-actuals document. */
export function pnlLines(doc: any, kind: string, acctKey?: string): PnlLine[] {
  const months = monthsMap(doc); if (!months) return []
  const out: PnlLine[] = []
  for (const m of Object.keys(months).filter(k => YM.test(k)).sort()) {
    const src = acctKey ? (months[m] || {})[acctKey] : months[m]
    if (!src || typeof src !== 'object') continue
    for (const a of Object.keys(src)) { const v = n(src[a]); if (v != null && /^[\w:.-]{1,40}$/.test(a)) out.push({ month: m, account: a, kind, amount: v }) }
  }
  return out
}

/** The budget years the DRR has locked: pnl-baselines → budgets[].year. */
export function budgetYears(doc: any): number[] {
  const list = doc && Array.isArray(doc.budgets) ? doc.budgets : []
  return Array.from(new Set(list.map((b: any) => Number(b?.year)).filter((y: number) => y > 2000 && y < 2100))).sort() as number[]
}

// ---- projections (pace-log) ----

export type Projection = { month: string; scenario: string; net_accom: number | null; nights_sold: number | null; occupancy: number | null }
/** The newest pace-log entry: the live month's forecast (scenario 'base') and each forward month's booked so far ('booked'). */
export function paceProjections(doc: any): { asOf: string | null; rows: Projection[] } {
  const hist = doc && Array.isArray(doc.history) ? doc.history : []
  const last = hist[hist.length - 1]
  if (!last) return { asOf: null, rows: [] }
  const asOf = dayOf(String(last.date || last.day || last.at || '')) || null
  const rows: Projection[] = []
  const live = last.live || null
  if (live) {
    const y = Number(live.Y), mo = Number(live.M)
    const month = asOf ? asOf.slice(0, 7) : y > 2000 && mo >= 1 && mo <= 12 ? `${y}-${String(mo).padStart(2, '0')}` : ''
    if (month) rows.push({ month, scenario: 'base', net_accom: n(live.fcNetAccom), nights_sold: null, occupancy: n(live.fcOcc) })
  }
  const fwd = last.forward && typeof last.forward === 'object' ? last.forward : {}
  for (const m of Object.keys(fwd).filter(k => YM.test(k)).sort()) rows.push({ month: m, scenario: 'booked', net_accom: n(fwd[m]?.netAccom), nights_sold: n(fwd[m]?.nights), occupancy: null })
  return { asOf, rows }
}

// ---- plan documents, landed raw for Data (Dana 12-11: 2027 EBITDA forecast, KPIs, expense true-ups) ----

/**
 * From the pnl-baselines list: the locked budget key for `year` (pnl-budget-YYYY) when the DRR lists it, and the
 * newest forecast snap (pnl-fcst-snap-YYYY-MM). Keys are found anywhere in the list document, so a change in
 * its shape doesn't lose them.
 */
export function planDocKeys(listDoc: any, year: number): { budget: string | null; fcstSnap: string | null } {
  let text = ''
  try { text = JSON.stringify(listDoc ?? null) } catch { text = '' }
  const budgetKey = 'pnl-budget-' + year
  const budget = new RegExp('"' + budgetKey + '"').test(text) ? budgetKey : null
  const snaps = Array.from(new Set(text.match(/pnl-fcst-snap-\d{4}-\d{2}(?![\d-])/g) || [])).sort()
  return { budget, fcstSnap: snaps.length ? snaps[snaps.length - 1] : null }
}
