// The memory audit: what Eve believes that is duplicated, contradictory, vague or unused — and the
// Memory clean-up card's two bulk actions (2026-11-10): merge every duplicate group, and retire what
// she overheard in Slack and never used. Nothing is deleted; a person's memory is never touched.
// Learning PR 1 adds the fade-out of unconfirmed rows nothing ever drew on (op fade, with dryRun), and its undo.
import { NextRequest, NextResponse } from 'next/server'
import { auditMemory, applyMemoryDecision, mergeAllDuplicates, retireStaleSlack, cleanupLog, fadeUnusedPending, undoFade, STALE_SLACK_DAYS } from '@/lib/eve/memory-audit'
import { eveGate } from '../../agent/route'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET() {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  try {
    const [audit, log] = await Promise.all([auditMemory(), cleanupLog(8)])
    return NextResponse.json({ ok: true, ...audit, staleSlackDays: STALE_SLACK_DAYS, log })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const body = await req.json().catch(() => ({} as any))
  const op = String(body?.op || '')
  const by = String(gate.access.email || 'unknown')
  if (op === 'merge_all') {
    const r = await mergeAllDuplicates(by)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (op === 'retire_slack') {
    const r = await retireStaleSlack(by)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  // FADE-OUT (Learning PR 1): unconfirmed, never drawn on, over 30 days old. dryRun counts only. undo_fade restores one run.
  if (op === 'fade') {
    const r = await fadeUnusedPending(by, { dryRun: body?.dryRun === true })
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (op === 'undo_fade') {
    const r = await undoFade(String(body?.at || ''), by)
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (op !== 'expire' && op !== 'merge' && op !== 'keep') {
    return NextResponse.json({ ok: false, error: 'op must be expire, merge, keep, merge_all, retire_slack, fade or undo_fade' }, { status: 400 })
  }
  const r = await applyMemoryDecision({ op, ids: Array.isArray(body?.ids) ? body.ids : [], by })
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
