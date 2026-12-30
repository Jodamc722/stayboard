// EXPECTED HOURS (Jon 12-30): GET ?date=YYYY-MM-DD&market=All|Miami|Broward|North → each cleaner's expected hours for
// that day from Eric's DRR unit budgets (+ the allowance added back), plus the unassigned line and units with no DRR
// number. Read-only, schedule:view. Rules: lib/expected-hours-rules.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { expectedHours, EH_MARKETS } from '@/lib/expected-hours'
import { getSettingFresh } from '@/lib/app-settings'
import { EXPECTED_HOURS_KEY, readExpectedCfg } from '@/lib/expected-hours-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const tomorrowET = () => { const d = new Date(Date.now() + 86400000); return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  const qd = str(req.nextUrl.searchParams.get('date'))
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : tomorrowET()
  const qm = str(req.nextUrl.searchParams.get('market'))
  const market = (EH_MARKETS as readonly string[]).includes(qm) ? qm : 'All'
  try {
    const [eh, cfg] = await Promise.all([expectedHours(date, market), getSettingFresh<any>(EXPECTED_HOURS_KEY, null).catch(() => null)])
    return NextResponse.json({ ok: true, ...eh, cleansFirst: readExpectedCfg(cfg).cleansFirst })
  } catch (e) {
    console.error('expected-hours', e)
    return NextResponse.json({ ok: false, error: 'Could not work out the expected hours.' }, { status: 500 })
  }
}
