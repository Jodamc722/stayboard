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

export type BudgetRow = { month: string; scope: string; version: string; nights_sold: number | null; occupancy: number | null; adr: number | null; net_accom: number | null; mgmt_fee: number | null; net_cleaning: number | null; other_revenue: number | null; total: number | null; raw?: any }
/** A locked budget: one portfolio row per month (dash + income), and one row per building from drivers. */
export function budgetRows(doc: any, version: string): BudgetRow[] {
  const months = monthsMap(doc); if (!months) return []
  const out: BudgetRow[] = []
  for (const m of Object.keys(months).filter(k => YM.test(k)).sort()) {
    const x = months[m] || {}
    const dash = x.dash || {}, sec = x.sec || {}
    const drivers = x.drivers && typeof x.drivers === 'object' ? x.drivers : {}
    // KPIs (Dana 12-11): the dash's own nights/occ/adr when it has them, else summed from the building drivers.
    const k = budgetPortfolioKpis(drivers)
    const occ = n(dash.occ ?? dash.occupancy)
    const accts = x.accts && typeof x.accts === 'object' ? Object.keys(x.accts).map(a => ({ account: a, amount: n(x.accts[a]) || 0 })) : []
    const derived = accts.length ? gpNoi(accts) : null
    out.push({ month: m, scope: 'portfolio', version, nights_sold: n(dash.nights ?? dash.nightsSold) ?? k.nights_sold, occupancy: occ != null && occ > 1 ? occ / 100 : occ ?? k.occupancy, adr: n(dash.adr) ?? k.adr, net_accom: n(dash.net), mgmt_fee: n(dash.mgmtFee), net_cleaning: n(dash.netClean), other_revenue: n(dash.other), total: n(sec.income),
      raw: { dash, sec, derived } })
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

// ---- mapping fixes (Dana 12-11, first live sync) ----

/** A field the DRR serves either as JSON or as a JSON string (sync-csv stringifies nested fields). */
export function jsonField(v: any): any {
  if (typeof v !== 'string') return v ?? null
  const t = v.trim(); if (!t || (t[0] !== '{' && t[0] !== '[')) return null
  try { return JSON.parse(t) } catch { return null }
}

/** The DRR's short listing name: the part of "17WEST - 410 - 2BR / 17West Bright 2BR | …" before " / ". */
export function shortListing(name: string): string {
  return String(name || '').split(' / ')[0].trim()
}

export type RosterUnit = { name: string; listingId: string | null; status: string | null; building: string | null; since?: string | null }
/** unit-roster → units by short name (lower-case key). units is an object keyed by the short name, often stringified. */
export function rosterUnits(row: any): Map<string, RosterUnit> {
  const out = new Map<string, RosterUnit>()
  const u = jsonField(row && row.units)
  if (!u || typeof u !== 'object' || Array.isArray(u)) return out
  for (const name of Object.keys(u)) {
    const x = u[name] || {}
    out.set(name.trim().toLowerCase(), { name, listingId: x.listingId ? String(x.listingId) : null, status: x.status ? String(x.status) : null, building: x.building ? String(x.building) : null, since: /^\d{4}-\d{2}$/.test(String(x.since || '')) ? String(x.since) : null })
  }
  return out
}

/**
 * The Guesty listing id for a DRR listing name: the roster's listingId first, then a Guesty nickname match on the
 * short name, then on the full name. null when nothing matches (the row stays keyed "name:<listing>").
 */
export function listingIdFor(name: string, roster: Map<string, RosterUnit>, nicknames: Map<string, string>): string | null {
  const short = shortListing(name).toLowerCase(), full = String(name || '').trim().toLowerCase()
  return roster.get(short)?.listingId || nicknames.get(short) || nicknames.get(full) || null
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return y && m ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 0
}

/** Nights available for a roster unit in a month: the whole month when the roster says live, else null (unknown). */
export function nightsAvailable(unit: RosterUnit | undefined, month: string): number | null {
  return unit && /^live$/i.test(unit.status || '') ? daysInMonth(month) : null
}

/**
 * QuickBooks actuals ('pnl' feed, qb-actuals-year doc): accounts {code: {label, byMonth: {"1": amount}}} plus year.
 * Returns account names by code and the monthly lines (kind 'actual').
 */
const QB_SECTIONS: Record<string, string> = { 'income': '4000', 'cost of goods sold': '5000', 'expenses': '6000', 'other income': '7000', 'other expenses': '8000' }

/** Layout rows of kind 'account' with no code, each given "<parent code>:<slug>" from the nearest numbered parent (or its section). */
export function uncodedAccounts(layout: any[]): Array<{ code: string; label: string; byMonth: Record<string, any> }> {
  const out: Array<{ code: string; label: string; byMonth: Record<string, any> }> = []
  const open: Array<string | null> = []
  for (const l of layout) {
    if (!l || typeof l !== 'object') continue
    const depth = Number(l.depth) || 0
    if (l.kind === 'open') {
      open.length = depth
      const c = l.code ? String(l.code) : QB_SECTIONS[String(l.label || '').trim().toLowerCase()] || null
      open[depth] = c
      continue
    }
    if (l.kind !== 'account' || l.code || !l.label) continue
    let parent: string | null = null
    for (let i = Math.min(depth - 1, open.length - 1); i >= 0 && !parent; i--) parent = open[i] || null
    if (!parent || !/^\d{4}/.test(parent)) continue
    const slug = String(l.label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'other'
    const by = l.byMonth && typeof l.byMonth === 'object' ? l.byMonth : {}
    out.push({ code: `${parent}:${slug}`, label: String(l.label), byMonth: by })
  }
  return out
}

export function qbActuals(doc: any): { names: Record<string, string>; lines: Array<PnlLine & { account_name: string | null }> } {
  const names: Record<string, string> = {}
  const lines: Array<PnlLine & { account_name: string | null }> = []
  if (!doc || typeof doc !== 'object') return { names, lines }
  const year = Number(doc.year)
  const accts = jsonField(doc.accounts)
  if (accts && typeof accts === 'object' && !Array.isArray(accts)) for (const code of Object.keys(accts)) {
    const a = accts[code] || {}
    if (a.label) names[code] = String(a.label)
    const by = a.byMonth && typeof a.byMonth === 'object' ? a.byMonth : {}
    if (year > 2000 && /^[\w:.-]{1,40}$/.test(code)) for (const mo of Object.keys(by)) {
      const v = n(by[mo]), m = Number(mo)
      if (v != null && m >= 1 && m <= 12) lines.push({ month: `${year}-${String(m).padStart(2, '0')}`, account: code, kind: 'actual', amount: v, account_name: a.label ? String(a.label) : null })
    }
  }
  // The layout carries "4101 Cleaning Income/Misc" style labels for codes the accounts map may miss.
  const layout = jsonField(doc.layout)
  if (Array.isArray(layout)) for (const l of layout) if (l && l.code && !names[l.code] && l.label) names[String(l.code)] = String(l.label).replace(new RegExp('^' + String(l.code) + '\\s+'), '')
  // Accounts QuickBooks lists with no number (e.g. "Recruiting/screening" under 6800) take their nearest
  // numbered parent in the layout, so GP/NOI/net income count them (Dana 12-11).
  if (year > 2000 && Array.isArray(layout)) for (const u of uncodedAccounts(layout)) {
    for (const mo of Object.keys(u.byMonth)) {
      const v = n(u.byMonth[mo]), m = Number(mo)
      if (v != null && m >= 1 && m <= 12) lines.push({ month: `${year}-${String(m).padStart(2, '0')}`, account: u.code, kind: 'actual', amount: v, account_name: u.label })
    }
    names[u.code] = u.label
  }
  return { names, lines }
}

/**
 * Gross profit and NOI from P&L lines for one month (Dana 12-11, reproduces QuickBooks NOI Jan-May 2026):
 * income = 4xxx, COGS = 5xxx, opex = 6xxx, other = 7xxx and 8xxx. GP = income − COGS, NOI = GP − opex.
 */
export function gpNoi(lines: Array<{ account: string; amount: number }>): { income: number; cogs: number; opex: number; other: number; gp: number; noi: number } {
  let income = 0, cogs = 0, opex = 0, other = 0
  for (const l of lines) {
    const d = String(l.account).charAt(0)
    if (!/^\d{4}/.test(l.account)) continue
    if (d === '4') income += l.amount; else if (d === '5') cogs += l.amount; else if (d === '6') opex += l.amount; else if (d === '7' || d === '8') other += l.amount
  }
  const gp = r2(income - cogs)
  return { income: r2(income), cogs: r2(cogs), opex: r2(opex), other: r2(other), gp, noi: r2(gp - opex) }
}

/** A budget month's portfolio nights, ADR and occupancy from its building drivers (nights, net, occ). */
export function budgetPortfolioKpis(drivers: any): { nights_sold: number | null; adr: number | null; occupancy: number | null } {
  if (!drivers || typeof drivers !== 'object') return { nights_sold: null, adr: null, occupancy: null }
  let nights = 0, net = 0, avail = 0, any = false
  for (const b of Object.keys(drivers)) {
    const d = drivers[b] || {}
    const nn = n(d.nights), nt = n(d.net), oc = n(d.occ)
    if (nn == null) continue
    any = true; nights += nn; net += nt || 0
    const occ = oc != null && oc > 1 ? oc / 100 : oc
    if (occ && occ > 0) avail += nn / occ
  }
  if (!any) return { nights_sold: null, adr: null, occupancy: null }
  return { nights_sold: r2(nights), adr: nights ? r2(net / nights) : null, occupancy: avail ? Math.round((nights / avail) * 10000) / 10000 : null }
}

// ---- kpi-scorecard (Eric's housekeeper score, Jon 2026-12-17) ----

/** Where the sync keeps Eric's scorecard: ONE document, overwritten in place on every good pull (never deleted,
 *  so a failed or empty pull leaves the last good copy). Reader: app/api/scorecards/kpi only (owner/admin). */
export const KPI_SCORECARD_DOC = { feed: 'doc:kpi-scorecard', month: '', row_key: 'doc' } as const

/** The pull to keep: a document with a non-empty housekeepers list, else null (keep the last good copy). */
export function scorecardDocToKeep(doc: any): { doc: any; people: number } | null {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null
  const hk = doc.housekeepers
  if (!Array.isArray(hk) || !hk.length) return null
  return { doc, people: hk.length }
}
