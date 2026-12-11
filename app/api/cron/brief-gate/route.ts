// THE 6:20 AM CHECK BEFORE THE FIELD RUNS GO (Team Briefs/Bree; Jon: "Yes do it", 2026-12-11).
// Builds the Miami and Broward Field Runs exactly as the 7 AM send will (same builder, same language setting), sends
// NOTHING, and reads each one back (lib/briefs/brief-gate-rules): no printed mask, the section counts agree with the
// brief's own counts, and no clean called unassigned on a unit whose confirmed guest stays past today.
// The result goes to app_settings 'ops_brief_gate' { date, at, results: [{ market, pass, failures[] }] } and an
// automation_runs row 'brief-gate'. Never the HTML. The 7 AM send is unchanged: this only reports.
//   GET (cron, 6:20 AM Eastern; the other UTC hour is the daylight-saving twin and skips) · GET signed-in admin: run now
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { getSetting, setSetting } from '@/lib/app-settings'
import { recordRun } from '@/lib/automation-runs'
import { atEasternHour } from '@/lib/et-clock'
import { buildFieldRun, type FieldMarket } from '@/lib/briefs/field-run'
import { asLang } from '@/lib/brief-lang'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { checkBrief, type GateStay } from '@/lib/briefs/brief-gate-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
const GATE_KEY = 'ops_brief_gate'
const MARKETS: FieldMarket[] = ['Miami', 'Broward']

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  if (gate.viaSecret && !atEasternHour(6)) return NextResponse.json({ ok: true, skipped: 'daylight-saving twin — this check runs at 6:20 AM Eastern' })
  const t0 = Date.now()
  const cfg: any = await getSetting<any>('ops_brief', {}).catch(() => ({}))
  const results: { market: FieldMarket; pass: boolean; failures: string[] }[] = []
  let date = ''
  for (const market of MARKETS) {
    try {
      const b = await buildFieldRun(market, asLang(market === 'Miami' ? cfg?.lang?.miami : cfg?.lang?.broward))
      const today = b.gate?.today || ''
      date = date || today
      const un = b.gate?.unassigned || []
      const lids = Array.from(new Set(un.map(u => u.lid).filter(Boolean)))
      // Read on its own, not from the brief's own lookup, so a bug there cannot hide here.
      const stays: GateStay[] = lids.length && today
        ? await Promise.resolve(supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,check_out,status').in('listing_id', lids).lte('check_in', today).gt('check_out', today).limit(500)).then(r => ((r as any).data || []) as GateStay[])
        : []
      const name = (lid: string) => un.find(u => u.lid === lid)?.unit || lid
      const r = checkBrief({ html: b.html, counts: b.counts }, lids, stays, today, name)
      results.push({ market, ...r })
    } catch (e: any) {
      results.push({ market, pass: false, failures: ['The brief could not be built: ' + String(e?.message || e).slice(0, 200)] })
    }
  }
  const ok = results.every(r => r.pass)
  await setSetting(GATE_KEY, { date, at: new Date().toISOString(), results }, 'cron:brief-gate').catch(() => null)
  await recordRun({ name: 'brief-gate', ok, itemCount: results.length, detail: { date, results }, ms: Date.now() - t0, error: ok ? null : results.filter(r => !r.pass).map(r => r.market + ': ' + r.failures.length).join('; ') })
  return NextResponse.json({ ok, date, results })
}
export const GET = run
export const POST = run
