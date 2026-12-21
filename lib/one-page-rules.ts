// THE ONE-PAGE OPS DESK (Jon, 2026-12-17: "market desk replaces ops board, keep all tabs"): the rules only, no imports
// of React, so tests run them directly. Behind app_settings market_dash_v2 (or /plan?v2=1 to preview).
// OPS ONLY (Jon 12-18 8:32 AM ET: "strictly for operations... the day board, inspections, operations, inventory").
// A market desk's Today is the OPS view of the day (Jon 8:34 AM ET: "the today board you're showing is really the
// customer service board"); the classic Today list (guest messages, claims, Eve) lives only under All markets for Jon
// and CCS. The brief is a rail card, not a tab.
export const OP_TABS = ['dashboard', 'today', 'schedule', 'inspections', 'inventory', 'team', 'upkeep', 'newprops', 'openclose'] as const
export type OpTab = typeof OP_TABS[number]
export const OP_TAB_LABEL: Record<OpTab, string> = { dashboard: 'Dashboard', today: 'Today', schedule: 'Schedule', inspections: 'Inspections', inventory: 'Inventory', team: 'Team', upkeep: 'Upkeep', newprops: 'New properties', openclose: 'Open / close' }
/** RETHINK (Jon 12-18 20:42Z): the day starts on the Dashboard, then Today, then Schedule. Less used tabs sit under More. */
export const OP_MORE: readonly OpTab[] = ['upkeep', 'newprops', 'openclose']
/** The tabs a desk shows (same set everywhere; Today is the classic list on All, the ops view on a market). */
export function tabsFor(_m: OpMarket): OpTab[] { return [...OP_TABS] }
/** Old links: the Day board folded into Today, the Calendar into Schedule, the brief into the rail. */
const OP_ALIAS: Record<string, OpTab> = { board: 'today', calendar: 'schedule', brief: 'today' }
/** A tab the desk can't show falls back to its new home, or the Dashboard. */
export function deskTab(m: OpMarket, tab: OpTab | string | null | undefined): OpTab { const ts = tabsFor(m); return ts.includes(tab as OpTab) ? tab as OpTab : OP_ALIAS[String(tab)] || ts[0] }
/** The switch at the top: All, Miami, or the Broward desk (Broward + Palm Beach, with a sub-filter). The key stays
 *  'North' (links, heads routing); the LABEL is "Broward" (Jon 12-21: "should be Broward not North... the Broward view
 *  should include West Palm"). Default sub = Both, so that desk opens on Broward AND Palm Beach together. */
export type OpMarket = 'All' | 'Miami' | 'North'
export type OpSub = 'Both' | 'Broward' | 'Palm Beach'
export const OP_MARKETS: OpMarket[] = ['All', 'Miami', 'North']
export const OP_SUBS: OpSub[] = ['Both', 'Broward', 'Palm Beach']
export const opMarketLabel = (m: OpMarket) => (m === 'All' ? 'All markets' : m === 'North' ? 'Broward' : m)
export const opSubLabel = (s: OpSub) => (s === 'Both' ? 'Broward + Palm Beach' : s === 'Broward' ? 'Broward only' : s)
/** The desk title: "Broward" for both areas, "Broward · Palm Beach" for one. */
export function opTitle(m: OpMarket, sub: OpSub): string {
  return m !== 'North' ? opMarketLabel(m) : sub === 'Both' ? 'Broward' : sub === 'Broward' ? 'Broward only' : 'Broward · Palm Beach'
}
/** The market the existing boards understand (lib/segments MARKETS: Miami | Broward | North, where North = Palm Beach);
 *  NorthAll = Broward + Palm Beach (dash, push, stays, new homes take it). */
