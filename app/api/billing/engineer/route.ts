// MONEY → BILLING ENGINEER (lib/billing-engineer; Jon, 2026-12-09).
//
//   GET                                   the stored picture (score, drafts, upkeep, how we charge,
//                                         questions) and the settings. billing:view.
//   POST { action:'run' }                 rebuild the picture now. Never sends, whatever the mode.
//   POST { action:'send'|'skip', id }     send or drop one of today's drafts. An admin, or someone on
//                                         the senders list (Jon, 2026-12-09: Karla, Bernadette, Jon and
//                                         the supervisors). Senders reach the page without billing access.
//   POST { action:'cfg', mode?, lookbackDays?, lang?: { name: 'en'|'es' }, skip? }   admin only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, requireUser } from '@/lib/access'
import { canSend } from '@/lib/billing-engineer-rules'
import { readState, readCfg, saveCfg, runEngineer, decideDraft } from '@/lib/billing-engineer'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Billing access, or a person on the senders list (a supervisor may have no billing tab). */
async function gateFor(need: 'view' | 'edit') {
  const g = await requireLevel('billing', need)
  if (g.ok) return { gate: g, viaSenders: false }
  const u = await requireUser()
  if (u.ok && canSend(await readCfg(), u.access.email, u.access.role === 'admin')) return { gate: u, viaSenders: true }
  return { gate: g, viaSenders: false }
}

export async function GET() {
  const { gate } = await gateFor('view')
  if (!gate.ok) return gate.res
  const [state, cfg] = await Promise.all([readState(), readCfg()])
  const isGm = gate.access.role === 'admin'
  return NextResponse.json({ ok: true, state, cfg, me: { isGm, canSend: canSend(cfg, gate.access.email, isGm) } })
}

export async function POST(req: NextRequest) {
  const { gate, viaSenders } = await gateFor('edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const action = String(body?.action || '')
  const who = gate.access.email || 'unknown'
  const isGm = gate.access.role === 'admin'
  try {
    if (action === 'run') {
      if (viaSenders && !isGm) return NextResponse.json({ ok: false, error: 'Run it from the billing desk.' }, { status: 403 })
      const state = await runEngineer({ by: who, send: false })
      return NextResponse.json({ ok: true, state })
    }
    if (action === 'send' || action === 'skip') {
      if (!canSend(await readCfg(), gate.access.email, isGm)) return NextResponse.json({ ok: false, error: 'Only Jon, Karla, Bernadette and the supervisors can send a nudge.' }, { status: 403 })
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
