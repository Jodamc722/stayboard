// AD STUDIO — EXPORT PAST MIA'S MUSTS (Mia 12-11: "superadmin only, with a one-line reason, logged as an override so the
// weekly report shows when Mia was overruled and why"). POST { doc, reason, items } → { ok }. The browser exports only
// after this row is written.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { reopenComposition, cleanText } from '@/lib/adx/composition'
import { miaChecks, mustCount, pieceKey } from '@/lib/adx/mia-rules'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  try {
    const b = await req.json().catch(() => ({} as any))
    const reason = cleanText(b?.reason, 200)
    if (reason.length < 4) return NextResponse.json({ ok: false, error: 'Say in one line why it is going out anyway.' }, { status: 400 })
    const { doc } = reopenComposition(b?.doc)
    const sent = (Array.isArray(b?.items) ? b.items : []).slice(0, 20).map((i: any) => ({ key: cleanText(i?.key, 120), scene: cleanText(i?.scene, 60), issue: cleanText(i?.issue, 220), severity: 'must' }))
    const checks = miaChecks(doc, null).filter(i => i.severity === 'must')
    const { error } = await supabaseAdmin().from('adx_reviews').insert({ kind: 'override', piece_id: doc.id, piece_key: pieceKey(doc), by_email: String(g.access.email || ''), verdict: 'override', must_count: Math.max(sent.length, mustCount(checks)), items: sent.length ? sent : checks, message: reason })
    if (error) return NextResponse.json({ ok: false, error: 'The override could not be recorded, so the export was not started.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
