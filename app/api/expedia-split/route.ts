// THE EXPEDIA FEE SPLIT (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and audit").
// lib/expedia-split.ts does the work; lib/expedia-split-rules.ts holds the rules. Gated like Statement review:
//   GET  ?view=queue|audit|history|settings [&month=YYYY-MM&building=…]   view access
//   GET  ?view=repair&id=<guesty id>   view access: DRY RUN of bringing an already-split folio to the net rule (writes nothing)
//   POST { op: 'repair', id, fingerprint, resume? }   edit access: LIVE repair to the net rule, only ids in REPAIR_ALLOW (84ZI0)
//   POST { op: 'split', id, fingerprint }    edit access: ONE booking, re-read live from Guesty, written, verified
//   POST { op: 'settings', cleaning?, plugMax?, revenuePct?, autoTax?, taxMethod? }   edit access
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { splitQueue, splitAudit, readLog, getSplitSettings, saveSplitSettings, cleaningProposals, runSplit, repairDryRun, runRepair } from '@/lib/expedia-split'
import { typeLabel } from '@/lib/expedia-split-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const g = await requireLevel('owner-audit', 'view')
  if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const view = sp.get('view') || 'queue'
  const month = sp.get('month') || undefined, building = sp.get('building') || undefined
  const canEdit = (await requireLevel('owner-audit', 'edit')).ok
  try {
    if (view === 'queue') return NextResponse.json({ ok: true, canEdit, ...(await splitQueue({ month, building })) })
    if (view === 'audit') return NextResponse.json({ ok: true, canEdit, ...(await splitAudit({ month, building })) })
    if (view === 'repair') return NextResponse.json({ canEdit, ...(await repairDryRun(sp.get('id') || '')) })
    if (view === 'history') return NextResponse.json({ ok: true, canEdit, entries: (await readLog()).slice(0, 500) })
    if (view === 'settings') {
      const [settings, proposals] = await Promise.all([getSplitSettings(), cleaningProposals()])
      const keys = Array.from(new Set(Object.keys(settings.cleaning).concat(proposals.map(p => p.key)))).sort()
      return NextResponse.json({ ok: true, canEdit, settings, proposals, types: keys.map(k => ({ key: k, label: typeLabel(k) })) })
    }
    return NextResponse.json({ ok: false, error: 'unknown view' }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-audit', 'edit')
  if (!g.ok) return g.res
  const who = String(g.access?.email || '').trim()
  if (!who) return NextResponse.json({ ok: false, error: 'no signed-in person' }, { status: 401 })
  const body: any = await req.json().catch(() => ({}))
  try {
    if (body?.op === 'split') {
      const id = String(body.id || ''), fingerprint = String(body.fingerprint || '')
      if (!id || !fingerprint) return NextResponse.json({ ok: false, error: 'id and fingerprint are required' }, { status: 400 })
      const r = await runSplit(id, fingerprint, who)
      return NextResponse.json({ ok: r.ok, status: r.status, reason: r.reason, folio: r.folio || null, entry: r.entry })
    }
    if (body?.op === 'repair') {
      const id = String(body.id || ''), fingerprint = String(body.fingerprint || '')
      if (!id || !fingerprint) return NextResponse.json({ ok: false, error: 'id and fingerprint are required' }, { status: 400 })
      const r = await runRepair(id, fingerprint, who, body.resume === true)
      return NextResponse.json({ ok: r.ok, status: r.status, reason: r.reason, folio: r.folio || null, entry: r.entry })
    }
    if (body?.op === 'settings') {
      const patch: any = {}
      if (body.cleaning && typeof body.cleaning === 'object') patch.cleaning = body.cleaning
      for (const k of ['plugMax', 'revenuePct', 'autoTax', 'taxMethod']) if (body[k] != null) patch[k] = body[k]
      // Booking-fee line (Elser, 12-31): null turns it off; anything that does not clean is dropped (off).
      if (body.bookingFee !== undefined) patch.bookingFee = body.bookingFee
      const r = await saveSplitSettings(patch, who)
      return NextResponse.json(r, { status: r.ok ? 200 : 500 })
    }
    return NextResponse.json({ ok: false, error: 'unknown op' }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
