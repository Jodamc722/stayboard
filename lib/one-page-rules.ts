// THE ONE-PAGE OPS DESK (Jon, 2026-12-17: "market desk replaces ops board, keep all tabs"): the rules only, no imports
// of React, so tests run them directly. Behind app_settings market_dash_v2 (or /plan?v2=1 to preview).
export const OP_TABS = ['today', 'board', 'schedule', 'team', 'openclose', 'brief', 'upkeep', 'inventory'] as const
export type OpTab = typeof OP_TABS[number]
export const OP_TAB_LABEL: Record<OpTab, string> = { today: 'Today', board: 'Board', schedule: 'Schedule', team: 'Team', openclose: 'Open / close', brief: 'Brief', upkeep: 'Upkeep', inventory: 'Inventory' }
/** The switch at the top: All, Miami, or North (Broward + Palm Beach, with a sub-filter). */
export type OpMarket = 'All' | 'Miami' | 'North'
export type OpSub = 'Broward' | 'Palm Beach'
export const OP_MARKETS: OpMarket[] = ['All', 'Miami', 'North']
export const OP_SUBS: OpSub[] = ['Broward', 'Palm Beach']
/** The market the existing boards understand (lib/segments MARKETS: Miami | Broward | North, where North = Palm Beach). */
export function boardMarket(m: OpMarket, sub: OpSub): 'All' | 'Miami' | 'Broward' | 'North' {
  if (m === 'All') return 'All'
  if (m === 'Miami') return 'Miami'
  return sub === 'Palm Beach' ? 'North' : 'Broward'
}
/** The morning brief plan for the rail: none on All (two markets, two briefs). */
export function briefPlan(m: OpMarket, sub: OpSub): 'miami' | 'broward' | 'north' | null {
  const b = boardMarket(m, sub)
  return b === 'All' ? null : b === 'Miami' ? 'miami' : b === 'Broward' ? 'broward' : 'north'
}
/** Read ?m= / ?sub= / ?tab= back; anything unknown falls to the defaults. */
export function readOpQuery(q: { m?: string | null; sub?: string | null; tab?: string | null }, fallback: OpMarket = 'All'): { m: OpMarket; sub: OpSub; tab: OpTab } {
  const m = (OP_MARKETS as string[]).includes(String(q.m)) ? q.m as OpMarket : fallback
  const sub = (OP_SUBS as string[]).includes(String(q.sub)) ? q.sub as OpSub : 'Broward'
  const tab = (OP_TABS as readonly string[]).includes(String(q.tab)) ? q.tab as OpTab : 'today'
  return { m, sub, tab }
}

/** The rail's stays: big / VIP / owner arrivals (the auto-inspection reasons), one market, soonest first. */
export type RailStay = { id: string; unit: string; guest: string; checkIn: string; kind: 'Big' | 'VIP' | 'Owner'; inspected: boolean }
export function railStays(rows: { reservation_id: string; unit_name: string; guest_name: string; check_in: string; reason: string; market: string; status?: string | null; task_id?: string | null }[], market: string): RailStay[] {
  const KIND: Record<string, RailStay['kind']> = { 'big arrival': 'Big', VIP: 'VIP', 'owner stay': 'Owner' }
  const m = market === 'All' ? null : market
  return rows
    .filter(r => KIND[r.reason] && (!m || r.market === m))
    .map(r => ({ id: r.reservation_id, unit: r.unit_name, guest: (r.guest_name || 'Guest').split(/\s+/)[0], checkIn: String(r.check_in).slice(0, 10), kind: KIND[r.reason], inspected: /finished|done|complete/i.test(String(r.status || '')) }))
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.unit.localeCompare(b.unit))
}
