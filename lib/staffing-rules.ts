// STAFFING, DERIVED FROM OUR OWN SCHEDULING (Jon 2026-12-18 22:54Z: "You can use my staffing to teach his based on where
// people are scheduled and assigned"). Eric's DRR has no staffing document, so Lighthouse builds one per person from:
//   • Breezeway assignments (last 30 days)  → home market (most assignments) and whether they hold departure cleans
//   • Homebase timecards + employees        → role fallback, start (hire date, else first punch), end (no punch in 14 days)
//   • Homebase scheduled shifts (next 7 days) → planned hours per day
//   • the staff table (role, agency) and the salaried list → role first; salaried people are outside the hourly KPI
// KPI applies = holds departure cleans in the window, housekeeping role (or, role unknown, departures ≥ 1/5 of their work),
// not salaried, not a shared login. Staffing-agency people (atlantic, opal…) DO count: agency is kept as a field only.
// Pure: names are matched by the `same` function the caller passes (lib/person-name in the app), so tests run in node.

export type StAssign = { name: string; market: string; kind: string; date: string; id?: number | null }
export type StCard = { name: string; date: string | null; hours: number | null; role?: string | null }
export type StShift = { name: string; startAt: string | null; endAt: string | null; open?: boolean }
export type StStaff = { name: string; role?: string | null; agency?: string | null; active?: boolean | null }
export type StEmployee = { name: string; role?: string | null; hiredOn?: string | null; active?: boolean }
export type StaffingRow = {
  name: string; homeMarket: string; markets: Record<string, number>; role: string; agency: string | null
  kpiApplies: boolean; why: string; departureCleans: number; start: string | null; end: string | null; active: boolean
  plannedHours: Record<string, number>; plannedPerDay: number | null
}

/** A name that is a team/agency login rather than one person. */
export function sharedLogin(name: string): boolean {
  const n = String(name || '').trim()
  const w = n.toLowerCase().split(/\s+/)
  if (w.length >= 2 && w.length % 2 === 0 && w.slice(0, w.length / 2).join(' ') === w.slice(w.length / 2).join(' ')) return true // "Opal Works Opal Works"
  if (/\bworks\b|\bllc\b|\binc\b/i.test(n)) return true
  return !/\s/.test(n) && n.length > 0 ? /team|crew|agency|clean|staff|service/i.test(n) : /\b(team|crew|agency|cleaning|cleaners|services?|staffing)\b/i.test(n)
}

const day = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null)
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))

