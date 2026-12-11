// JON'S PRIVATE TAB (Jon 12-11: "a separate and protected private tab for me"). Pure, no imports: the plain-node
// test loads it (lib/__tests__/private-tracker.test.mjs). The page and API (app/private, app/api/private) are owner
// only and check the owner email themselves; the tab is not a feature key, so no role, per-person setting, API key or
// partner feed can reach it.
//
// THE NUMBERS COME FROM TWO PLACES. QuickBooks actuals by month and account (rev_pnl_line, kind 'actual', from the
// DRR sync) and a plan Jon loads on the tab (app_settings, owner only): one row per month with plan net income,
// cleans and housekeeping labor. No figure lives in this repository. Labels and the share rate come with the plan.

export type PlanRow = { ym: string; plan_ni: number; cleans: number; hk_labor: number; basis?: string }
export type PlanDoc = { rows: PlanRow[]; shareRate: number; shareLabel: string; laborAccounts: string[]; source: string; loadedAt?: string; loadedBy?: string }
export type Line = { month: string; account: string; amount: number }

const r0 = (n: number) => Math.round(n)
const r2 = (n: number) => Math.round(n * 100) / 100

/** Net income for one month's lines: 4xxx and 7xxx in, 5xxx, 6xxx and 8xxx out. Accounts without a code are skipped. */
export function netIncome(lines: Line[]): number {
  let t = 0
  for (const l of lines) {
    const c = String(l.account || '').charAt(0)
    if (!/^\d/.test(String(l.account || ''))) continue
    if (c === '4' || c === '7') t += l.amount
    else if (c === '5' || c === '6' || c === '8') t -= l.amount
  }
  return r2(t)
}

/** Check and tidy an uploaded plan. Returns an error string when it can't be used. */
export function parsePlan(input: any, now: string, by: string): PlanDoc | string {
  const src = Array.isArray(input) ? { rows: input } : input
  if (!src || !Array.isArray(src.rows)) return 'Expected a list of months.'
  const rows: PlanRow[] = []
  for (const x of src.rows) {
    const ym = String(x?.ym || '')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return 'A month is not YYYY-MM: ' + ym.slice(0, 10)
    const ni = Number(x.plan_ni), cl = Number(x.cleans), hk = Number(x.hk_labor)
    if (![ni, cl, hk].every(Number.isFinite)) return 'Month ' + ym + ' has a number missing.'
    rows.push({ ym, plan_ni: ni, cleans: cl, hk_labor: hk, basis: x.basis ? String(x.basis).slice(0, 20) : undefined })
  }
  if (!rows.length || rows.length > 60) return 'Expected 1 to 60 months.'
  // The share rate and its label are set on the tab, not in a file or this code (default 0 until Jon enters them).
  const rate = src.shareRate == null ? 0 : Number(src.shareRate)
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) return 'The share rate must be between 0 and 1.'
  const accts = Array.isArray(src.laborAccounts) ? src.laborAccounts.map(String).filter((a: string) => /^[\w.-]{1,12}$/.test(a)) : ['5102', '5103', '5107', '5107-1']
  return {
    rows: rows.sort((a, b) => a.ym.localeCompare(b.ym)), shareRate: rate,
    shareLabel: String(src.shareLabel || 'Share').slice(0, 60), laborAccounts: accts,
    source: String(src.source || 'Loaded on the tab').slice(0, 160), loadedAt: now, loadedBy: by,
  }
}

export type MonthRow = { ym: string; plan: number; actual: number | null; used: number; variance: number | null; laborPlan: number | null; laborActual: number | null; cleans: number }
export type Tracker = {
  baseYear: number; nextYear: number
  base: number; proj: number; growth: number; share: number
  laborBase: number | null; laborNext: number | null
  risk: number; riskShare: number
  months: { base: MonthRow[]; next: MonthRow[] }
  closed: string[]
}

/**
 * The tracker. base = the base year's actual for each closed month, else its plan. proj = the next year's actual for
 * each closed month, else its plan. growth = proj − base, share = rate × growth. Labor per clean = labor ÷ cleans for
 * each year (actual labor where the month is closed). Risk case: proj less, for every next-year month not closed,
 * cleans × max(0, base labor per clean − next-year labor per clean); its share = rate × (risk − base).
 */
export function tracker(plan: PlanDoc, lines: Line[], baseYear: number): Tracker {
  const nextYear = baseYear + 1
  const byMonth = new Map<string, Line[]>()
  for (const l of lines) byMonth.set(l.month, [...(byMonth.get(l.month) || []), l])
  const closed = Array.from(byMonth.keys()).sort()
  const labor = (ls: Line[]) => ls.filter(l => plan.laborAccounts.indexOf(String(l.account)) >= 0).reduce((s, l) => s + l.amount, 0)
  const rowsFor = (y: number): MonthRow[] => plan.rows.filter(r => r.ym.startsWith(String(y))).map(r => {
    const ls = byMonth.get(r.ym)
    const actual = ls ? netIncome(ls) : null
    const laborActual = ls ? r2(labor(ls)) : null
    return { ym: r.ym, plan: r.plan_ni, actual, used: actual ?? r.plan_ni, variance: actual == null ? null : r2(actual - r.plan_ni),
      laborPlan: r.cleans ? r2(r.hk_labor / r.cleans) : null, laborActual: laborActual != null && r.cleans ? r2(laborActual / r.cleans) : null, cleans: r.cleans }
  })
  const b = rowsFor(baseYear), n = rowsFor(nextYear)
  const sum = (rs: MonthRow[]) => r0(rs.reduce((s, r) => s + r.used, 0))
  const perClean = (y: number) => {
    const rs = plan.rows.filter(r => r.ym.startsWith(String(y)))
    const cl = rs.reduce((s, r) => s + r.cleans, 0)
    if (!cl) return null
    const lab = rs.reduce((s, r) => { const ls = byMonth.get(r.ym); return s + (ls ? labor(ls) : r.hk_labor) }, 0)
    return lab / cl
  }
  const base = sum(b), proj = sum(n), growth = proj - base
  const lb = perClean(baseYear), ln = perClean(nextYear)
  const laborBase = lb == null ? null : r2(lb), laborNext = ln == null ? null : r2(ln)
  const gap = lb != null && ln != null ? Math.max(0, lb - ln) : 0  // unrounded, so the risk case doesn't drift
  const openCleans = n.filter(r => r.actual == null).reduce((s, r) => s + r.cleans, 0)
  const risk = r0(proj - openCleans * gap)
  return {
    baseYear, nextYear, base, proj, growth, share: r0(plan.shareRate * growth),
    laborBase, laborNext, risk, riskShare: r0(plan.shareRate * (risk - base)),
    months: { base: b, next: n }, closed,
  }
}

/** Set the share rate and label on a loaded plan (entered on the tab). */
export function withShare(plan: PlanDoc, rate: any, label: any): PlanDoc | string {
  const r = Number(rate)
  if (!Number.isFinite(r) || r < 0 || r > 1) return 'The share rate must be between 0 and 1.'
  return { ...plan, shareRate: r, shareLabel: String(label || 'Share').slice(0, 60) }
}