export function boardMarket(m: OpMarket, sub: OpSub): 'All' | 'Miami' | 'Broward' | 'North' | 'NorthAll' {
  if (m === 'All') return 'All'
  if (m === 'Miami') return 'Miami'
  return sub === 'Palm Beach' ? 'North' : sub === 'Broward' ? 'Broward' : 'NorthAll'
}
/** The single-market boards a desk scope covers (NorthAll shows Broward, then Palm Beach). */
export function boardMarkets(bm: string): ('All' | 'Miami' | 'Broward' | 'North')[] {
  return bm === 'NorthAll' ? ['Broward', 'North'] : [bm as 'All' | 'Miami' | 'Broward' | 'North']
}
export const boardLabel = (bm: string) => (bm === 'North' ? 'Palm Beach' : bm === 'NorthAll' ? 'Broward + Palm Beach' : bm === 'All' ? 'All markets' : bm)
/** The desk that shows a board market: Broward and Palm Beach ('North') both live on the North desk. */
export function deskOfBoardMarket(bm: string): { m: OpMarket; sub: OpSub } {
  if (bm === 'Miami') return { m: 'Miami', sub: 'Both' }
  if (bm === 'North') return { m: 'North', sub: 'Palm Beach' }
  if (bm === 'Broward') return { m: 'North', sub: 'Broward' }
  if (bm === 'NorthAll') return { m: 'North', sub: 'Both' }
  return { m: 'All', sub: 'Both' }
}
/** The morning brief plans for the rail: none on All; Broward + Palm Beach shows both. */
export function briefPlans(m: OpMarket, sub: OpSub): ('miami' | 'broward' | 'north')[] {
  const b = boardMarket(m, sub)
  return b === 'All' ? [] : b === 'Miami' ? ['miami'] : b === 'Broward' ? ['broward'] : b === 'North' ? ['north'] : ['broward', 'north']
}
/** One brief plan, or null when there are none or two. */
export function briefPlan(m: OpMarket, sub: OpSub): 'miami' | 'broward' | 'north' | null {
  const ps = briefPlans(m, sub)
  return ps.length === 1 ? ps[0] : null
}
/** Read ?m= / ?sub= / ?tab= back; anything unknown falls to the defaults. */
export function readOpQuery(q: { m?: string | null; sub?: string | null; tab?: string | null }, fallback: OpMarket = 'All'): { m: OpMarket; sub: OpSub; tab: OpTab } {
  const m = (OP_MARKETS as string[]).includes(String(q.m)) ? q.m as OpMarket : fallback
  const sub = (OP_SUBS as string[]).includes(String(q.sub)) ? q.sub as OpSub : 'Both'
  return { m, sub, tab: deskTab(m, q.tab) }
}

/** The rail's stays: big / VIP / owner arrivals (the auto-inspection reasons), one market, soonest first. */
export type RailStay = { id: string; unit: string; guest: string; checkIn: string; kind: 'Big' | 'VIP' | 'Owner'; inspected: boolean }
export function railStays(rows: { reservation_id: string; unit_name: string; guest_name: string; check_in: string; reason: string; market: string; status?: string | null; task_id?: string | null }[], market: string): RailStay[] {
  const KIND: Record<string, RailStay['kind']> = { 'big arrival': 'Big', VIP: 'VIP', 'owner stay': 'Owner' }
  const m = market === 'All' ? null : market === 'NorthAll' ? ['Broward', 'North'] : [market]
  return rows
    .filter(r => KIND[r.reason] && (!m || m.includes(r.market)))
    .map(r => ({ id: r.reservation_id, unit: r.unit_name, guest: (r.guest_name || 'Guest').split(/\s+/)[0], checkIn: String(r.check_in).slice(0, 10), kind: KIND[r.reason], inspected: /finished|done|complete/i.test(String(r.status || '')) }))
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.unit.localeCompare(b.unit))
}

// ── PER-PERSON DISMISS (Jon, 2026-12-17: "Not important" / "Done" hides a row for that person that day,
// "Show N dismissed" brings them back, and we log who). Stored in app_settings `op_dismissed` as
// { 'YYYY-MM-DD': { email: { rowKey: { outcome, at } } } }, the last 7 days kept.
export const OP_DISMISS_KEY = 'op_dismissed'
export const OP_DISMISS_CAP = 300
/** One-page desk dot colours (Mia 2026-12-17: no amber). Red only when someone has to act now: a clean that
 *  is late, at risk or has nobody on it, a guest waiting in the inbox, or a red inspection/task row.
 *  Everything else that had a dot (past-due glitch, low review, a call to make) is navy. Red rows offer Done only. */
