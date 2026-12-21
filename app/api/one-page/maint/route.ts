// MAINTENANCE: BILLED HOURS vs CLOCKED HOURS on the Ops board dashboard (Jon 2026-12-19: "Billable time versus maintenance
// hours, this should be for hardcoded maintenance people"). GET ?market=Miami|Broward|North|NorthAll|All&preset&from&to
// → { ok, from, to, rows[], total }. Read-only, plan:view, and only where actual hours show (lib/one-page-dash-access).
//
// Nothing new is measured here: it is the labor P&L (lib/labor-econ), the same engine as the Labor board's maintenance
// line, over the dashboard's dates.
//   · Who: people whose crew is Maintenance (staff.dept, lib/crew — the declared roster), working in this market.
//   · Clocked: Homebase hours in the window.
//   · Billed: the charges entered on their finished Breezeway tasks ÷ the charge rate (billing_default_rate, $40),
//     so $80 entered = 2 billed hours. Departure cleans carry the guest's fee and never count here; parts are not time.
//   · Tasks closed with no charge are counted beside it (17WEST is unbilled by design and never counted).
// Only hours and counts leave here — no dollars, no wages. Names are first names. Rules: lib/one-page-maint-rules.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { getSetting } from '@/lib/app-settings'
import { laborEconomics } from '@/lib/labor-econ'
import { dashRange, DASH_PRESET_KEYS, type DashPreset } from '@/lib/one-page-dash-rules'
import { deskKpiOk } from '@/lib/one-page-dash-access'
import { maintRows } from '@/lib/one-page-maint-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['North'], NorthAll: ['Broward', 'North'] }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const preset = (DASH_PRESET_KEYS.includes(str(sp.get('preset'))) ? str(sp.get('preset')) : 'today') as DashPreset
  const today = todayET()
  const { from, to } = dashRange(preset, today, str(sp.get('from')), str(sp.get('to')))
  const scope = SCOPE[market]
  if (!(await deskKpiOk(g.access as any, scope))) return NextResponse.json({ ok: true, from, to, today, hidden: true, rows: [], total: null })
  try {
    const [econ, rateCfg] = await Promise.all([
      // fast: a person is waiting, so no 429 backoff. A week Homebase misses is reported (payrollComplete: false), not waited on.
      laborEconomics({ from, to, market: 'all', fast: true }),
      getSetting<{ rate?: number }>('billing_default_rate', { rate: 40 }).catch(() => ({ rate: 40 })),
    ])
    const rate = Number(rateCfg?.rate) > 0 ? Number(rateCfg!.rate) : 40
    const out = maintRows(econ.people.map(p => ({ name: p.name, dept: p.dept, market: p.market, hours: p.hours, billable: p.billableRevenue, tasks: p.tasks, noCharge: p.tasksNoCharge })),
      scope ? scope.map(m => m.toLowerCase()) : null, rate)
    return NextResponse.json({ ok: true, from, to, today, rate, ...out, payrollComplete: econ.payrollAudit.complete })
  } catch (e: any) {
    console.error('one-page maint', e)
    return NextResponse.json({ ok: false, error: 'Could not read maintenance hours.' }, { status: 500 })
  }
}
