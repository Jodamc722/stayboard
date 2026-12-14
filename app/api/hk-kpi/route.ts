// THE LIVE HOUSEKEEPING KPI — dry run and switch (lib/hk-kpi). Admins only.
//   GET                                              → settings (ids masked) + a dry run of both markets. Never calls Slack.
//   GET ?over=1                                      → the same, with the 5 PM per-person report run as if now were its slot
//   GET ?pace=1                                      → the same, with the intraday per-cleaner pace check run as if now were its slot
//   POST { op: 'set', mode?, jon?, miami?, broward?, thresholds? }  → change the mode or recipients (Slack user ids only)
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { hkSettings, setHkSettings, hkDryRun } from '@/lib/hk-kpi'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const mask = (id: string | null) => (id ? id.slice(0, 3) + '…' + id.slice(-2) : null)

export async function GET(req: NextRequest) {
  const g = await requireAdmin(); if (!g.ok) return g.res
  const s = await hkSettings()
  const dry = await hkDryRun(Date.now(), { overAt: req.nextUrl.searchParams.get('over') === '1', paceAt: req.nextUrl.searchParams.get('pace') === '1' })
  return NextResponse.json({ ...dry, settings: { mode: s.mode, jon: mask(s.jon), miami: mask(s.miami), broward: mask(s.broward), thresholds: s.thresholds || null } })
}
export async function POST(req: NextRequest) {
  const g = await requireAdmin(); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  if (b.op !== 'set') return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  const r = await setHkSettings(b, String(g.access.email || 'admin'))
  return NextResponse.json(r.ok ? { ok: true, mode: r.settings!.mode } : r, { status: r.ok ? 200 : 400 })
}
