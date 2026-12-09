// MONEY → BILLING ENGINEER (lib/billing-engineer; Jon, 2026-12-09).
//
//   GET                                   the stored picture (score, drafts, upkeep, how we charge,
//                                         questions) and the settings. billing:view.
//   POST { action:'run' }                 rebuild the picture now. Never sends, whatever the mode.
//   POST { action:'send'|'skip', id }     send or drop one of today's drafts. Admin only: sending is
//                                         the GM's say-so while the engineer is in propose mode.
//   POST { action:'cfg', mode?, lookbackDays?, lang?: { name: 'en'|'es' }, skip? }   admin only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { readState, readCfg, saveCfg, runEngineer, decideDraft } from '@/lib/billing-engineer'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET() {
  const gate = await requireLevel('billing', 'view')
  if (!gate.ok) return gate.res
  const [state, cfg] = await Promise.all([readState(), readCfg()])
  return NextResponse.json({ ok: true, state, cfg, me: { isGm: gate.access.role === 'admin' } })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const action = String(body?.action || '')
  const who = gate.access.email || 'unknown'
  const isGm = gate.access.role === 'admin'
  try {
    if (action === 'run') {
      const state = await runEngineer({ by: who, send: false })
      return NextResponse.json({ ok: true, state })
    }
    if (action === 'send' || action === 'skip') {
      if (!isGm) return NextResponse.json({ ok: false, error: 'Sending a nudge is the GM\'s call for now.' }, { status: 403 })
      const r = await decideDraft(String(body?.id || ''), action, who)
      return NextResponse.json(r, { status: r.ok ? 200 : 400 })
    }
    if (action === 'cfg') {
      if (!isGm) return NextResponse.json({ ok: false, error: 'Only the GM changes the engineer\'s settings.' }, { status: 403 })
      const patch: any = {}
      if (body?.mode === 'propose' || body?.mode === 'send') patch.mode = body.mode
      if (body?.lookbackDays != null) patch.lookbackDays = Number(body.lookbackDays)
      if (body?.lang && typeof body.lang === 'object') patch.lang = body.lang
      if (Array.isArray(body?.skip)) patch.skip = body.skip
      const cfg = await saveCfg(patch, who)
      return NextResponse.json({ ok: true, cfg })
    }
    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
