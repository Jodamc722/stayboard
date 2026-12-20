// WHO SEES ACTUAL HOURS ON THE OPS BOARD DASHBOARD — one rule for /api/one-page/dash and /api/one-page/maint (today audit,
// 2026-12-19). Owner / admin, or everyone once KPIs go to the team (dispatch kpiVisible), or a market head listed on
// app_settings desk_heads_kpi {"on":true,"heads":[emails]} for the markets they run (Jon 12-18 20:42Z / 22:08Z).
import 'server-only'
import { isSuperadmin } from '@/lib/access'
import { getSetting } from '@/lib/app-settings'
import { DASH_V2_KEY, mergeDashV2, kpiVisible } from '@/lib/dispatch-rules'
import { MARKET_HEADS_KEY, cleanHeads, headSeesKpi } from '@/lib/market-heads-rules'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))

export async function deskKpiOk(access: { email?: string | null; role?: string | null }, scope: string[] | null): Promise<boolean> {
  const [dashCfg, headsRaw, headsKpi] = await Promise.all([
    getSetting<any>(DASH_V2_KEY, null).catch(() => null),
    getSetting<any>(MARKET_HEADS_KEY, null).catch(() => null),
    getSetting<any>('desk_heads_kpi', null).catch(() => null),
  ])
  const email = str(access.email).trim().toLowerCase()
  if (kpiVisible(isSuperadmin(str(access.email)) || access.role === 'admin', mergeDashV2(dashCfg))) return true
  return headsKpi?.on === true && Array.isArray(headsKpi?.heads) && headsKpi.heads.map((h: unknown) => str(h).trim().toLowerCase()).includes(email)
    && headSeesKpi(str(access.email), cleanHeads(headsRaw), scope)
}
