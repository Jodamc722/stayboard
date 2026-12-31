// AUTO-TRANSLATE SPANISH TASK TITLES → ENGLISH, pushed back to Breezeway (Jon 2026-08-07).
// The field team writes titles in Spanish or half-and-half ("Trash & Common Area Checklist /
// Lista de..."); the owner statement and the board should read in English. POST { month }
// scans the month's mirror for Spanish-looking titles, translates them in AI batches, PATCHes
// each Breezeway task (their PATCH requires the name — that IS the change here) and updates the
// mirror. Resumable: 250s budget, returns remaining; call again to continue.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { breezewayConfigured } from '@/lib/breezeway'
import { getSetting, setSetting } from '@/lib/app-settings'
import { translateBillingTasks, PREFS } from '@/lib/billing-translate'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const gate = await requireLevel('billing', 'view')
  if (!gate.ok) return gate.res
  const p = await getSetting<any>(PREFS, null).catch(() => null)
  return NextResponse.json({ ok: true, autoTranslate: !!p?.autoTranslate })
}

export async function PUT(req: NextRequest) {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  const b = await req.json().catch(() => ({} as any))
  const cur = await getSetting<any>(PREFS, null).catch(() => null) || {}
  await setSetting(PREFS, { ...cur, autoTranslate: !!b?.autoTranslate }, gate.access.email || 'billing')
  return NextResponse.json({ ok: true, autoTranslate: !!b?.autoTranslate })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway is not configured.' }, { status: 400 })
  const body = await req.json().catch(() => ({} as any))
  const r = await translateBillingTasks({ month: body?.month, from: body?.from, to: body?.to, ids: Array.isArray(body?.ids) ? body.ids : null, force: body?.force === true }, gate.access.email || 'billing')
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status })
  return NextResponse.json(r)
}