export function deriveStaffing(o: {
  today: string; assignments: StAssign[]; cards: StCard[]; shifts: StShift[]; staff: StStaff[]; employees: StEmployee[]; salaried: string[]
  /** app_settings kpi_staff_include / kpi_staff_exclude: names or Breezeway person ids. Win over every rule. */
  include?: (string | number)[]; exclude?: (string | number)[]
  /** Full names of people never on the housekeeping KPI (the market heads, matched by email to Homebase). */
  managers?: string[]
  same: (a: string, b: string) => boolean
}): StaffingRow[] {
  // One person = one key. Homebase names first (payroll spelling), Breezeway names joined to them when they match.
  const people: string[] = []
  const keyOf = (name: string): string => {
    const n = String(name || '').trim().replace(/\s+/g, ' '); if (!n) return ''
    const hit = people.find(p => p === n || o.same(p, n)); if (hit) return hit
    people.push(n); return n
  }
  for (const e of o.employees) keyOf(e.name)
  for (const c of o.cards) keyOf(c.name)
  const markets = new Map<string, Record<string, number>>(), deps = new Map<string, number>()
  const ids = new Map<string, Set<number>>()
  for (const a of o.assignments) {
    const k = keyOf(a.name); if (!k) continue
    if (a.id != null && Number.isFinite(Number(a.id))) { const set = ids.get(k) || new Set<number>(); set.add(Number(a.id)); ids.set(k, set) }
    if (a.market) { const m = markets.get(k) || {}; m[a.market] = (m[a.market] || 0) + 1; markets.set(k, m) }
    if (a.kind === 'departures') deps.set(k, (deps.get(k) || 0) + 1)
  }
  const lastAssign = new Map<string, string>()
  for (const a of o.assignments) { const k = keyOf(a.name), d = day(a.date); if (k && d && (!lastAssign.has(k) || d > lastAssign.get(k)!)) lastAssign.set(k, d) }
  const first = new Map<string, string>(), last = new Map<string, string>(), cardRole = new Map<string, string>()
  for (const c of o.cards) {
    const k = keyOf(c.name), d = day(c.date); if (!k || !d) continue
    if (!first.has(k) || d < first.get(k)!) first.set(k, d)
    if (!last.has(k) || d > last.get(k)!) last.set(k, d)
    if (c.role && !cardRole.has(k)) cardRole.set(k, c.role)
  }
  const planned = new Map<string, Record<string, number>>()
  for (const s of o.shifts) {
    if (s.open || !s.startAt || !s.endAt) continue
    const k = keyOf(s.name); if (!k) continue
    const h = (Date.parse(s.endAt) - Date.parse(s.startAt)) / 36e5; if (!(h > 0 && h < 24)) continue
    const p = planned.get(k) || {}; const d = etDay(s.startAt); p[d] = Math.round(((p[d] || 0) + h) * 10) / 10; planned.set(k, p)
  }
  const find = <T extends { name: string }>(list: T[], k: string) => list.find(x => x.name === k) || list.find(x => o.same(x.name, k))
  const stale = addDays(o.today, -14)
  const firstName = (n: string) => String(n || '').trim().split(/\s+/)[0].toLowerCase()
  // DUPLICATE STAFF ROWS (Dana 12-29: Shaany). A person can have an old, inactive staff row under a former spelling that
  // Breezeway still uses ("shaany espinoza") next to their active row ("Shaany Christian"). When the inactive match is
  // still being assigned work (a Breezeway task or a planned shift in the last 14 days) and exactly ONE active staff row
  // shares the first name, the active row is the person: its role counts and the old row no longer marks them gone.
  const staffOf = (k: string): StStaff | undefined => {
    const st = find(o.staff, k)
    if (!st || st.active !== false) return st
    const working = (lastAssign.get(k) || '') >= stale || planned.has(k)
    if (!working) return st
    const alt = o.staff.filter(x => x !== st && x.active !== false && firstName(x.name) === firstName(k))
    return alt.length === 1 ? alt[0] : st
  }
  return people.map(k => {
    const st = staffOf(k), em = find(o.employees, k)
    const salaried = o.salaried.some(s => s === k || o.same(s, k))
    const m = markets.get(k) || {}
    const homeMarket = Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || ''
    const dc = deps.get(k) || 0
    const shared = sharedLogin(k)
    const lastDay = last.get(k) || null
    const gone = em?.active === false || st?.active === false || (!!lastDay && lastDay < stale && !planned.has(k))
    const role = String(st?.role || em?.role || cardRole.get(k) || '')
    const total = Object.values(m).reduce((a, b) => a + b, 0)
    // Supervisors, maintenance and office people who pick up the odd clean are not on the housekeeping KPI: a role that
    // isn't housekeeping, or departures under a fifth of their Breezeway work when the role is unknown.
    // Jon 12-19 03:27Z: a housekeeping supervisor who cleans counts (no 1/5 threshold). Ops managers never do.
    const hkRole = /housekeep|cleaner|limpieza|hk\b|supervis/i.test(role)
    const notHk = role && !hkRole ? true : !role && total > 0 && dc / total < 0.2
    // Full names only (Vic): a first name alone could drop a cleaner who shares it.
    const manager = (o.managers || []).some(m => { const n = String(m || '').trim(); return /\s/.test(n) && (n === k || o.same(n, k)) })
    const listed = (list?: (string | number)[]) => (list || []).some(v => typeof v === 'number' || /^\d+$/.test(String(v)) ? !!ids.get(k)?.has(Number(v)) : (String(v).trim() === k || o.same(String(v).trim(), k)))
    const why = listed(o.exclude) ? 'excluded by override' : listed(o.include) ? 'included by override'
      : shared ? 'shared login' : manager ? 'not on housekeeping KPI' : salaried ? 'not on hourly KPI' : !dc ? 'no departure cleans in 30 days' : notHk ? (role ? `role: ${role}` : 'mostly other work') : gone ? 'no longer working' : 'holds departure cleans'
    const p = planned.get(k) || {}
    const ph = Object.values(p)
    return {
      name: k, homeMarket, markets: m, role, agency: st?.agency ? String(st.agency) : null,
      kpiApplies: why === 'holds departure cleans' || why === 'included by override', why, departureCleans: dc,
      start: day(em?.hiredOn) || first.get(k) || null, end: gone ? lastDay : null, active: !gone,
      plannedHours: p, plannedPerDay: ph.length ? Math.round(10 * ph.reduce((a, b) => a + b, 0) / ph.length) / 10 : null,
    }
  }).filter(r => r.departureCleans || r.homeMarket || Object.keys(r.plannedHours).length || r.active)
    .sort((a, b) => a.homeMarket.localeCompare(b.homeMarket) || a.name.localeCompare(b.name))
}