export function opDot(sub: string, dot: 'rose' | 'amber' | null | undefined): 'red' | 'navy' | null {
  if (!dot) return null
  if (sub === 'Cleans' || sub === 'Inbox') return 'red'
  if (dot === 'rose' && (sub === 'Inspections' || sub === 'Tasks')) return 'red'
  return 'navy'
}
export type OpDismissEntry = { outcome: 'skipped' | 'done'; at: string }
export type OpDismissStore = Record<string, Record<string, Record<string, OpDismissEntry>>>
export function applyOpDismiss(store: unknown, day: string, email: string, key: string, change: { outcome: 'skipped' | 'done'; at: string } | null, keepFrom: string): OpDismissStore {
  const cur = (store && typeof store === 'object' && !Array.isArray(store) ? store : {}) as OpDismissStore
  const out: OpDismissStore = {}
  for (const d of Object.keys(cur)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d >= keepFrom) out[d] = { ...cur[d] }
  const mine = { ...((out[day] || {})[email] || {}) }
  if (change) {
    // Vic 2026-12-17: one person can't bloat the shared row: at most OP_DISMISS_CAP rows a day, oldest dropped.
    delete mine[key]
    const keys = Object.keys(mine).sort((a, b) => String(mine[a].at).localeCompare(String(mine[b].at)))
    for (const k of keys.slice(0, Math.max(0, keys.length - OP_DISMISS_CAP + 1))) delete mine[k]
    mine[key] = { outcome: change.outcome, at: change.at }
  }
  else delete mine[key]
  out[day] = { ...(out[day] || {}), [email]: mine }
  return out
}
export function myOpDismissed(store: unknown, day: string, email: string): Record<string, OpDismissEntry> {
  const s = (store && typeof store === 'object' ? store : {}) as OpDismissStore
  return { ...(((s[day] || {})[email]) || {}) }
}

// ── BULK BAR PRESETS (Jon, 2026-12-17): the common jobs first. Editable in app_settings `bulk_presets`
// (an array of these); a bad or empty setting falls back to the defaults.
export const BULK_PRESETS_KEY = 'bulk_presets'
export type BulkPreset = { id: string; name: string; department: 'housekeeping' | 'inspection' | 'maintenance'; priority: 'urgent' | 'high' | 'normal' | 'low' }
export const DEFAULT_BULK_PRESETS: BulkPreset[] = [
  { id: 'strip', name: 'Strip unit', department: 'housekeeping', priority: 'normal' },
  { id: 'inspection', name: 'Inspection', department: 'inspection', priority: 'normal' },
  { id: 'hk-audit', name: 'HK audit', department: 'inspection', priority: 'normal' },
  { id: 'maintenance', name: 'Maintenance', department: 'maintenance', priority: 'normal' },
  { id: 'unit-check', name: 'Unit check', department: 'inspection', priority: 'normal' },
  { id: 'deep-clean', name: 'Deep clean', department: 'housekeeping', priority: 'normal' },
  { id: 'onboarding-clean', name: 'Onboarding clean', department: 'housekeeping', priority: 'normal' },
  { id: 'onboarding-task', name: 'Onboarding task', department: 'maintenance', priority: 'normal' },
]
export function readBulkPresets(v: unknown): BulkPreset[] {
  const arr = Array.isArray(v) ? v : []
  const out: BulkPreset[] = []
  for (const x of arr as any[]) {
    const name = String(x?.name || '').trim().slice(0, 80)
    if (!name) continue
    const department = ['housekeeping', 'inspection', 'maintenance'].includes(x?.department) ? x.department : 'maintenance'
    const priority = ['urgent', 'high', 'normal', 'low'].includes(x?.priority) ? x.priority : 'normal'
    out.push({ id: String(x?.id || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40), name, department, priority })
  }
  return out.length ? out.slice(0, 12) : DEFAULT_BULK_PRESETS
}
