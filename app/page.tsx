// THE APP LANDS ON THE WORK, NOT ON A DASHBOARD (Jon, 2026-08-24: "when you click into it, it
// should be Today in Ops — home page is a bust").
//
// This route used to render the KPI board: occupancy, ADR, RevPAR, review scores, listing health.
// Good numbers, wrong front door. Opening Lighthouse to a set of month-to-date averages tells you
// nothing you have to act on in the next hour, and on a phone it meant scrolling past a screen of
// figures to reach the thing you actually opened the app for. Today in Ops is what needs a person.
//
// The KPI board is NOT deleted — it moved to /kpi and keeps its `home` feature key, so every
// per-role permission already set against it carries over untouched.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { getAccess, isSuperadmin } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { getSettingFresh } from '@/lib/app-settings'
import { DASH_V2_KEY, mergeDashV2 } from '@/lib/dispatch-rules'
import { MARKET_HEADS_KEY, cleanHeads, marketsFor } from '@/lib/market-heads-rules'

export const dynamic = 'force-dynamic'

export default async function RootPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  // MARKET HEADS LAND ON THEIR DESK (Jon 2026-12-17 20:20Z: ops managers' home = their market dashboard), only once the
  // one-page desk is switched on (market_dash_v2) and only for someone who can already open /plan. Everyone else, and
  // everyone while the flag is off, keeps /command. /plan then opens on their own market (Miami, or North for
  // Broward/Palm Beach; several markets incl. Miami -> All).
  if (await headHome()) redirect('/plan')
  // ADMINS OPEN ON THE LISTING DESK (Jon, 2026-12-19: "make this the opening page on lighthouse for admin
  // like Bernadette"), and the GM on his own page ("As GM I should open on my page"): the owner's logins
  // land on GM home, every other admin on /admin. Today stays one tap away in the nav.
  const home = await adminHome()
  if (home) redirect(home)
  redirect('/command')
}

async function adminHome(): Promise<string | null> {
  try {
    const a = await getAccess()
    if (!(a.role === 'admin' || a.accessRole === 'admin')) return null
    if (isSuperadmin(a.email) && atLeast(a.levels['gm'], 'view')) return '/gm'
    return atLeast(a.levels['admin-desk'], 'view') ? '/admin' : null
  } catch { return null }
}

async function headHome(): Promise<boolean> {
  try {
    if (!mergeDashV2(await getSettingFresh<unknown>(DASH_V2_KEY, null)).on) return false
    const a = await getAccess()
    if (a.accessRole === 'admin' || !atLeast(a.levels['plan'], 'view')) return false
    return marketsFor(a.email, cleanHeads(await getSettingFresh<unknown>(MARKET_HEADS_KEY, null)), false).mine
  } catch { return false }
}
