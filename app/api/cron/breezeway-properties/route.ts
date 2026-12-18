// BREEZEWAY HOMES, EVERY 2 HOURS (2026-12-12).
// breezeway_properties maps Guesty listings to Breezeway homes (task creation, launch checks). It only
// refreshed when someone ran /api/sync/breezeway?sync=properties by hand, so new listings looked
// "missing from Breezeway" for hours after Breezeway had imported them.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { breezewayConfigured } from '@/lib/breezeway'
import { syncBreezewayProperties } from '@/lib/breezeway-property-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway not configured' })
  const skip = await tooSoon('breezeway-properties', 20)
  if (skip) return NextResponse.json({ ok: true, ...skip })
  const started = Date.now()
  const out = await syncBreezewayProperties()
  recordRun({ name: 'breezeway-properties', ok: out.ok, itemCount: out.ok ? out.synced : 0, detail: out, error: out.ok ? null : out.error, ms: Date.now() - started })
  return NextResponse.json(out)
}
