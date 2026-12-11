// AD STUDIO — MIA'S LOOK REVIEW (Jon 12-11: Mia inside the studio).
// POST { doc, stills: [{ scene, data }], checks: MiaItem[] } → { verdict, summary, items, key, usd, budget }
// The browser draws every scene with the player that exports it and runs the free checks (lib/adx/mia-rules) itself;
// this route only adds the model's reading of the frames. Nothing is saved to the piece here.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { reopenComposition, cleanText } from '@/lib/adx/composition'
import { type Still } from '@/lib/adx/compose'
import { runMiaLook } from '@/lib/adx/mia'
import { miaChecks, mustCount, pieceKey, type MiaItem } from '@/lib/adx/mia-rules'
import { adxSpend } from '@/lib/adx/budget'
import { logMia } from '@/lib/adx/mia-log'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: NextRequest) {
  const g = await requireLevel('ads', 'edit'); if (!g.ok) return g.res
  try {
    const b = await req.json().catch(() => ({} as any))
    const { doc } = reopenComposition(b?.doc)
    if (!doc.scenes.length) return NextResponse.json({ ok: false, error: 'There is no piece to look at.' }, { status: 400 })
    const stills: Still[] = (Array.isArray(b?.stills) ? b.stills : []).slice(0, 12)
      .map((s: any) => ({ scene: String(s?.scene || ''), data: String(s?.data || '') }))
      .filter((s: Still) => doc.scenes.some(x => x.id === s.scene) && s.data.length > 2000 && s.data.length < 600_000 && /^[A-Za-z0-9+/=]+$/.test(s.data) && s.data.startsWith('/9j/'))
    if (!stills.length) return NextResponse.json({ ok: false, error: 'The frames did not come through. Try again.' }, { status: 400 })
    // the free checks are re-run here on the reopened piece (what the browser sent is not trusted), plus the browser's
    // measured audit lines, which need the canvas
    const sent: MiaItem[] = (Array.isArray(b?.checks) ? b.checks : []).slice(0, 30).filter((c: any) => String(c?.key || '').startsWith('audit:'))
      .map((c: any) => ({ key: cleanText(c.key, 120), scene: cleanText(c.scene, 60) || undefined, severity: 'must' as const, issue: cleanText(c.issue, 220), fix: cleanText(c.fix, 220), source: 'check' as const }))
    const checks = [...sent, ...miaChecks(doc, null)]
    const r = await runMiaLook(doc, stills, checks)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error, capped: !!r.budget }, { status: r.status })
    const key = pieceKey(doc)
    await logMia({ kind: 'look', piece_id: doc.id, piece_key: key, by_email: String(g.access.email || ''), verdict: r.verdict, must_count: mustCount(r.items) + mustCount(checks), items: [...checks, ...r.items], usd: r.usd })
    return NextResponse.json({ ok: true, verdict: r.verdict, summary: r.summary, items: r.items, key, usd: r.usd, budget: await adxSpend(true) })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
